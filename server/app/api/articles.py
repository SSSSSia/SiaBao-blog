# -*- coding: utf-8 -*-
"""Articles API routes."""
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from app.services import activity

from app.api.deps import get_admin_user, get_current_user_optional
from app.core import R, not_found_response
from app.core.config import get_settings
from app.schemas.article import ArticleCreate, ArticleRevision, ArticleUpdate
from app.services.article_service import (
    create_article,
    discard_article_revision,
    get_article_revision,
    save_article_revision,
    delete_article,
    export_article_markdown,
    get_article_facets,
    get_article_by_id,
    get_articles,
    get_article_counts,
    get_heatmap_data,
    get_running_days,
    get_statistics,
    import_article_from_markdown,
    increment_views,
    like_article,
    search_articles,
    unlike_article,
    update_article,
)
from app.services.file_repository import article_versions
from app.services.ai_summary_service import generate_summary

router = APIRouter(prefix="/articles", tags=["Articles"])
settings = get_settings()


def _is_admin_user(current_user: dict | None) -> bool:
    return bool(current_user and current_user.get("sub") == settings.admin_username)


def _resolve_public_status_filter(status_value: str | None, is_admin: bool) -> str | None:
    # Admin:
    # - None => all status
    # - all => all status
    # - published/draft => exact filter
    if is_admin:
        if status_value in (None, "", "all"):
            return None
        return status_value

    # Public:
    # always limited to published
    return "published"


# IMPORTANT: Specific routes must be defined BEFORE parameterized routes
# Statistics and count endpoints (no parameters)
@router.get("/statistics")
async def get_statistics_endpoint(
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> R:
    """Get blog statistics (admin only)."""
    stats = await get_statistics()
    return R.ok(data=stats)


class Signal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["page", "finish", "jump"]
    source: str = Field("", max_length=512)
    target: str = Field("", max_length=512)


def _allow_stats(request: Request) -> bool:
    return request.headers.get("dnt") != "1" and request.headers.get("sec-gpc") != "1"


@router.post("/activity", status_code=204)
async def record_activity(request: Request, event: Signal) -> Response:
    if _allow_stats(request):
        await activity.record(event.kind, source=event.source, target=event.target)
    return Response(status_code=204)


@router.get("/activity")
async def get_activity(response: Response, _admin: Annotated[dict, Depends(get_admin_user)], days: int = 7) -> R:
    if days not in (7, 30):
        raise HTTPException(status_code=422, detail="请选择 7 天或 30 天")
    response.headers["Cache-Control"] = "private, no-store"
    try:
        return R.ok(data=await activity.report(days))
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="统计文件异常，请检查后重试") from exc


