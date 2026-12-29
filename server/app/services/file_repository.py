# -*- coding: utf-8 -*-
"""File-based article repository with Markdown storage.

This module handles article persistence using Markdown files with frontmatter.
Articles are stored as .md files in server/data/posts/ with an index in server/data/index.json.
"""
from __future__ import annotations

import asyncio
import json
import logging
import shutil
import stat
from collections import Counter, OrderedDict
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Literal
from urllib.parse import quote
from uuid import NAMESPACE_URL, uuid4, uuid5

import frontmatter

from app.core.config import get_settings
from app.schemas.article import ArticleListItem
from app.services import article_history
from app.services.article_search import SearchMatch, match_markdown, match_metadata

settings = get_settings()
logger = logging.getLogger(__name__)


def _resolve_data_dir() -> Path:
    """Resolve data directory across source and installed-package runtimes."""
    def is_usable_data_dir(path: Path) -> bool:
        posts_dir = path / "posts"
        index_file = path / "index.json"
        return index_file.exists() and posts_dir.exists()

    source_data_dir = Path(__file__).resolve().parent.parent.parent / "data"
    if is_usable_data_dir(source_data_dir):
        return source_data_dir

    cwd = Path.cwd().resolve()
    fallback_candidates = [
        cwd / "server" / "data",
        cwd / "data",
    ]
    for candidate in fallback_candidates:
        if is_usable_data_dir(candidate):
            return candidate

    return source_data_dir


# Storage paths
DATA_DIR = _resolve_data_dir()
POSTS_DIR = DATA_DIR / "posts"
INDEX_FILE = DATA_DIR / "index.json"
LIKES_FILE = DATA_DIR / "likes.json"
VIEWS_FILE = DATA_DIR / "views.json"

# Lock for atomic index operations
_index_lock = asyncio.Lock()


# Article index structure
class ArticleIndex:
    """Article index entry."""

    def __init__(
        self,
        id: str,
        title: str,
        slug: str,
        excerpt: str | None,
        category: str,
        tags: list[str],
        status: Literal["draft", "published"],
        published_at: str | None,
        updated_at: str,
        created_at: str,
    ):
        self.id = id
        self.title = title
        self.slug = slug
        self.excerpt = excerpt
        self.category = category
        self.tags = tags
        self.status = status
        self.published_at = published_at
        self.updated_at = updated_at
        self.created_at = created_at

    def to_dict(self) -> dict:
        """Convert to dictionary."""
        return {
            "id": self.id,
            "title": self.title,
            "slug": self.slug,
            "excerpt": self.excerpt,
            "category": self.category,
            "tags": self.tags,
            "status": self.status,
            "published_at": self.published_at,
            "updated_at": self.updated_at,
            "created_at": self.created_at,
        }

    @classmethod
    def from_dict(cls, data: dict) -> ArticleIndex:
        """Create from dictionary."""
        return cls(**data)


def _ensure_directories() -> None:
    """Ensure storage directories exist."""
    POSTS_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)


class ArticleIndexError(RuntimeError):
    """索引无法安全读取或与文章文件不一致。"""


def _load_index(*, for_write: bool = False) -> dict[str, dict]:
    """只有空站允许缺少索引。写入前核对所有文件，避免覆盖不完整的索引。"""
    try:
        try:
            with INDEX_FILE.open(encoding="utf-8-sig") as f:
                data = json.load(f)
        except FileNotFoundError:
            data = {}

        if not isinstance(data, dict):
            raise ValueError("索引根节点必须是对象")
        for article_id, meta in data.items():
            if not isinstance(meta, dict) or meta.get("id") != article_id:
                raise ValueError("索引条目与文章 ID 不匹配")
            # 旧索引可能缺少可选字段或有早期格式的日期，不在每次读取时重新解释。
            if not isinstance(meta.get("title"), str):
                raise ValueError("索引中的文章标题无效")

        if for_write or not data:
            try:
                post_ids = {p.stem for p in POSTS_DIR.iterdir() if p.suffix == ".md"}
            except FileNotFoundError:
                post_ids = set()
            if post_ids != data.keys():
                raise ValueError("文章目录与索引中的 ID 不一致")
        return data
    except (OSError, ValueError) as exc:
        logger.error("无法加载文章索引，请离线校验：%s", type(exc).__name__)
        raise ArticleIndexError("文章索引异常，请检查数据并离线校验索引") from exc


