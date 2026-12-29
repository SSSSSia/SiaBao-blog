# -*- coding: utf-8 -*-
"""Article schemas."""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ArticleStats(BaseModel):
    """Article statistics."""

    likes: int = 0
    views: int = 0



class ArticleBase(BaseModel):
    """Base article schema."""

    title: str = Field(..., min_length=1, max_length=200)
    slug: str = Field(..., min_length=1, max_length=200)
    content: str
    excerpt: str | None = None
    category: str = Field(default="未分类", max_length=50)
    tags: list[str] = Field(default_factory=list)
    status: Literal["draft", "published"] = "draft"


class ArticleCreate(ArticleBase):
    """Article creation schema."""

    temp_article_id: str | None = Field(
        None, max_length=160, pattern=r"^temp_[A-Za-z0-9_-]+$",
        description="临时文章 ID，用于迁移临时上传的图片（如 temp_1234567890_abc123）"
    )
    published_at: datetime | None = Field(None, description="发布时间")


class ArticleUpdate(BaseModel):
    """Article update schema."""

    title: str | None = Field(None, min_length=1, max_length=200)
    content: str | None = None
    excerpt: str | None = None
    category: str | None = Field(None, max_length=50)
    tags: list[str] | None = None
    status: Literal["draft", "published"] | None = None
    published_at: datetime | None = None
    base_updated_at: datetime | None = None
    revision_id: str | None = None


class ArticleRevision(BaseModel):
    """仅供管理员继续编辑，允许稍后再补齐分类和标签。"""

    title: str = Field(max_length=200)
    content: str
    excerpt: str | None = None
    category: str = Field(default="", max_length=50)
    tags: list[str] = Field(default_factory=list)
    published_at: datetime | None = None
    base_updated_at: datetime
    revision_id: str | None = None


class ArticleListItem(BaseModel):
    """Article list item schema (without content for list views)."""

    id: str
    public_path: str | None = None
    title: str
    slug: str
    excerpt: str | None = None
    category: str = "未分类"
    tags: list[str] = []
    status: Literal["draft", "published"] = "draft"
    published_at: datetime | None = None
    updated_at: datetime
    created_at: datetime
    stats: ArticleStats = Field(default_factory=ArticleStats)


class ArticleSearchItem(ArticleListItem):
    """搜索专用的纯文本片段，章节序号从 0 开始，包含所有级别与同名标题。"""

    match_excerpt: str = ""
    match_heading: str | None = None
    match_heading_index: int | None = None


class ArticleResponse(ArticleBase):
    """Article response schema (full content)."""

    id: str
    public_path: str | None = None
    published_at: datetime | None = None
    updated_at: datetime
    created_at: datetime
    stats: ArticleStats = Field(default_factory=ArticleStats)

    model_config = ConfigDict(from_attributes=True)


class ArticleListResponse(BaseModel):
    """Article list response schema."""

    articles: list[ArticleListItem]
    total: int
    page: int = 1
    page_size: int = 10


class HealthResponse(BaseModel):
    """Health check response."""

    status: str
    message: str = "OK"


class StatisticsResponse(BaseModel):
    """Statistics response."""

    total_articles: int = 0
    published_articles: int = 0
    draft_count: int = 0
    category_count: int = 0
    tag_count: int = 0
    total_views: int = 0
    total_likes: int = 0


class ArticleCountResponse(BaseModel):
    """Article count response."""

    total: int
    published: int
    draft: int
