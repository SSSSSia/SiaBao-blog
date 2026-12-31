"""图片引用和私有回收站。所有修改从文章仓库锁内调用。"""
import filecmp
import json
import logging
import re
import shutil
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote, unquote
from uuid import uuid4

from app.core import APIException
from app.services import article_history, file_repository as repo
from app.services.series_service import load_config

IMAGE_TYPES = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
    ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
}
EXTENSIONS = set(IMAGE_TYPES)
MEDIA_PATH = re.compile(r"(?<![\w.-])public/uploads/([\w.-]+/[^/\\\r\n?\"<>#]*?\.(?:jpe?g|png|gif|webp|svg))(?=$|[^\w.])", re.I)


def folder_path(root: Path, folder: str) -> Path:
    if not re.fullmatch(r"[\w-][\w.-]{0,199}", folder) or folder.endswith("."):
        raise APIException("无效的图片目录")
    path = root / folder
    if path.is_symlink() or path.resolve().parent != root.resolve():
        raise APIException("图片目录不可用")
    return path


def image_path(root: Path, key: str) -> Path:
    parts = key.split("/")
    if len(parts) != 2 or not re.fullmatch(r"[\w-][\w .()-]{0,240}", parts[1]):
        raise APIException("无效的图片名称")
    file = folder_path(root, parts[0]) / parts[1]
    if file.suffix.lower() not in EXTENSIONS or file.is_symlink():
        raise APIException("无效的图片文件")
    return file


def references(extra: str = "") -> dict:
    """扫描所有可恢复的内容。任何来源损坏时，禁止将未知引用当成零引用。"""
    result = defaultdict(list)

    def add(text: str, kind: str, title: str, owner: str | None = None) -> None:
        ref = {"kind": kind, "title": title, "article_id": owner}
        for key in set(MEDIA_PATH.findall(unquote(text))):
            if ref not in result[key]:
                result[key].append(ref)

    try:
        index = repo._load_index(for_write=True)
        for key, meta in index.items():
            body = (repo.POSTS_DIR / f"{key}.md").read_text(encoding="utf-8-sig")
            add(body + "\n" + json.dumps(meta, ensure_ascii=False), "article", meta["title"], key)
        for table in ("revisions", "history"):
            directory = repo.DATA_DIR / table
            if not directory.exists():
                continue
            for file in directory.iterdir():
                if file.suffix != ".json":
                    continue
                if table == "history":
                    rows = article_history.load(file)
                else:
                    rows = [json.loads(file.read_text(encoding="utf-8-sig"))]
                for row in rows:
                    if not isinstance(row, dict) or not isinstance(row.get("content"), str):
                        raise ValueError("修订内容不可读")
                    add(row["content"] + "\n" + (row.get("excerpt") or ""),
                        "history" if table == "history" else "revision",
                        row.get("title") or "未命名笔记", file.stem)
        config = load_config()
        for series in config.series if config else []:
            add(series.cover + "\n" + series.description, "series", series.title)
        settings = repo.DATA_DIR / "site_config.json"
        if settings.exists():
            site = json.loads(settings.read_text(encoding="utf-8-sig"))
            if not isinstance(site, dict):
                raise ValueError("站点配置不可读")
            add(json.dumps(site, ensure_ascii=False), "site", "站点配置")
            # 旧头像以 general/name.jpg 存储，前台 getImageUrl 会自动补齐上传目录。
            profile = site.get("user_profile") or {}
            if not isinstance(profile, dict):
                raise ValueError("个人信息不可读")
            avatar = profile.get("avatar") or ""
            if not isinstance(avatar, str):
                raise ValueError("头像路径不可读")
            if avatar and not avatar.startswith(("/", "https://", "http://")):
                add("/public/uploads/" + avatar, "site", "站点配置")
        add(extra, "editing", "正在保存的内容")
    except (OSError, ValueError, TypeError, APIException, repo.ArticleIndexError) as exc:
        raise APIException("无法完整核对图片引用，已停止清理。请检查文章索引、修订、历史版本及站点配置。",
                           status_code=503) from exc
    return result


def _trash() -> Path:
    return repo.DATA_DIR / "media-trash"


def _record(root: Path, key: str) -> tuple[Path, dict]:
    if not re.fullmatch("[a-f0-9]{32}", key):
        raise APIException("无效的回收站编号")
    directory = _trash() / key
    if any(p.is_symlink() for p in (_trash(), directory, directory / "info.json", directory / "content.bin")):
        raise APIException("无效的回收站文件")
    try:
        record = json.loads((directory / "info.json").read_text(encoding="utf-8"))
        original = image_path(root, record["path"])
        datetime.fromisoformat(record["removed_at"])
        return directory, {**record, "id": key, "filename": original.name}
    except FileNotFoundError as exc:
        raise APIException("回收站文件不存在", status_code=404) from exc
    except (KeyError, ValueError, TypeError) as exc:
        raise APIException("回收记录损坏，请检查备份", status_code=503) from exc