def _save_index_atomic(index_data: dict[str, dict]) -> None:
    """Save index atomically to avoid corruption."""
    _ensure_directories()

    # Write to temporary file first
    temp_file = INDEX_FILE.with_suffix(".tmp")
    try:
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(index_data, f, ensure_ascii=False, indent=2)

        # Atomic rename (overwrites target if exists)
        temp_file.replace(INDEX_FILE)
    except Exception:
        # Clean up temp file if something goes wrong
        if temp_file.exists():
            temp_file.unlink()
        raise


def _generate_slug(title: str, existing_slugs: set[str]) -> str:
    """Generate a unique slug from title."""
    # Base slug from title
    base_slug = title.lower().replace(" ", "-").replace("/", "-")
    # Remove special characters
    base_slug = "".join(c for c in base_slug if c.isalnum() or c == "-")
    # Remove consecutive dashes
    while "--" in base_slug:
        base_slug = base_slug.replace("--", "-")
    # Remove leading/trailing dashes
    base_slug = base_slug.strip("-")[:200]
    if not base_slug:
        return ""

    # Ensure uniqueness
    slug = base_slug
    counter = 1
    while slug in existing_slugs:
        suffix = f"-{counter}"
        slug = base_slug[:200 - len(suffix)] + suffix
        counter += 1

    return slug


def _frontmatter_load_file(md_file: Path):
    """Load frontmatter from file in a package-version-compatible way."""
    with open(md_file, encoding="utf-8") as f:
        raw_text = f.read()

    # Prefer text-based loads to avoid relying on a specific `load` API.
    loads_fn = getattr(frontmatter, "loads", None)
    if callable(loads_fn):
        try:
            post = loads_fn(raw_text)
            if hasattr(post, "metadata") and hasattr(post, "content"):
                return post
        except Exception:
            logger.warning("frontmatter.loads failed for %s, falling back to local parser", md_file)

    load_fn = getattr(frontmatter, "load", None)
    if callable(load_fn):
        try:
            post = load_fn(str(md_file))
            if hasattr(post, "metadata") and hasattr(post, "content"):
                return post
        except Exception:
            logger.warning("frontmatter.load failed for %s, falling back to local parser", md_file)

    return _parse_frontmatter_text(raw_text)


def _parse_frontmatter_text(text: str):
    """Parse markdown with YAML-style frontmatter into an object with metadata/content."""
    import re

    normalized = text.replace("\r\n", "\n")
    lines = normalized.split("\n")

    if not lines or lines[0].strip() != "---":
        return SimpleNamespace(metadata={}, content=normalized)

    closing_index = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            closing_index = idx
            break

    if closing_index is None:
        return SimpleNamespace(metadata={}, content=normalized)

    fm_lines = lines[1:closing_index]
    content = "\n".join(lines[closing_index + 1 :])
    metadata = {}

    i = 0
    while i < len(fm_lines):
        line = fm_lines[i].strip()
        if not line or line.startswith("#") or ":" not in line:
            i += 1
            continue

        key, raw_value = line.split(":", 1)
        key = key.strip()
        raw_value = raw_value.strip()

        # Handle empty value (multiline list follows)
        if raw_value == "":
            items: list[str] = []
            i += 1
            while i < len(fm_lines):
                item_line = fm_lines[i].strip()
                if not item_line:
                    i += 1
                    continue
                if item_line.startswith("- "):
                    item_value = item_line[2:].strip().strip("'\"")

                    # Check if the item itself is an array notation like "[item1, item2]"
                    array_match = re.match(r'^\[(.*)\]$', item_value)
                    if array_match:
                        # Parse the array and extend items list
                        array_content = array_match.group(1)
                        sub_items = [sub_item.strip().strip("'\"") for sub_item in array_content.split(',') if sub_item.strip()]
                        items.extend(sub_items)
                    else:
                        # Regular item, just append
                        items.append(item_value)

                    i += 1
                    continue
                break
            metadata[key] = items
            continue

        # Handle inline array format: [item1, item2, item3]
        # This handles formats like: tags: [Fluid, Hexo] or tags: [Fluid,Hexo]
        array_match = re.match(r'^\[(.*)\]$', raw_value)
        if array_match:
            array_content = array_match.group(1)
            # Split by comma and clean up each item
            items = [item.strip().strip("'\"") for item in array_content.split(',') if item.strip()]
            metadata[key] = items
            i += 1
            continue

        # Handle regular string value
        metadata[key] = raw_value.strip("'\"")
        i += 1

    return SimpleNamespace(metadata=metadata, content=content)


