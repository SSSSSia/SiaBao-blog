# -*- coding: utf-8 -*-
"""Image cleanup service.

This module provides automatic cleanup functionality for images.
With content-based deduplication (MD5 hash as filename), duplicate images
are prevented at upload time.

Cleanup functions:
1. cleanup_article_images - Clean unused images when saving articles
2. cleanup_old_avatar - Clean old avatar when updating site config
3. delete_images_by_article - Delete only unreferenced images when deleting an article
"""
import json
import logging
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from app.core import APIException
from app.services import article_history, file_repository as repo
from app.services.series_service import load_config

logger = logging.getLogger(__name__)

# 图片存储目录
UPLOAD_DIR = Path(__file__).parent.parent.parent / "public" / "uploads"


def extract_image_paths_from_markdown(content: str) -> set[str]:
    """从 Markdown 内容中提取所有图片路径.

    支持的格式：
    - 标准 Markdown: ![alt](/public/uploads/...)
    - HTML img: <img src="/public/uploads/...">
    """
    image_paths = set()

    # 匹配 Markdown 格式: ![alt](path)
    md_pattern = r'!\[.*?\]\((/public/uploads/[^\)]+)\)'
    image_paths.update(re.findall(md_pattern, content))

    # 匹配 HTML img 标签
    html_pattern = r'<img[^>]+src="(/public/uploads/[^"]+)"'
    image_paths.update(re.findall(html_pattern, content))

    return image_paths


def _series_covers() -> set[str]:
    """覆盖全部已保存专栏，包含草稿和因文章暂时下线而隐藏的封面。"""
    config = load_config()
    if not config:
        return set()
    return {unquote(urlsplit(row.cover).path) for row in config.series if row.cover}


def _unused_files(article_id: str, content: str | None = None) -> list[Path]:
    """扫描完成再删除。删除文章时原文已移除，索引中仍可能保留其条目。"""
    prefix = f"/public/uploads/{article_id}/"
    try:
        candidates = {
            path for path in (UPLOAD_DIR / article_id).iterdir() if path.is_file()
        }

        def protect(text: str) -> None:
            # 匹配实际文件路径，兼容绝对 URL、查询参数、HTML 和引用式 Markdown。
            if prefix in text:
                candidates.difference_update({p for p in candidates if prefix + p.name in text})

        index = repo._load_index()
        if not repo.INDEX_FILE.is_file():
            return []
        posts = {p.stem: p for p in repo.POSTS_DIR.iterdir() if p.suffix == ".md"}
        if index.keys() - posts.keys() - {article_id}:
            return []
        if content is not None:
            if article_id not in posts or article_id not in index:
                return []
            protect(content)
        for key, meta in index.items():
            if key != article_id or content is not None:
                protect(meta.get("cover") or "")
        for key, post in posts.items():
            if key != article_id or content is not None:
                protect(post.read_text(encoding="utf-8-sig"))
        for cover in _series_covers():
            protect(cover)

        try:
            revisions = list((repo.DATA_DIR / "revisions").iterdir())
        except FileNotFoundError:
            revisions = []
        for path in revisions:
            if path.suffix == ".json":
                revision = json.loads(path.read_text(encoding="utf-8-sig"))
                if not isinstance(revision, dict) or not isinstance(revision.get("content"), str):
                    return []
                protect(revision["content"])
        history = repo.DATA_DIR / "history"
        if history.exists():
            for path in history.iterdir():
                if path.suffix == ".json":
                    for version in article_history.load(path):
                        protect(unquote(version["content"]))
        return list(candidates)
    except (OSError, ValueError, TypeError, APIException, repo.ArticleIndexError):
        logger.warning("无法核对全部文章、修订稿和专栏，跳过文章 %s 的图片清理", article_id)
        return []


def delete_images_by_article(article_id: str) -> int:
    """删除指定文章目录中没有其他引用的图片.

    Args:
        article_id: 文章 ID

    Returns:
        删除的文件数量
    """
    article_dir = UPLOAD_DIR / article_id
    if not article_dir.exists():
        return 0

    count = 0
    try:
        for file in _unused_files(article_id):
            file.unlink()
            count += 1
        # 删除空目录
        if article_dir.exists() and not any(article_dir.iterdir()):
            article_dir.rmdir()
    except OSError:
        pass

    return count


def cleanup_article_images(article_id: str, article_content: str) -> dict:
    """清理指定文章目录中未被引用的图片.

    在保存文章时自动调用，清理该文章目录中未被文章内容引用的图片。

    Args:
        article_id: 文章 ID
        article_content: 文章内容（Markdown）

    Returns:
        清理统计信息，包含 deleted_count 和 freed_space
    """
    article_dir = UPLOAD_DIR / article_id
    if not article_dir.exists():
        return {"deleted_count": 0, "freed_space": 0, "freed_space_mb": 0}

    deleted_count = 0
    freed_space = 0

    for img_file in _unused_files(article_id, article_content):
        if img_file.suffix not in {".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp"}:
            continue
        try:
            file_size = img_file.stat().st_size
            img_file.unlink()
            deleted_count += 1
            freed_space += file_size
        except OSError:
            continue

    # 如果目录为空，删除目录
    if article_dir.exists() and not any(article_dir.iterdir()):
        try:
            article_dir.rmdir()
        except OSError:
            pass

    return {
        "deleted_count": deleted_count,
        "freed_space": freed_space,
        "freed_space_mb": round(freed_space / (1024 * 1024), 2),
    }


def cleanup_old_avatar(new_avatar_path: str | None = None) -> dict:
    """清理旧头像图片.

    在更新站点配置时自动调用，删除 general 目录中除当前头像外的所有图片。
    由于头像路径是唯一的，可以安全地删除其他所有 general 目录下的图片。

    Args:
        new_avatar_path: 新头像路径（保留），如果为 None 则清理所有

    Returns:
        清理统计信息，包含 deleted_count 和 freed_space
    """
    general_dir = UPLOAD_DIR / "general"
    if not general_dir.exists():
        return {"deleted_count": 0, "freed_space": 0, "freed_space_mb": 0}

    try:
        covers = _series_covers()
    except (APIException, ValueError):
        logger.warning("无法核对专栏封面，跳过头像清理")
        return {"deleted_count": 0, "freed_space": 0, "freed_space_mb": 0}

    deleted_count = 0
    freed_space = 0

    # 遍历 general 目录中的所有图片文件
    for ext in {".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp"}:
        for img_file in general_dir.glob(f"*{ext}"):
            if not img_file.is_file():
                continue

            # 计算相对路径
            relative_path = f"/public/uploads/general/{img_file.name}"

            # 如果是新头像，则保留；否则删除
            if relative_path == new_avatar_path or relative_path in covers:
                continue

            file_size = img_file.stat().st_size
            try:
                img_file.unlink()
                deleted_count += 1
                freed_space += file_size
            except OSError:
                # 删除失败，跳过
                pass

    # 如果目录为空，删除目录
    if general_dir.exists() and not any(general_dir.iterdir()):
        try:
            general_dir.rmdir()
        except OSError:
            pass

    return {
        "deleted_count": deleted_count,
        "freed_space": freed_space,
        "freed_space_mb": round(freed_space / (1024 * 1024), 2),
    }
