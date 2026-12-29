"""Comment schemas for request and response models."""
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class CommentBase(BaseModel):
    """Base comment schema."""

    content: str = Field(..., min_length=1, max_length=5000, description="Comment content")
    article_id: str = Field(..., description="Associated article ID")
    parent_id: str | None = Field(None, description="Parent comment ID for replies")


class CommentCreate(CommentBase):
    """Schema for creating a new comment."""

    author_name: str = Field(..., min_length=1, max_length=100, description="Author name")
    author_email: str | None = Field(None, description="Author email")


class CommentUpdate(BaseModel):
    """Schema for updating an existing comment."""

    content: str = Field(..., min_length=1, max_length=5000, description="Updated comment content")


class CommentResponse(CommentBase):
    """Schema for comment response."""

    id: str
    author_name: str
    author_email: str | None = None
    created_at: datetime
    updated_at: datetime
    likes: int = 0
    replies: list["CommentResponse"] = []

    model_config = ConfigDict(from_attributes=True)