def _frontmatter_dump_file(md_file: Path, content: str, metadata: dict) -> None:
    """不同版本的 dump 对流类型要求不同，统一用 dumps 序列化后原子替换。"""
    text = frontmatter.dumps(frontmatter.Post(content, **metadata))
    temp = md_file.with_suffix(f".{uuid4()}.tmp")
    try:
        temp.write_text(text, encoding="utf-8", newline="\n")
        temp.replace(md_file)
    finally:
        temp.unlink(missing_ok=True)


def _save_article_files(md_file: Path, content: str, metadata: dict, index_data: dict) -> None:
    """在索引锁内保存文章。先留存原文，避免索引替换失败时公开未发布的正文。"""
    backup = md_file.with_suffix(f".{uuid4()}.bak") if md_file.exists() else None
    try:
        if backup:
            shutil.copy2(md_file, backup)
        _frontmatter_dump_file(md_file, content, metadata)
    except Exception:
        if backup:
            backup.unlink(missing_ok=True)
        raise

    try:
        _save_index_atomic(index_data)
    except Exception:
        if backup:
            # 恢复失败时保留备份，供人工修复。
            backup.replace(md_file)
        else:
            md_file.unlink(missing_ok=True)
        raise
    if backup:
        try:
            backup.unlink()
        except OSError:
            logger.warning("文章已保存，但未能清理原文备份：%s", backup)


def has_article_file(article_id: str) -> bool:
    """公开文章要求正文为 posts 下的普通文件，不跟随符号链接。"""
    if not article_id or any(char in article_id for char in "/\\:\0"):
        return False
    try:
        return stat.S_ISREG((POSTS_DIR / f"{article_id}.md").stat(follow_symlinks=False).st_mode)
    except OSError:
        return False


def public_index(index: dict | None = None) -> dict[str, dict]:
    """调用方持有索引锁。仅公开且有正文的文章可以获得链接，历史冲突回退到 ID。"""
    rows = {
        key: row for key, row in (_load_index() if index is None else index).items()
        if row.get("status") == "published" and has_article_file(key)
    }
    counts = Counter(row.get("slug") for row in rows.values())
    result = {}
    for key, row in rows.items():
        slug = row.get("slug") or ""
        readable = slug and counts[slug] == 1 and all(c.isalnum() or c in "-_" for c in slug)
        path = "/posts/" + quote(slug) if readable else "/articles/" + quote(key, safe="")
        result[key] = {**row, "public_path": path}
    return result


async def article_metadata(
    status: str | None = "published", *, require_file: bool = True,
) -> list[dict]:
    """列表、聚合和公开索引使用相同的可见性条件，不读取正文。"""
    async with _index_lock:
        if require_file and status == "published":
            return list(public_index().values())
        rows = list(_load_index().values())
    return [
        item for item in rows
        if (not status or item.get("status") == status)
        and (not require_file or has_article_file(item["id"]))
    ]


async def get_articles(
    status: Literal["draft", "published"] | None = None,
    category: str | None = None,
    page: int = 1,
    page_size: int = 10,
    require_file: bool = False,
    tag: str | None = None,
) -> tuple[list[dict], int]:
    """过滤和排序后再分页，只给当前页填充统计值。"""
    articles = await article_metadata(status, require_file=require_file)
    if category:
        articles = [a for a in articles if a.get("category") == category]
    if tag:
        articles = [a for a in articles if tag in (a.get("tags") or [])]
    articles.sort(key=lambda item: item.get("updated_at") or "", reverse=True)
    start = (page - 1) * page_size
    likes = _load_likes()
    views = _load_views()
    rows = [
        {**item, "stats": {"likes": likes.get(item["id"], 0), "views": views.get(item["id"], 0)}}
        for item in articles[start:start + page_size]
    ]
    return rows, len(articles)


async def get_article_by_id(article_id: str) -> dict | None:
    """Get article by ID (full content from file)."""
    async with _index_lock:
        index_data = _load_index()
        article_meta = index_data.get(article_id)
        if article_meta and article_meta.get("status") == "published":
            # 详情只需核对同名标识，避免逐篇访问所有正文文件。
            matching = {
                key: row for key, row in index_data.items()
                if row.get("slug") == article_meta.get("slug")
            }
            article_meta = public_index(matching).get(article_id)

    # 未收录的 Markdown 交由离线校验处理，读取详情不能改写索引或发布文章。
    if not article_meta:
        return None

    md_file = POSTS_DIR / f"{article_id}.md"
    if not md_file.exists():
        logger.warning("Article %s exists in index but markdown file is missing", article_id)
        return None

    try:
        post = _frontmatter_load_file(md_file)
    except Exception:
        logger.exception("Failed to parse markdown file for article %s: %s", article_id, md_file)
        return None

    # Combine metadata and content
    article = article_meta.copy()
    article["content"] = post.content

    # Add stats (likes, views)
    likes_data = _load_likes()
    views_data = _load_views()
    article["stats"] = {
        "likes": likes_data.get(article_id, 0),
        "views": views_data.get(article_id, 0),
    }

    return article