@router.get("/count")
async def get_article_counts_endpoint(
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> R:
    """Get article counts by status (admin only)."""
    counts = await get_article_counts()
    return R.ok(data=counts)


@router.get("/heatmap")
async def get_heatmap_endpoint(
    _admin: Annotated[dict, Depends(get_admin_user)],
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> R:
    """Get writing activity heatmap data (admin only).

    ``year`` 不传时默认返回有文章的最新一年；响应同时携带全部可用年份列表。
    """
    heatmap = await get_heatmap_data(year)
    return R.ok(data=heatmap)


@router.get("/running-days")
async def get_running_days_endpoint() -> R:
    """Get blog running days (public)."""
    data = await get_running_days()
    return R.ok(data=data)


@router.get("")
async def list_articles(
    status: str | None = None,
    category: str | None = None,
    tag: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=1000),
    admin: bool = Query(False, description="后台管理作用域：传 1 时要求管理员鉴权"),
    current_user: Annotated[dict | None, Depends(get_current_user_optional)] = None,
) -> R:
    """Get list of articles with filtering and pagination."""
    # 后台管理发起的请求必须携带有效管理员令牌，否则明确返回 401 跳转登录，
    # 避免令牌失效时被静默降级为“仅已发布”视图（草稿消失、状态筛选错乱）。
    if admin and not _is_admin_user(current_user):
        raise HTTPException(
            status_code=401,
            detail="Admin authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    is_admin = _is_admin_user(current_user)
    effective_status = _resolve_public_status_filter(status, is_admin)

    articles, total = await get_articles(
        status=effective_status, category=category, tag=tag, page=page, page_size=page_size,
        # 后台保留缺少正文的索引，方便排查。管理员访问前台时与访客一致。
        require_file=not admin and effective_status == "published",
    )
    return R.ok(
        data={
            "articles": articles,
            "total": total,
            "page": page,
            "page_size": page_size,
        }
    )


@router.get("/search")
async def search_articles_endpoint(
    request: Request,
    q: str = Query("", description="Search keyword"),
    status: str | None = Query(None, description="Filter by status"),
    category: str | None = Query(None, description="Filter by category"),
    tags: str | None = Query(None, description="Filter by tags (comma-separated)"),
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(10, ge=1, le=1000, description="Items per page"),
    admin: bool = Query(False, description="后台管理作用域：传 1 时要求管理员鉴权"),
    current_user: Annotated[dict | None, Depends(get_current_user_optional)] = None,
) -> R:
    """Search articles by keyword in title, content, excerpt, or tags."""
    # 后台管理发起的搜索必须携带有效管理员令牌，否则明确返回 401 跳转登录，
    # 避免令牌失效时被静默降级为“仅已发布”视图（草稿消失、状态筛选错乱）。
    if admin and not _is_admin_user(current_user):
        raise HTTPException(
            status_code=401,
            detail="Admin authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    is_admin = _is_admin_user(current_user)
    effective_status = _resolve_public_status_filter(status, is_admin)

    tags_list = None
    if tags:
        tags_list = [t.strip() for t in tags.split(",") if t.strip()]

    articles, total = await search_articles(
        query=q,
        status=effective_status,
        category=category,
        tags=tags_list,
        page=page,
        page_size=page_size,
    )
    if q.strip() and page == 1 and not is_admin and _allow_stats(request):
        await activity.record("search", query=q, found=total > 0)
    return R.ok(
        data={
            "articles": articles,
            "total": total,
            "page": page,
            "page_size": page_size,
        }
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_new_article(
    article_data: ArticleCreate,
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> R:
    """Create new article (admin only)."""
    article = await create_article(article_data)
    return R.ok(message="Article created", data=article)


@router.get("/facets")
async def article_facets(
    admin: bool = False,
    current_user: Annotated[dict | None, Depends(get_current_user_optional)] = None,
) -> R:
    """后台可单独请求含草稿的聚合，前台即使已登录也只统计公开文章。"""
    if admin and not _is_admin_user(current_user):
        raise HTTPException(status_code=401, detail="Admin authentication required")
    return R.ok(data=await get_article_facets(None if admin else "published", admin=admin))


@router.get("/categories")
async def list_categories() -> R:
    data = await get_article_facets()
    return R.ok(data={"categories": [item["name"] for item in data["categories"]]})


@router.get("/tags")
async def list_tags() -> R:
    data = await get_article_facets()
    return R.ok(data={"tags": data["tags"]})


@router.get("/{article_id}")
async def get_article(
    article_id: str,
    current_user: Annotated[dict | None, Depends(get_current_user_optional)] = None,
) -> R:
    """Get article by ID."""
    article = await get_article_by_id(article_id)
    if not article:
        return not_found_response(message="Article not found")

    is_admin = _is_admin_user(current_user)
    if article.status != "published" and not is_admin:
        return not_found_response(message="Article not found")

    return R.ok(data=article)


@router.get("/{article_id}/history")
@router.get("/{article_id}/history/{version}")
async def read_article_history(
    article_id: str, response: Response, _admin: Annotated[dict, Depends(get_admin_user)],
    version: str | None = None,
) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    data = await article_versions(article_id, version)
    if data is None:
        return not_found_response(message="找不到文章或版本")
    return R.ok(data=data)


@router.get("/{article_id}/revision")
async def read_working_copy(
    article_id: str, response: Response, _admin: Annotated[dict, Depends(get_admin_user)]
) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        revision = await get_article_revision(article_id)
    except KeyError:
        return not_found_response(message="文章不存在")
    return R.ok(data=revision)


@router.put("/{article_id}/revision")
async def write_working_copy(
    article_id: str, revision: ArticleRevision, _admin: Annotated[dict, Depends(get_admin_user)]
) -> R:
    saved = await save_article_revision(article_id, revision)
    if not saved:
        return not_found_response(message="文章不存在")
    return R.ok(data=saved)


@router.delete("/{article_id}/revision")
async def discard_working_copy(
    article_id: str, revision_id: str, _admin: Annotated[dict, Depends(get_admin_user)]
) -> R:
    if not await discard_article_revision(article_id, revision_id):
        return not_found_response(message="文章不存在")
    return R.ok(message="已放弃修订稿")


@router.put("/{article_id}")
async def update_existing_article(
    article_id: str,
    article_data: ArticleUpdate,
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> R:
    """Update existing article (admin only)."""
    # 允许省略未更新字段，但不能用 null 覆盖正文或必填元数据。
    required = {"title", "content", "status", "category", "tags"}
    if any(getattr(article_data, field) is None for field in required & article_data.model_fields_set):
        raise HTTPException(status_code=422, detail="文章必填字段不能为 null")
    if article_data.status == "published":
        current = await get_article_by_id(article_id)
        if current and current.status == "draft":
            effective = {**current.model_dump(), **article_data.model_dump(exclude_unset=True)}
            if (not effective["category"].strip() or not any(t.strip() for t in effective["tags"])
                    or len(effective["content"].strip()) < 10 or len(effective["title"].strip()) < 2
                    or effective["title"].strip() == "未命名笔记"):
                raise HTTPException(status_code=422, detail="请到编辑页补齐标题、正文、分类和标签后再发布")
            if not article_data.base_updated_at:
                article_data.base_updated_at = current.updated_at
    article = await update_article(article_id, article_data)
    if not article:
        return not_found_response(message="Article not found")
    return R.ok(message="Article updated", data=article)


@router.delete("/{article_id}")
async def delete_existing_article(
    article_id: str,
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> R:
    """Delete article (admin only)."""
    success = await delete_article(article_id)
    if not success:
        return not_found_response(message="Article not found")
    return R.ok(message="Article deleted")


@router.get("/{article_id}/export")
async def export_article(
    article_id: str,
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> Response:
    """Export article as markdown file (admin only)."""
    content = await export_article_markdown(article_id)
    if not content:
        return not_found_response(message="Article not found")

    article = await get_article_by_id(article_id)
    filename = f"{article.slug if article else article_id}.md"

    return Response(
        content=content,
        media_type="text/markdown",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
        },
    )


@router.post("/import", status_code=status.HTTP_201_CREATED)
async def import_article(
    file: Annotated[UploadFile, File(description="Markdown file to import")],
    _admin: Annotated[dict, Depends(get_admin_user)],
) -> R:


    if not file.filename.lower().endswith(".md"):
        return R.fail(message="Only .md files are allowed", data={"detail": "Only .md files are allowed"})

    max_file_size = 5 * 1024 * 1024
    content = await file.read(max_file_size + 1)


    if len(content) > max_file_size:
        return R.fail(message="File size exceeds limit", data={"detail": "File size exceeds 5MB limit"})

    try:
        content_str = content.decode("utf-8")
    except UnicodeDecodeError:
        return R.fail(message="Invalid file encoding", data={"detail": "Please use UTF-8."})

    result = await import_article_from_markdown(content_str, file.filename)

    if "error" in result:
        return R.fail(message=result["error"])

    return R.ok(
        message="Article imported",
        data={"article": result.get("article")},
    )


@router.post("/{article_id}/views")
async def increment_article_views_endpoint(article_id: str, request: Request) -> R:
    """Increment article view count."""
    new_count = await increment_views(article_id)
    if new_count is None:
        return not_found_response(message="Article not found")
    if _allow_stats(request):
        await activity.record("view", source=article_id)
    return R.ok(message="View recorded", data={"views": new_count})


@router.post("/{article_id}/like")
async def like_article_endpoint(article_id: str) -> R:
    """Like an article."""
    new_count = await like_article(article_id)
    return R.ok(message="Liked", data={"likes": new_count})


@router.delete("/{article_id}/like")
async def unlike_article_endpoint(article_id: str) -> R:
    """Unlike an article."""
    new_count = await unlike_article(article_id)
    return R.ok(message="Unliked", data={"likes": new_count})


@router.post("/{article_id}/ai-summary")
async def generate_ai_summary_endpoint(
    article_id: str,
    _admin: Annotated[dict, Depends(get_admin_user)],
    revision_id: str | None = None,
) -> R:
    """Generate AI summary for an article (admin only)."""
    # Get article first
    article = await get_article_by_id(article_id)
    if not article:
        return not_found_response(message="Article not found")

    article_dict = article.model_dump()
    if revision_id:
        revision = await get_article_revision(article_id)
        if not revision or revision["revision_id"] != revision_id:
            raise HTTPException(status_code=409, detail="修订稿已变化，请重新打开文章")
        article_dict = revision

    try:
        # Generate summary using AI service
        summary = await generate_summary(
            title=article_dict.get("title", ""),
            content=article_dict.get("content", "")
        )

        if not summary:
            return R.fail(message="Generated summary is empty")

        return R.ok(
            message="Summary generated successfully",
            data={"summary": summary}
        )
    except ValueError as e:
        return R.fail(message=str(e))
    except Exception as e:
        return R.fail(message=f"Failed to generate summary: {str(e)}")