def inventory(root: Path) -> dict:
    refs = references()
    items, trash = [], []
    for folder in root.iterdir() if root.exists() else []:
        if not folder.is_dir() or folder.is_symlink():
            continue
        for file in folder.iterdir():
            if not file.is_file() or file.is_symlink() or file.suffix.lower() not in EXTENSIONS:
                continue
            key = file.relative_to(root).as_posix()
            try:
                image_path(root, key)
            except APIException:
                continue
            stat = file.stat()
            items.append({
                "path": key, "filename": file.name, "size": stat.st_size, "url": "/public/uploads/" + quote(key),
                "modified_at": datetime.fromtimestamp(stat.st_mtime, UTC).isoformat(),
                "temporary": folder.name.startswith("temp_"), "references": refs.get(key, []),
            })
    for directory in _trash().iterdir() if _trash().exists() else []:
        if directory.is_dir() and (directory / "info.json").is_file():
            _, row = _record(root, directory.name)
            links = refs.get(row["path"], [])
            trash.append({**row, "references": links, "can_purge": not links})
    return {"items": sorted(items, key=lambda x: x["modified_at"], reverse=True),
            "trash": sorted(trash, key=lambda x: x["removed_at"], reverse=True)}


def _copy_verified(source: Path, target: Path) -> None:
    # 生产的 public 和 data 是两个挂载点，不能依赖跨设备 rename。
    try:
        with target.open("xb") as out:
            with source.open("rb") as src:
                shutil.copyfileobj(src, out)
        if not filecmp.cmp(source, target, shallow=False):
            raise OSError("图片复制核验失败")
    except FileExistsError as exc:
        raise APIException("目标已有同名文件，不会覆盖", status_code=409) from exc
    except OSError:
        target.unlink(missing_ok=True)
        raise


def remap_temporary_images(
    content: str, excerpt: str | None, session: str, article_id: str,
) -> tuple[str, str | None, set[str]]:
    """重试时即使临时文件已清理，也能按请求中的路径还原首次提交的正文。"""
    names = set()

    def replace(match: re.Match) -> str:
        folder, name = match[1].split("/", 1)
        if folder != session:
            return match[0]
        names.add(unquote(name))
        return f"public/uploads/{article_id}/{name}"

    return MEDIA_PATH.sub(replace, content), MEDIA_PATH.sub(replace, excerpt) if excerpt else excerpt, names


def prepare_temporary_images(root: Path, session: str, article_id: str, names: set[str]) -> list[Path]:
    """先核验全部引用，再复制。索引落盘前保留原图，上次中断留下的副本可以复用。"""
    sources = []
    for name in sorted(names):
        source = image_path(root, f"{session}/{name}")
        target = image_path(root, f"{article_id}/{name}")
        if not source.is_file() or not source.stat().st_size:
            raise repo.ArticleConflictError("临时图片已丢失或为空，请重新上传后再保存")
        if target.exists() and not (target.is_file() and filecmp.cmp(source, target, shallow=False)):
            raise repo.ArticleConflictError("图片与上次保存不一致，请核对后再保存")
        sources.append(source)

    if sources:
        folder = folder_path(root, article_id)
        folder.mkdir(exist_ok=True)
        for source in sources:
            target = folder / source.name
            if not target.exists():
                _copy_verified(source, target)
    return sources


def release_temporary_images(sources: list[Path]) -> None:
    """仅在保存成功后释放不再被其他文章、修订或配置使用的临时图。"""
    if not sources:
        return
    try:
        refs = references()
        folder = sources[0].parent
        for source in sources:
            if not refs.get(f"{folder.name}/{source.name}"):
                source.unlink(missing_ok=True)
        if not any(folder.iterdir()):
            folder.rmdir()
    except (OSError, APIException):
        logging.getLogger(__name__).warning("文章已保存，临时图清理暂缓")


def recycle(root: Path, key: str, refs: dict | None = None) -> dict:
    file = image_path(root, key)
    if not file.is_file():
        raise APIException("图片已不存在", status_code=404)
    if (refs if refs is not None else references()).get(key):
        raise APIException("图片仍有引用，请先移除引用", status_code=409)
    directory = _trash() / uuid4().hex
    directory.mkdir(parents=True)
    record = {"path": key, "filename": file.name, "size": file.stat().st_size,
              "removed_at": datetime.now(UTC).isoformat()}
    try:
        _copy_verified(file, directory / "content.bin")
        (directory / "info.json").write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
        file.unlink()
    except OSError:
        if file.is_file():
            (directory / "content.bin").unlink(missing_ok=True)
            (directory / "info.json").unlink(missing_ok=True)
            directory.rmdir()
        raise
    return {**record, "id": directory.name}


def trash_file(root: Path, key: str) -> tuple[Path, dict]:
    """预览、恢复和永久删除只操作已核对的私有副本。"""
    directory, record = _record(root, key)
    source = directory / "content.bin"
    if not source.is_file() or source.stat().st_size != record.get("size"):
        raise APIException("回收文件不完整，请检查备份", status_code=409)
    return source, record


def finish(root: Path, key: str, *, restore: bool) -> None:
    source, record = trash_file(root, key)
    directory = source.parent
    if restore:
        target = image_path(root, record["path"])
        target.parent.mkdir(parents=True, exist_ok=True)
        _copy_verified(source, target)
    elif references().get(record["path"]):
        raise APIException("图片仍有引用，请先恢复原图或移除引用", status_code=409)
    source.unlink()
    (directory / "info.json").unlink()
    directory.rmdir()
