# -*- coding: utf-8 -*-
"""Article service using file-based storage.

This module provides the service layer for article operations,
delegating to the file repository for persistence.
"""
import logging
from datetime import datetime
from typing import Literal

from app.schemas.article import (
    ArticleCreate,
    ArticleListItem,
    ArticleResponse,
    ArticleRevision,
    ArticleSearchItem,
    ArticleUpdate,
)
from app.services.file_repository import (
    create_article as create_article_in_repo,
)
from app.services.file_repository import (
    delete_article as delete_article_from_repo,
)
from app.services.file_repository import (
    export_article_markdown as export_article_markdown_from_repo,
)
from app.services.file_repository import (
    get_article_by_id as get_article_by_id_from_repo,
)
from app.services.file_repository import (
    get_article_by_slug as get_article_by_slug_from_repo,
)
from app.services.file_repository import (
    get_articles as get_articles_from_repo,
)
from app.services.file_repository import (
    import_article_from_markdown as import_article_from_markdown_in_repo,
)
from app.services.file_repository import (
    search_articles as search_articles_from_repo,
)
from app.services.file_repository import (
    update_article as update_article_in_repo,
)
from app.services.file_repository import (
    get_article_facets as article_facets_from_repo,
)
from app.services.file_repository import (
    increment_article_likes,
    decrement_article_likes,
    increment_article_views,
    save_revision,
    get_revision,
    discard_revision,
)

from app.services.publication import refresh_publication

logger = logging.getLogger(__name__)


def _article_to_response(article: dict) -> ArticleResponse:
    """Convert article dict to response schema."""
    return ArticleResponse(**article)


async def get_articles(
    status: Literal["draft", "published"] | None = None,
    category: str | None = None,
    page: int = 1,
    page_size: int = 10,
    require_file: bool = False,
    tag: str | None = None,
) -> tuple[list[ArticleListItem], int]:
    """Get list of articles with filtering and pagination (without content)."""
    articles, total = await get_articles_from_repo(
        status=status, category=category, tag=tag, page=page, page_size=page_size, require_file=require_file
    )
    # Convert to ArticleListItem (without content)
    return [ArticleListItem(**a) for a in articles], total


async def get_article_by_id(article_id: str) -> ArticleResponse | None:
    """Get article by ID."""
    article = await get_article_by_id_from_repo(article_id)
    if article:
        return _article_to_response(article)
    return None


async def get_article_by_slug(slug: str) -> ArticleResponse | None:
    """Get article by slug."""
    article = await get_article_by_slug_from_repo(slug)
    if article:
        return _article_to_response(article)
    return None


async def create_article(article_data: ArticleCreate) -> ArticleResponse:
    """Create new article.

    Args:
        article_data: 文章创建数据，可能包含 temp_article_id 用于图片迁移
    """
    # Convert to dict, extract temp_article_id separately
    # Use mode='json' to serialize datetime objects to ISO format strings
    article_dict = article_data.model_dump(mode='json')
    temp_article_id = article_dict.pop("temp_article_id", None)

    # Pass both article data and temp_article_id to repository
    article = await create_article_in_repo(article_dict, temp_article_id=temp_article_id)
    if article["status"] == "published":
        await refresh_publication()
    return _article_to_response(article)


async def save_article_revision(article_id: str, revision: ArticleRevision) -> dict | None:
    return await save_revision(article_id, revision.model_dump(mode="json"))


async def get_article_revision(article_id: str) -> dict | None:
    return await get_revision(article_id)


async def discard_article_revision(article_id: str, revision_id: str) -> bool:
    return await discard_revision(article_id, revision_id)


async def update_article(article_id: str, article_data: ArticleUpdate) -> ArticleResponse | None:
    """Update existing article."""
    # Convert update schema to dict, excluding None values
    # Use mode='json' to serialize datetime objects to ISO format strings
    update_dict = article_data.model_dump(exclude_unset=True, mode='json')
    article = await update_article_in_repo(article_id, update_dict)
    if article:
        await refresh_publication()
        return _article_to_response(article)
    return None


async def delete_article(article_id: str) -> bool:
    """Delete article."""
    deleted = await delete_article_from_repo(article_id)
    if deleted:
        await refresh_publication()
    return deleted


async def export_article_markdown(article_id: str) -> str | None:
    """Export article as markdown string."""
    return await export_article_markdown_from_repo(article_id)


async def import_article_from_markdown(
    content: str, filename: str | None = None
) -> dict[str, str | ArticleResponse | dict]:
    """Import article from markdown content.

    Returns dict with 'success' and 'article' (if success), or 'error' (if failed).
    """
    result = await import_article_from_markdown_in_repo(content, filename)

    # Convert article dict to response if import succeeded
    if "article" in result:
        if result["article"]["status"] == "published":
            await refresh_publication()
        result["article"] = _article_to_response(result["article"])

    return result


