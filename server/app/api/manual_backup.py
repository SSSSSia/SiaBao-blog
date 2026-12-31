"""管理员手动备份。容器只读回执并向固定的宿主机套接字发出一次请求。"""
import asyncio
import json
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response

from app.api.deps import get_admin_user
from app.core import R
from app.schemas.backup import Confirmation
from app.services.operations import BACKUP_MESSAGES, _timestamp

router = APIRouter(tags=["Backup"])
STATES = {
    "running": "正在备份到内容仓库，可离开本页",
    "verified": "内容仓库已同步，远端提交核验通过",
    "pending": "核验时仍有变更，请稍后重新备份",
    "failed": "备份未完成，请查看内容备份检查结果",
}


def location() -> Path | None:
    receipt = os.getenv("BLOG_BACKUP_STATUS")
    return Path(receipt).parent if receipt else None


def status(directory: Path | None):
    configured = bool(directory and (directory / "backup.sock").is_socket())
    result = dict(configured=configured, state="idle", started_at=None, finished_at=None,
                  detail="尚未手动备份" if configured else "服务器未启用手动同步，仍可下载备份")
    if not directory:
        return result
    try:
        record = json.loads((directory / "manual.json").read_text("utf-8"))
        state = record["state"]
        started = _timestamp(record["started_at"])
        finished = None
        if state == "running":
            # 宿主机任务最长 30 分钟，意外关机时也要能结束轮询。
            if datetime.now(UTC) - started > timedelta(minutes=31):
                return {**result, "state": "failed", "detail": "上次任务未返回结果，请重新核验"}
        else:
            end = _timestamp(record["finished_at"])
            if end < started:
                raise ValueError("time")
            finished = end.isoformat()
        detail = STATES[state]
        if state == "failed":
            detail = BACKUP_MESSAGES.get(record.get("reason"), detail)
        if state == "pending" and record.get("reason") == "unpushed":
            detail = "已有本地提交，等待推送"
        result.update(state=state, detail=detail, started_at=started.isoformat(), finished_at=finished)
    except FileNotFoundError:
        pass
    except (OSError, KeyError, ValueError, TypeError, OverflowError):
        result.update(state="failed", detail="无法读取手动备份回执")
    return result


async def request_sync(directory: Path):
    async with asyncio.timeout(6):
        reader, writer = await asyncio.open_unix_connection(str(directory / "backup.sock"), limit=64)
        try:
            writer.write(b"backup\n")
            await writer.drain()
            return await reader.readline()
        finally:
            writer.close()
            await writer.wait_closed()


@router.get("/api/operations/backup")
async def get_backup(response: Response, _admin: Annotated[dict, Depends(get_admin_user)]) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    return R.ok(data=status(location()))


@router.post("/api/operations/backup", status_code=202)
async def start_backup(body: Confirmation, response: Response, _admin: Annotated[dict, Depends(get_admin_user)]) -> R:
    response.headers["Cache-Control"] = "private, no-store"
    if not body.confirm:
        raise HTTPException(422, "请确认同步到已配置的私有内容仓库")
    directory = location()
    if not directory or not (directory / "backup.sock").is_socket():
        raise HTTPException(503, "服务器未启用手动同步，仍可下载备份")
    try:
        reply = await request_sync(directory)
    except (OSError, TimeoutError, ValueError):
        raise HTTPException(503, "未收到备份确认，请先刷新查看任务状态") from None
    if reply == b"busy\n":
        raise HTTPException(409, "服务器正在备份或核验，请稍后再试")
    if reply != b"accepted\n":
        raise HTTPException(503, "未能启动备份，请检查服务器上的备份服务")
    return R.ok(data=status(directory))