async def get_article_by_slug(slug: str) -> dict | None:
    """Get article by slug."""
    async with _index_lock:
        index_data = _load_index()
        matches = [key for key, row in index_data.items() if row.get("slug") == slug]
    # 详情读取也需要索引锁，先释放再读取。历史重名不能指向任意一篇。
    return await get_article_by_id(matches[0]) if len(matches) == 1 else None


async def create_article(article_data: dict, temp_article_id: str | None = None) -> dict:
    """Create new article.

    Args:
        article_data: 文章数据
        temp_article_id: 临时文章 ID（可选），用于迁移临时上传的图片
    """
    async with _index_lock:
        index_data = _load_index(for_write=True)
        # 同一新建会话只生成一个 ID。外部导入和未提供会话的旧客户端沿用随机 ID。
        article_id = str(uuid5(NAMESPACE_URL, "urn:siabao:editor:" + temp_article_id) if temp_article_id else uuid4())
        previous = index_data.get(article_id)
        existing_slugs = {row.get("slug", "") for key, row in index_data.items() if key != article_id}
        title = article_data.get("title", "未命名文章")
        slug = article_data.get("slug")
        if title.strip() == "未命名笔记" and article_data.get("status", "draft") == "draft":
            slug = article_id
        elif not slug or (temp_article_id and (slug in existing_slugs or slug == temp_article_id)):
            slug = _generate_slug(title, existing_slugs) or article_id

        content = article_data.get("content", "")
        excerpt = article_data.get("excerpt")
        if temp_article_id:
            from app.services import image_cleanup, media_library

            content, excerpt, names = media_library.remap_temporary_images(
                content, excerpt, temp_article_id, article_id,
            )
        now = previous["created_at"] if previous else datetime.now(UTC).replace(tzinfo=None).isoformat()

        # Handle published_at: use provided value, or current time if status is published and no published_at is set
        published_at = article_data.get("published_at")
        if published_at is None and article_data.get("status") == "published":
            published_at = now
        elif published_at == "":
            # Empty string should be treated as None
            published_at = None

        # Create article metadata
        article_meta = {
            "id": article_id,
            "title": title,
            "slug": slug,
            "excerpt": excerpt,
            "category": article_data.get("category", "未分类"),
            "tags": article_data.get("tags", []),
            "status": article_data.get("status", "draft"),
            "published_at": published_at,
            "created_at": now,
            "updated_at": now,
        }
        # 导入也经过此处，先校验待写入的数据，避免无效条目影响后续读取。
        ArticleListItem.model_validate(article_meta)

        md_file = POSTS_DIR / f"{article_id}.md"
        if previous:
            # 网络超时后的原样重试可取回结果，已改写的版本绝不覆盖。
            if has_article_file(article_id) and all(previous.get(k) == v for k, v in article_meta.items()):
                stored = _frontmatter_load_file(md_file).content
                if stored.strip() == content.replace("\r\n", "\n").strip():
                    return {**previous, "content": stored}
            raise ArticleConflictError("该笔记已创建且内容有变化，请保留当前输入并前往文章管理核对")
        if md_file.exists():
            raise ArticleConflictError("文章目录中已有同名文件，请先核对文章索引")

        _ensure_directories()
        if temp_article_id:
            sources = media_library.prepare_temporary_images(
                image_cleanup.UPLOAD_DIR, temp_article_id, article_id, names,
            )
        index_data[article_id] = article_meta
        frontmatter_data = {key: value for key, value in article_meta.items() if key != "id"}
        _save_article_files(md_file, content, frontmatter_data, index_data)
        if temp_article_id:
            media_library.release_temporary_images(sources)

        # Return full article
        return {**article_meta, "content": content}


class ArticleConflictError(Exception):
    """线上版本或工作副本已变化，本次操作不能覆盖它。"""


def _history_path(article_id: str) -> Path:
    return DATA_DIR / "history" / f"{article_id}.json"


async def article_versions(article_id: str, version: str | None = None) -> list | dict | None:
    async with _index_lock:
        if article_id not in _load_index():
            return None
        rows = article_history.load(_history_path(article_id))
        if version is not None:
            return next((row for row in rows if row["id"] == version), None)
        return [{k: row[k] for k in ("id", "title", "kind", "saved_at")} for row in rows]