async def search_articles(
    query: str,
    status: Literal["draft", "published"] | None = None,
    category: str | None = None,
    tags: list[str] | None = None,
    page: int = 1,
    page_size: int = 10,
) -> tuple[list[ArticleSearchItem], int]:
    """Search articles by query string."""
    articles, total = await search_articles_from_repo(
        query=query,
        status=status,
        category=category,
        tags=tags,
        page=page,
        page_size=page_size,
    )
    return [ArticleSearchItem(**a) for a in articles], total


async def get_article_facets(status: str | None = "published", *, admin: bool = False) -> dict:
    return await article_facets_from_repo(status, require_file=not admin)


async def like_article(article_id: str) -> int:
    """Like an article.

    Args:
        article_id: Article ID

    Returns:
        New like count
    """
    return await increment_article_likes(article_id)


async def unlike_article(article_id: str) -> int:
    """Unlike an article.

    Args:
        article_id: Article ID

    Returns:
        New like count
    """
    return await decrement_article_likes(article_id)


async def increment_views(article_id: str) -> int | None:
    """Increment the view count for an article.

    Args:
        article_id: Article ID

    Returns:
        New view count
    """
    return await increment_article_views(article_id)


async def get_statistics() -> dict:
    """Get blog statistics.

    Returns:
        Dictionary with total, published, draft counts, categories, tags, views, likes
    """
    # Get all articles without status filter
    all_articles, total = await get_articles_from_repo(page=1, page_size=10000)

    published = [a for a in all_articles if a.get("status") == "published"]
    drafts = [a for a in all_articles if a.get("status") == "draft"]

    # Count unique categories
    categories = set()
    for article in all_articles:
        cat = article.get("category")
        if cat:
            categories.add(cat)

    # Count unique tags
    tag_counts = {}
    for article in all_articles:
        tags = article.get("tags", [])
        for tag in tags:
            tag_counts[tag] = tag_counts.get(tag, 0) + 1

    # Calculate total views and likes
    total_views = sum(a.get("stats", {}).get("views", 0) for a in all_articles)
    total_likes = sum(a.get("stats", {}).get("likes", 0) for a in all_articles)

    return {
        "total_articles": total,
        "published_articles": len(published),
        "draft_count": len(drafts),
        "category_count": len(categories),
        "tag_count": len(tag_counts),
        "total_views": total_views,
        "total_likes": total_likes,
    }


async def get_article_counts() -> dict:
    """Get article counts by status.

    Returns:
        Dictionary with total, published, draft counts
    """
    all_articles, total = await get_articles_from_repo(page=1, page_size=10000)

    published = sum(1 for a in all_articles if a.get("status") == "published")
    draft = sum(1 for a in all_articles if a.get("status") == "draft")

    return {
        "total": total,
        "published": published,
        "draft": draft,
    }


async def get_heatmap_data(year: int | None = None) -> dict:
    """Get writing activity heatmap data.

    Args:
        year: 目标年份。None 时默认取有文章的最新一年（首次加载无需预知年份）。

    Returns:
        Dictionary with:
        - 'dates': YYYY-MM-DD -> {"count": N, "articles": [{title, slug}]}
        - 'year': 实际生效的年份
        - 'years': 有文章的全部年份（降序），供前端年切换器渲染
        - 'first_year': 第一篇文章发布年份
    """
    all_articles, _ = await get_articles_from_repo(page=1, page_size=10000)

    # 先全量收集发布日期：计算可用年份范围，再按目标年份过滤。
    year_dates: dict[int, list[tuple[str, dict]]] = {}
    for article in all_articles:
        published_at_str = article.get("published_at")
        if not published_at_str:
            continue
        try:
            pub_date = datetime.fromisoformat(
                published_at_str.replace("Z", "+00:00")
            ).replace(tzinfo=None)
        except (ValueError, TypeError):
            continue
        y = pub_date.year
        entry = {
            "title": article.get("title", "无标题"),
            "slug": article.get("slug", ""),
        }
        year_dates.setdefault(y, []).append((pub_date.strftime("%Y-%m-%d"), entry))

    years = sorted(year_dates.keys(), reverse=True)
    if not years:
        return {"dates": {}, "year": None, "years": [], "first_year": None}

    effective_year = year if year in year_dates else years[0]

    date_map: dict[str, dict] = {}
    for date_key, entry in year_dates[effective_year]:
        if date_key not in date_map:
            date_map[date_key] = {"count": 0, "articles": []}
        date_map[date_key]["count"] += 1
        date_map[date_key]["articles"].append(entry)

    return {
        "dates": date_map,
        "year": effective_year,
        "years": years,
        "first_year": years[-1],
    }


async def get_running_days() -> dict:
    """Get blog running days since the blog start date.

    Returns:
        Dictionary with 'running_days' and 'start_date' keys.
    """
    # 博客固定起始日期
    start_date = datetime(2026, 3, 1)
    now = datetime.utcnow()
    running_days = (now - start_date).days

    return {
        "running_days": running_days,
        "start_date": start_date.strftime("%Y-%m-%d"),
    }
