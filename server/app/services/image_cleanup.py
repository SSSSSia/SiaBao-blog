"""文章保存和头像替换只将未引用图片隔离到私有回收站。"""
import logging
from pathlib import Path

from app.core import APIException
from app.services import media_library
from app.services import file_repository as repo

logger = logging.getLogger(__name__)
UPLOAD_DIR = Path(__file__).parent.parent.parent / "public" / "uploads"


def extract_image_paths_from_markdown(content: str) -> set[str]:
    return {"/public/uploads/" + path for path in media_library.MEDIA_PATH.findall(content)}


def _cleanup(folder: str, extra: str = "", only: str | None = None) -> dict:
    count, size = 0, 0
    try:
        directory = media_library.folder_path(UPLOAD_DIR, folder)
        if directory.is_dir() and repo.INDEX_FILE.is_file():
            refs = media_library.references(extra)
            for file in directory.iterdir():
                key = folder + "/" + file.name
                if only and "/public/uploads/" + key != only:
                    continue
                if not file.is_file() or file.is_symlink() or file.suffix.lower() not in media_library.EXTENSIONS:
                    continue
                if not refs.get(key):
                    row = media_library.recycle(UPLOAD_DIR, key, refs)
                    count += 1
                    size += row["size"]
    except (APIException, OSError):
        logger.warning("图片引用不完整或文件不可用，停止回收 %s 下的图片", folder)
    # 保留旧调用约定。回收不释放总磁盘空间。
    return {"deleted_count": count, "recycled_bytes": size, "freed_space": 0, "freed_space_mb": 0}


def delete_images_by_article(article_id: str) -> int:
    return _cleanup(article_id)["deleted_count"]


def cleanup_article_images(article_id: str, article_content: str) -> dict:
    return _cleanup(article_id, article_content)


def cleanup_old_avatar(new_avatar_path: str | None = None, previous: str | None = None) -> dict:
    return _cleanup("general", new_avatar_path or "", previous)
