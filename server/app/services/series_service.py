"""专栏配置保存在私有内容目录，读者请求始终按当前公开文章重新过滤。"""
import re
from uuid import uuid4

from pydantic import ValidationError

from app.core import APIException
from app.schemas.article import ArticleListItem
from app.schemas.series import Series, SeriesConfig
from app.services import file_repository as repo

_INITIAL_VERSION = "initial"


def public_articles() -> dict[str, ArticleListItem]:
    """只使用公开索引中的有效文章和实际存在的普通文件。调用方持有文章索引锁。"""
    index = repo._load_index()
    likes = repo._load_likes()
    views = repo._load_views()
    articles = {}
    for key, row in index.items():
        if row.get("status") != "published" or "/" in key or "\\" in key:
            continue
        path = repo.POSTS_DIR / f"{key}.md"
        if not path.is_file() or path.is_symlink():
            continue
        try:
            articles[key] = ArticleListItem.model_validate({
                **row,
                "tags": row.get("tags") or [],
                "stats": {"likes": likes.get(key, 0), "views": views.get(key, 0)},
            })
        except ValidationError:
            # 与文章详情保持一致，异常索引不直接暴露给访客。
            raise repo.ArticleIndexError("文章索引条目无效") from None
    return articles


def _suggestions(articles: dict[str, ArticleListItem]) -> list[Series]:
    """首次打开后台时试排，不写盘。清空并保存后不再生成。"""
    groups = [
        ("rag", "RAG 技术研究", "从索引构建到查询与问答，对照不同检索方法。",
         [r"graphrag.*索引", r"graphrag.*查询", r"hipporag.*索引", r"hipporag.*(?:检索|问答)",
          "lightrag", "raptor", r"think-on-graph|\btog\b", r"graphRAG|hipporag|\brag\b"]),
        ("agent", "Agent 开发", "从模型响应到智能体工作流。", ["openai", "agent"]),
        ("rust", "Rust 学习笔记", "从所有权、借用到结构体。", ["所有权", "rust"]),
        ("programming", "编程基础速查", "编程语法、数据库和开发工具的常用操作。",
         ["python", "java", "mysql 核心", "mysql", "git"]),
        ("blog", "博客开发记录", "记录博客的实现、部署与维护。", ["博客", "运维记录"]),
    ]
    suggestions = []
    for slug, title, description, patterns in groups:
        ids = {}
        for pattern in patterns:
            for article in articles.values():
                if (re.search(pattern, article.title, re.IGNORECASE)
                        or re.fullmatch(pattern, article.category, re.IGNORECASE)):
                    ids[article.id] = None
        suggestions.append(Series(
            slug=slug, title=title, description=description, article_ids=list(ids)[:1000],
        ))
    return suggestions


def load_config() -> SeriesConfig | None:
    """未设置和已保存为空是两个不同的状态。损坏时拒绝自动重置。"""
    path = repo.DATA_DIR / "series.json"
    try:
        return SeriesConfig.model_validate_json(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        raise APIException("专栏配置暂不可用，请检查配置文件", status_code=503) from exc


async def get_admin_series() -> dict:
    async with repo._index_lock:
        config = load_config()
        articles = public_articles()
        if config is None:
            config = SeriesConfig(version=_INITIAL_VERSION, series=_suggestions(articles))
        for item in config.series:
            item.article_ids = [key for key in item.article_ids if key in articles]
            if not item.article_ids:
                item.published = False
        return {
            **config.model_dump(),
            "available_articles": [
                article.model_dump(include={"id", "title", "category"})
                for article in articles.values()
            ],
        }


async def get_public_series() -> list[dict]:
    async with repo._index_lock:
        config = load_config()
        if not config:
            return []
        articles = public_articles()
        result = []
        for item in config.series:
            if not item.published:
                continue
            members = [articles[key] for key in item.article_ids if key in articles]
            if members:
                result.append({
                    "slug": item.slug, "title": item.title, "description": item.description,
                    "cover": item.cover, "articles": members,
                })
        return result


async def save_series(config: SeriesConfig) -> SeriesConfig:
    async with repo._index_lock:
        previous = load_config()
        if config.version != (previous.version if previous else _INITIAL_VERSION):
            raise APIException("专栏已更新，请保留当前修改并刷新后核对", status_code=409)
        articles = public_articles()
        for item in config.series:
            if any(key not in articles for key in item.article_ids):
                raise APIException(f"「{item.title}」中有文章尚未公开或已移除，请刷新后重试", status_code=422)
        saved = config.model_copy(update={"version": str(uuid4())})
        path = repo.DATA_DIR / "series.json"
        temp = path.with_suffix(f".{saved.version}.tmp")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            temp.write_text(saved.model_dump_json(indent=2), encoding="utf-8")
            temp.replace(path)
        except OSError as exc:
            raise APIException("保存专栏失败，请稍后重试", status_code=503) from exc
        finally:
            temp.unlink(missing_ok=True)
        return saved
