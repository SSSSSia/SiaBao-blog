"""内容备份的统一范围与完整性校验，宿主机命令和后台下载共用，仅需标准库。"""
from __future__ import annotations

import json
import os
import stat
from contextlib import contextmanager
from datetime import datetime
from pathlib import PurePosixPath

CONTENT = ("server/data", "server/public")
FILES = {"index.json", "site_config.json", "comments_index.json", "series.json", "likes.json", "views.json"}
FOLDERS = {"posts", "comments", "revisions", "history", "media-trash", "uploads"}


class Problem(Exception):
    """只向输出和状态文件写入稳定的错误码。"""


def allowed(name):
    path = PurePosixPath(name)
    parts = path.parts
    if len(parts) < 3 or parts[0] != "server" or "\\" in name or ":" in name:
        return False
    if any(p.startswith(".") or p in {"..", "node_modules"} for p in parts):
        return False
    if path.suffix.lower() in {".tmp", ".bak", ".pem", ".key", ".p12", ".env", ".part", ".lock", ".pfx", ".ppk"}:
        return False
    if path.name.lower() in {"id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"}:
        return False
    if parts[1] == "public":
        return True
    return parts[1] == "data" and (
        (len(parts) == 3 and parts[2] in FILES) or (len(parts) >= 4 and parts[2] in FOLDERS)
    )


def require_strings(row, *fields):
    if not isinstance(row, dict) or any(not isinstance(row.get(field), str) for field in fields):
        raise Problem("content")


def check_time(value):
    # 生产主机可能使用早于 3.11 的 Python，需要兼容 UTC 尾缀。
    if not isinstance(value, str):
        raise Problem("content")
    datetime.fromisoformat(value.replace("Z", "+00:00"))


def check_metadata(path, value):
    """在没有 FastAPI 依赖的主机上核对读取文章、版本和专栏所必需的字段。"""
    if len(path.parts) == 2 and path.parent.name == "history":
        if not isinstance(value, list):
            raise Problem("content")
        for row in value:
            require_strings(row, "id", "title", "kind", "content")
            check_time(row.get("saved_at"))
    elif len(path.parts) == 2 and path.parent.name == "revisions":
        require_strings(value, "revision_id", "title", "content")
        check_time(value.get("base_updated_at"))
    elif path.as_posix() == "series.json":
        require_strings(value, "version")
        if not value["version"] or not isinstance(value.get("series"), list):
            raise Problem("content")
        for row in value["series"]:
            require_strings(row, "title", "slug")
            ids = row.get("article_ids")
            if not isinstance(ids, list) or not all(isinstance(key, str) for key in ids):
                raise Problem("content")
    elif len(path.parts) == 1 and path.name in FILES and not isinstance(value, dict):
        raise Problem("content")


def _checked_stat(path):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise Problem("scope")
    return info


def _fingerprint(info):
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise Problem("scope")
    # Windows 的 lstat、fstat 对 ctime 的定义不同，仅在 POSIX 使用该字段。
    changed = info.st_ctime_ns if os.name == "posix" else None
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, changed


@contextmanager
def open_checked(path, expected):
    """核对打开的文件本身，防止扫描后路径已被替换。"""
    def opener(name, flags):
        return os.open(name, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))

    with open(path, "rb", opener=opener) as stream:
        if _fingerprint(os.fstat(stream.fileno())) != expected:
            raise Problem("changes")
        yield stream


def _walk(folder, prefix):
    # 用 iterdir 保证目录不可读时中止，不能跳过无法核验的内容。
    for path in folder.iterdir():
        info = _checked_stat(path)
        name = prefix + "/" + path.name
        if stat.S_ISDIR(info.st_mode):
            yield from _walk(path, name)
        elif allowed(name):
            yield name, (path, _fingerprint(info))


def content_files(data, public):
    """物理目录可位于 /app 下，备份内始终使用原仓库的 server/ 路径。"""
    files = {}
    for prefix, folder in zip(CONTENT, (data, public)):
        _checked_stat(folder.parent)
        if not stat.S_ISDIR(_checked_stat(folder).st_mode):
            raise Problem("content")
        files.update(_walk(folder, prefix))
    return files


def validated_snapshot(data, public):
    try:
        files = content_files(data, public)
        index = None
        posts = set()
        for name, (path, fingerprint) in files.items():
            if not name.startswith("server/data/"):
                continue
            if path.suffix == ".json":
                with open_checked(path, fingerprint) as stream:
                    value = json.loads(stream.read().decode("utf-8-sig"))
                check_metadata(path.relative_to(data), value)
                if name == "server/data/index.json":
                    index = value
            elif path.parent == data / "posts" and path.suffix == ".md":
                posts.add(path.stem)
        if not isinstance(index, dict) or set(index) != posts:
            raise Problem("content")
        for key, row in index.items():
            require_strings(row, "id", "title", "slug")
            if (row["id"] != key or not row["slug"] or not row["title"]
                    or row.get("status", "draft") not in ("draft", "published")):
                raise Problem("content")
            check_time(row.get("created_at"))
            check_time(row.get("updated_at"))
            if row.get("published_at") is not None:
                check_time(row["published_at"])
    except (ValueError, OSError, RecursionError) as exc:
        raise Problem("content") from exc
    return files


def read_content(root):
    return set(validated_snapshot(root / CONTENT[0], root / CONTENT[1]))
