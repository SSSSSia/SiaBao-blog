"""公开专栏、双向引用和管理员专栏配置。"""
from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.api.deps import get_admin_user
from app.core import R
from app.schemas.series import SeriesConfig
from app.services.article_links import get_article_links
from app.services.series_service import get_admin_series, get_public_series, save_series

router = APIRouter(prefix="/series", tags=["Series"])
Admin = Annotated[dict, Depends(get_admin_user)]


@router.get("")
async def list_series() -> R:
    return R.ok(data=await get_public_series())


@router.get("/links/{article_id}")
async def links(article_id: str) -> R:
    return R.ok(data=await get_article_links(article_id))


@router.get("/admin")
async def read_admin_series(response: Response, _admin: Admin) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    return R.ok(data=await get_admin_series())


@router.put("/admin")
async def write_admin_series(config: SeriesConfig, response: Response, _admin: Admin) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    return R.ok(data=await save_series(config))
