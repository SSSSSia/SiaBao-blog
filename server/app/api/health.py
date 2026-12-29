"""Health check API routes."""
from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.api.deps import get_admin_user
from app.core import R
from app.services import operations

router = APIRouter(tags=["Health"])


@router.get("/health")
async def health_check() -> R:
    """Health check endpoint."""
    return R.ok(message="Server is running", data={"status": "ok"})


@router.get("/api/operations/status")
async def get_operations_status(
    response: Response, _admin: Annotated[dict, Depends(get_admin_user)], refresh: bool = False,
) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    return R.ok(data=await operations.monitor.read(refresh=refresh))
