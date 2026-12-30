"""管理员主动下载站点私有内容。压缩包只存在于临时文件，不触发 Git 推送。"""
from contextlib import ExitStack
from datetime import datetime, timedelta, timezone
from functools import partial
from shutil import copyfileobj
from tempfile import TemporaryFile
from threading import Lock
from typing import Annotated
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from app.api.deps import get_admin_user
from app.core.response import R, RJSONResponse
from app.schemas.backup import Confirmation
from app.services import backup_scope, file_repository as repo

router = APIRouter(tags=["Backup"])
_busy = Lock()
_CHUNK = 256 * 1024
_HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}


def write_archive(output, files):
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=1) as archive:
        for name, (path, fingerprint) in sorted(files.items()):
            with backup_scope.open_checked(path, fingerprint) as source:
                with archive.open(name, "w", force_zip64=True) as target:
                    copyfileobj(source, target, length=_CHUNK)
        # 空站也需要可识别的正文目录和静态资源挂载点。
        for directory in ("server/data/posts/", "server/public/"):
            if not any(name.startswith(directory) for name in files):
                archive.mkdir(directory)


class _DownloadResponse(StreamingResponse):
    """连接中断或发送失败时同样关闭文件并释放互斥锁。"""

    async def __call__(self, scope, receive, send):
        with self.cleanup:
            await super().__call__(scope, receive, send)


def _error(status, message):
    return RJSONResponse(content=R.fail(message, code=str(status)), status_code=status, headers=_HEADERS)


@router.post("/api/operations/backup/download", response_class=StreamingResponse)
def download_backup(body: Confirmation, _admin: Annotated[dict, Depends(get_admin_user)]):
    # 同步路由由 FastAPI 在线程池中执行，不在异步事件循环里压缩图片。
    if not body.confirm:
        return _error(422, "请确认下载包含私有内容的备份")
    with ExitStack() as cleanup:
        if not _busy.acquire(blocking=False):
            return _error(409, "已有备份下载正在进行，请稍后再试")
        cleanup.callback(_busy.release)
        data = repo.DATA_DIR
        public = data.parent / "public"
        try:
            files = backup_scope.validated_snapshot(data, public)
            output = cleanup.enter_context(TemporaryFile())
            write_archive(output, files)
            # 打包时不长期阻塞文章写入。文件如有增删或修改，放弃这份不一致的快照。
            if backup_scope.content_files(data, public) != files:
                raise backup_scope.Problem("changes")
            size = output.tell()
            output.seek(0)
        except backup_scope.Problem as exc:
            if str(exc) == "changes":
                return _error(409, "备份期间内容已变更，请重新下载")
            return _error(409, "内容校验未通过，请检查文章索引、正文及资源目录")
        except (OSError, ValueError, OverflowError, RecursionError):
            return _error(503, "生成备份失败，请检查文件和临时空间后重试")

        stamp = datetime.now(timezone(timedelta(hours=8))).strftime("%Y%m%d-%H%M%S")
        response = _DownloadResponse(
            iter(partial(output.read, _CHUNK), b""),
            media_type="application/zip",
            headers={
                **_HEADERS, "Content-Length": str(size),
                "Content-Disposition": f'attachment; filename="siabao-content-{stamp}.zip"',
            },
        )
        response.cleanup = cleanup.pop_all()
        return response
