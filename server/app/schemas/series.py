"""管理端专栏配置。公开响应只由校验后的已发布文章生成。"""
from typing import Annotated
from urllib.parse import unquote, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic_core import PydanticCustomError


class Series(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    slug: str = Field(max_length=64, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    title: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=500)
    cover: str = Field(default="", max_length=2048)
    article_ids: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(max_length=1000)
    published: bool = False

    @field_validator("cover")
    @classmethod
    def valid_cover(cls, value: str) -> str:
        if not value:
            return value
        error = PydanticCustomError("cover_url", "封面需使用 /public/ 下的图片或 HTTPS 地址")
        try:
            url = urlsplit(value)
            # port 属性会拒绝格式错误或越界的端口。
            _ = url.port
        except ValueError:
            raise error from None
        path = unquote(url.path)
        if ("\\" in value or "\\" in path or ".." in path.split("/") or
                any(char.isspace() or ord(char) < 32 for char in value)):
            raise error
        if value.startswith("/public/") and path != "/public/":
            return value
        if url.scheme == "https" and url.hostname and url.username is None:
            return value
        raise error

    @model_validator(mode="after")
    def validate_members(self):
        if self.published and not self.article_ids:
            raise PydanticCustomError("empty_series", "请添加文章后再发布专栏")
        if len(self.article_ids) != len(set(self.article_ids)):
            raise PydanticCustomError("duplicate_member", "同一专栏不能重复收录文章")
        return self


class SeriesConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    version: str = Field(min_length=1, max_length=128)
    series: list[Series] = Field(max_length=100)

    @field_validator("series")
    @classmethod
    def unique_slugs(cls, entries: list[Series]) -> list[Series]:
        if len({entry.slug for entry in entries}) != len(entries):
            raise PydanticCustomError("duplicate_slug", "专栏链接不能重复")
        return entries