def _revision_path(article_id: str) -> Path:
    # 只在持有索引锁且确认 ID 存在后使用，避免写入公开目录或 posts。
    return DATA_DIR / "revisions" / f"{article_id}.json"


def _read_revision(article_id: str) -> dict | None:
    try:
        return json.loads(_revision_path(article_id).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


def _check_version(meta: dict, data: dict) -> dict | None:
    base = data.get("base_updated_at")
    if base and datetime.fromisoformat(base) != datetime.fromisoformat(meta["updated_at"]):
        raise ArticleConflictError("线上文章已更新，请保留本次修改并重新打开文章")
    revision = _read_revision(meta["id"])
    if data.get("revision_id") != (revision and revision["revision_id"]):
        if revision and "content" not in data and "status" in data:
            raise ArticleConflictError("请先在编辑页发布或放弃修订稿，再切换文章状态")
        raise ArticleConflictError("修订稿已变化，请保留本次修改并重新打开文章")
    return revision


async def get_revision(article_id: str) -> dict | None:
    async with _index_lock:
        if article_id not in _load_index():
            raise KeyError(article_id)
        return _read_revision(article_id)


async def save_revision(article_id: str, data: dict) -> dict | None:
    async with _index_lock:
        meta = _load_index(for_write=True).get(article_id)
        if not meta:
            return None
        if meta["status"] != "published":
            raise ArticleConflictError("仅已发布的文章可以保存修订稿")
        previous = _check_version(meta, data)
        article_history.archive(_history_path(article_id), previous)
        revision = {**data, "revision_id": str(uuid4())}
        path = _revision_path(article_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(".tmp")
        try:
            temp.write_text(json.dumps(revision, ensure_ascii=False), encoding="utf-8")
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
        return revision


async def discard_revision(article_id: str, revision_id: str) -> bool:
    async with _index_lock:
        meta = _load_index(for_write=True).get(article_id)
        if not meta:
            return False
        previous = _check_version(meta, {"revision_id": revision_id})
        article_history.archive(_history_path(article_id), previous)
        _revision_path(article_id).unlink()
        return True


async def update_article(article_id: str, article_data: dict) -> dict | None:
    """Update existing article."""
    content = None  # Initialize content variable for later use

    async with _index_lock:
        index_data = _load_index(for_write=True)

        if article_id not in index_data:
            return None

        existing_meta = index_data[article_id]
        if (existing_meta["status"] == "published" and not article_data.get("base_updated_at")
                and {"title", "content"}.intersection(article_data)):
            raise ArticleConflictError("缺少线上版本信息，请保留修改并刷新编辑器")
        # 管理页可单独切换状态，旧版编辑器不能以草稿覆盖已发布的正文。
        if existing_meta["status"] == "published" and article_data.get("status") == "draft":
            if set(article_data) != {"status"}:
                raise ArticleConflictError("请刷新编辑器后保存修订稿。下线请使用文章管理页")
        revision = _check_version(existing_meta, article_data)
        if revision and (article_data.get("status") != "published" or "content" not in article_data):
            raise ArticleConflictError("请先发布或放弃修订稿")
        updated_meta = existing_meta.copy()

        # Update fields from article_data
        if "title" in article_data:
            updated_meta["title"] = article_data["title"]
        if "excerpt" in article_data:
            updated_meta["excerpt"] = article_data["excerpt"]
        if "category" in article_data:
            updated_meta["category"] = article_data["category"]
        if "tags" in article_data:
            updated_meta["tags"] = article_data["tags"]
        if "status" in article_data:
            updated_meta["status"] = article_data["status"]
            # Set published_at when transitioning to published (only if not manually set)
            if (
                article_data["status"] == "published"
                and existing_meta["status"] != "published"
                and "published_at" not in article_data
                and not existing_meta.get("published_at")
            ):
                updated_meta["published_at"] = datetime.now(UTC).replace(tzinfo=None).isoformat()

        if updated_meta["status"] == "published" and existing_meta["status"] == "draft":
            existing_slugs = {row.get("slug") for key, row in index_data.items() if key != article_id}
            slug = existing_meta.get("slug")
            if slug in {None, "", "未命名笔记", article_id} or slug in existing_slugs:
                updated_meta["slug"] = _generate_slug(updated_meta["title"], existing_slugs) or article_id

        # Allow manual override of published_at
        if "published_at" in article_data:
            published_at_value = article_data["published_at"]
            if published_at_value is not None:
                # Convert to ISO format string if it's a datetime object
                if isinstance(published_at_value, datetime):
                    updated_meta["published_at"] = published_at_value.isoformat()
                else:
                    updated_meta["published_at"] = published_at_value
            else:
                updated_meta["published_at"] = None

        updated_meta["updated_at"] = datetime.now(UTC).replace(tzinfo=None).isoformat()
        ArticleListItem.model_validate(updated_meta)

        # Read existing markdown file for content
        md_file = POSTS_DIR / f"{article_id}.md"
        if not md_file.exists():
            return None

        post = _frontmatter_load_file(md_file)

        # Update content if provided
        content = article_data.get("content", post.content)

        # Update frontmatter
        frontmatter_data = {
            "title": updated_meta["title"],
            "slug": updated_meta["slug"],
            "excerpt": updated_meta.get("excerpt"),
            "category": updated_meta["category"],
            "tags": updated_meta["tags"],
            "status": updated_meta["status"],
            "published_at": updated_meta["published_at"],
            "created_at": updated_meta["created_at"],
            "updated_at": updated_meta["updated_at"],
        }

        article_history.archive(
            _history_path(article_id), {**existing_meta, "content": post.content}, revision
        )
        index_data[article_id] = updated_meta
        _save_article_files(md_file, content, frontmatter_data, index_data)
        if revision:
            _revision_path(article_id).unlink(missing_ok=True)

        # Build result to return
        result = {**updated_meta, "content": content}

    # 单独切换状态或更新元数据时不要删除其他编辑窗口刚上传的图片。
    if "content" not in article_data:
        return result

    # Cleanup unused images for this article (outside the lock to avoid blocking)
    try:
        from app.services.image_cleanup import cleanup_article_images
        cleanup_result = cleanup_article_images(article_id, content)
        if cleanup_result["deleted_count"] > 0:
            logger.info(
                "文章 %s 的 %s 张未引用图片已移入回收站", article_id, cleanup_result["deleted_count"]
            )
    except Exception as e:
        # Don't fail the article update if cleanup fails
        logger.warning(f"Failed to cleanup images for article {article_id}: {e}")

    return result


async def delete_article(article_id: str) -> bool:
    """Delete article and its associated images."""
    async with _index_lock:
        index_data = _load_index(for_write=True)

        if article_id not in index_data:
            return False

        # 先让文件退出文章目录的扫描范围，索引更新失败时可立即还原。
        md_file = POSTS_DIR / f"{article_id}.md"
        pending = md_file.with_suffix(f".{uuid4()}.bak")
        md_file.replace(pending)
        try:
            del index_data[article_id]
            _save_index_atomic(index_data)
        except Exception:
            pending.replace(md_file)
            raise

        # 只有正文和索引都已移除，才处理工作副本及未被其他文章引用的图片。
        pending.unlink()
        _history_path(article_id).unlink(missing_ok=True)
        _revision_path(article_id).unlink(missing_ok=True)
        from app.services.image_cleanup import delete_images_by_article
        delete_images_by_article(article_id)
        return True


async def export_article_markdown(article_id: str) -> str | None:
    """Export article as markdown string with frontmatter."""
    md_file = POSTS_DIR / f"{article_id}.md"
    if not md_file.exists():
        return None

    try:
        with open(md_file, encoding="utf-8") as f:
            content = f.read()
        return content
    except Exception:
        return None


async def import_article_from_markdown(
    content: str, filename: str | None = None
) -> dict[str, str | dict]:
    """Import article from markdown content with frontmatter.

    Returns dict with 'success', 'article' (if success), or 'error' (if failed).
    """
    try:
        # Parse frontmatter using compatible method
        post = _parse_frontmatter_text(content)

        # Extract metadata
        metadata = post.metadata
        # 保留原解析器对历史标签格式的兼容，使用 YAML 还原多行摘要和空值。
        if "excerpt" in metadata or metadata.get("published_at") == "null":
            try:
                yaml_meta = frontmatter.loads(content).metadata
            except Exception:
                logger.warning("导入文章时无法读取标准 YAML，使用兼容格式")
            else:
                if "excerpt" in yaml_meta:
                    metadata["excerpt"] = yaml_meta["excerpt"]
                if "published_at" in yaml_meta and yaml_meta["published_at"] is None:
                    metadata["published_at"] = None
        title = metadata.get("title") or filename or "未命名文章"
        slug = metadata.get("slug", "")

        # Clean up title: remove .md extension if present
        if isinstance(title, str):
            title = title.removesuffix(".md").strip()

        # Ensure tags is a list
        tags = metadata.get("tags", ["未分类"])
        if tags is None:
            tags = ["未分类"]
        elif isinstance(tags, str):
            tags = [tags] if tags else ["未分类"]
        elif not isinstance(tags, list):
            tags = list(tags) if tags else ["未分类"]
        elif len(tags) == 0:
            tags = ["未分类"]

        # Generate excerpt from content if not provided
        excerpt = metadata.get("excerpt")
        if not excerpt and post.content:
            # Extract first 200 characters as excerpt
            import re
            content_text = post.content.strip()
            # Remove markdown syntax for plain text excerpt
            excerpt = re.sub(r'[#*`\[\]()]', '', content_text)[:200].strip()
            if len(excerpt) == 200:
                excerpt += "..."

        # Handle published_at: if missing or empty, use current time
        published_at = metadata.get("published_at")
        if published_at is None or published_at == "":
            now = datetime.now(UTC).replace(tzinfo=None).isoformat()
            published_at = now

        # Build article data
        article_data = {
            "title": title,
            "slug": slug,
            "content": post.content,
            "excerpt": excerpt,
            "category": metadata.get("category", "未分类"),
            "tags": tags,
            "status": metadata.get("status", "draft"),
            "published_at": published_at,
        }

        # Validate required fields
        if not title or title == "未命名文章":
            return {"error": "文章标题不能为空"}

        # Create article
        article = await create_article(article_data)
        return {"success": True, "article": article}

    except Exception as e:
        logger.exception("Failed to import article from markdown: %s", str(e))
        return {"error": f"导入失败: {str(e)}"}


_search_cache: OrderedDict[tuple, SearchMatch | None] = OrderedDict()


def _match_body(path: Path, updated_at: str | None, needle: str) -> SearchMatch | None:
    """只缓存短查询和短标题的命中片段，不保留正文或 Markdown 语法树。"""
    if len(needle) > 256:
        return match_markdown(_frontmatter_load_file(path).content, needle)
    stat = path.stat()
    key = (path, updated_at, stat.st_mtime_ns, stat.st_size, stat.st_ino, needle)
    if key in _search_cache:
        _search_cache.move_to_end(key)
        return _search_cache[key]
    match = match_markdown(_frontmatter_load_file(path).content, needle)
    if not match or len(match.heading or "") <= 512:
        _search_cache[key] = match
        if len(_search_cache) > 512:
            _search_cache.popitem(last=False)
    return match


async def search_articles(
    query: str,
    status: Literal["draft", "published"] | None = None,
    category: str | None = None,
    tags: list[str] | None = None,
    page: int = 1,
    page_size: int = 10,
) -> tuple[list[dict], int]:
    """Search articles by query string in title, content, excerpt, or tags.

    Args:
        query: Search keyword
        status: Filter by article status
        category: Filter by category
        tags: Filter by tags (any match)
        page: Page number
        page_size: Items per page

    Returns:
        Tuple of (articles list, total count)
    """
    async with _index_lock:
        index_data = _load_index()
        if status == "published":
            index_data = public_index(index_data)
        articles = list(index_data.values())

    # Filter by status
    if status:
        articles = [a for a in articles if a.get("status") == status]

    # Filter by category
    if category:
        articles = [a for a in articles if a.get("category") == category]

    # 旧文章的标签可能是 null；统一成空列表，避免筛选或序列化失败。
    for article in articles:
        if article.get("tags") is None:
            article["tags"] = []

    # Filter by tags (any match)
    if tags:
        articles = [
            a for a in articles
            if any(tag in a.get("tags", []) for tag in tags)
        ]

    # 仅在元数据未命中时读取候选正文，不重复加载整份索引和访问统计。
    needle = " ".join(query.lower().split())
    if needle:
        filtered = []
        for article in articles:
            match = match_metadata(article, needle)
            if not match:
                path = POSTS_DIR / f"{article['id']}.md"
                try:
                    match = _match_body(path, article.get("updated_at"), needle)
                except (OSError, ValueError):
                    logger.warning("搜索跳过无法读取的文章：%s", article["id"])
                    continue
            if match:
                filtered.append({
                    **article,
                    "match_excerpt": match.excerpt,
                    "match_heading": match.heading,
                    "match_heading_index": match.heading_index,
                })
        articles = filtered

    # Sort by updated_at descending
    articles.sort(key=lambda x: x.get("updated_at", ""), reverse=True)

    total = len(articles)
    start = (page - 1) * page_size
    end = start + page_size
    paginated = articles[start:end]

    return paginated, total


async def get_article_facets(status: str | None = "published", *, require_file: bool = True) -> dict:
    """按文章数统计，不受列表每页条数限制。同一篇的重复标签只计一次。"""
    rows = await article_metadata(status, require_file=require_file)
    categories = Counter(item["category"] for item in rows if item.get("category"))
    tags = Counter(tag for item in rows for tag in set(item.get("tags") or []) if tag)

    def options(counts: Counter) -> list[dict]:
        return [{"name": name, "count": count} for name, count in sorted(counts.items())]

    return {"total": len(rows), "categories": options(categories), "tags": options(tags)}


# ==================== Like Management ====================

def _load_likes() -> dict[str, int]:
    """Load likes data from file.

    Returns:
        Dictionary mapping article_id to like count
    """
    if not LIKES_FILE.exists():
        return {}
    try:
        # Use utf-8-sig to handle UTF-8 BOM if present
        with open(LIKES_FILE, encoding="utf-8-sig") as f:
            data = json.load(f)
        return data
    except (OSError, json.JSONDecodeError) as e:
        logger.warning("Failed to load likes file: %s", e)
        return {}


def _save_likes_atomic(likes_data: dict[str, int]) -> None:
    """Save likes atomically to avoid corruption."""
    _ensure_directories()

    # Write to temporary file first
    temp_file = LIKES_FILE.with_suffix(".tmp")
    try:
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(likes_data, f, ensure_ascii=False, indent=2)

        # Atomic rename (overwrites target if exists)
        temp_file.replace(LIKES_FILE)
    except Exception:
        # Clean up temp file if something goes wrong
        if temp_file.exists():
            temp_file.unlink()
        raise


async def get_article_likes(article_id: str) -> int:
    """Get the number of likes for an article.

    Args:
        article_id: Article ID

    Returns:
        Number of likes
    """
    async with _index_lock:
        likes_data = _load_likes()
        return likes_data.get(article_id, 0)


async def increment_article_likes(article_id: str) -> int:
    """Increment the like count for an article.

    Args:
        article_id: Article ID

    Returns:
        New like count
    """
    async with _index_lock:
        likes_data = _load_likes()
        current_count = likes_data.get(article_id, 0)
        likes_data[article_id] = current_count + 1
        _save_likes_atomic(likes_data)
        return current_count + 1


async def decrement_article_likes(article_id: str) -> int:
    """Decrement the like count for an article.

    Args:
        article_id: Article ID

    Returns:
        New like count (won't go below 0)
    """
    async with _index_lock:
        likes_data = _load_likes()
        current_count = likes_data.get(article_id, 0)
        new_count = max(0, current_count - 1)

        # Remove the key if count reaches 0 to avoid storing zero values
        if new_count == 0 and article_id in likes_data:
            del likes_data[article_id]
        else:
            likes_data[article_id] = new_count

        _save_likes_atomic(likes_data)
        return new_count


# ==================== View Management ====================

def _load_views() -> dict[str, int]:
    """Load views data from file.

    Returns:
        Dictionary mapping article_id to view count
    """
    if not VIEWS_FILE.exists():
        return {}
    try:
        # Use utf-8-sig to handle UTF-8 BOM if present
        with open(VIEWS_FILE, encoding="utf-8-sig") as f:
            data = json.load(f)
        return data
    except (OSError, json.JSONDecodeError) as e:
        logger.warning("Failed to load views file: %s", e)
        return {}


def _save_views_atomic(views_data: dict[str, int]) -> None:
    """Save views atomically to avoid corruption."""
    _ensure_directories()

    # Write to temporary file first
    temp_file = VIEWS_FILE.with_suffix(".tmp")
    try:
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(views_data, f, ensure_ascii=False, indent=2)

        # Atomic rename (overwrites target if exists)
        temp_file.replace(VIEWS_FILE)
    except Exception:
        # Clean up temp file if something goes wrong
        if temp_file.exists():
            temp_file.unlink()
        raise


async def get_article_views(article_id: str) -> int:
    """Get the number of views for an article.

    Args:
        article_id: Article ID

    Returns:
        Number of views
    """
    async with _index_lock:
        views_data = _load_views()
        return views_data.get(article_id, 0)


async def increment_article_views(article_id: str) -> int | None:
    """Increment the view count for an article.

    Args:
        article_id: Article ID

    Returns:
        New view count
    """
    async with _index_lock:
        if _load_index().get(article_id, {}).get('status') != 'published' or not has_article_file(article_id):
            return None
        views_data = _load_views()
        current_count = views_data.get(article_id, 0)
        views_data[article_id] = current_count + 1
        _save_views_atomic(views_data)
        return current_count + 1
