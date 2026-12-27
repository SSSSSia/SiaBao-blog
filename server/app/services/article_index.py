"""离线校验或重建文章索引。写入前请停止文章编辑及其他写入进程。

在 server 目录运行 python -m app.services.article_index --data-dir ./data。
默认只读。退出码 0 表示正常，1 表示需要修复，2 表示无法安全处理。
"""
import argparse
import json
import os
import sys
from datetime import date, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

import frontmatter

from app.schemas.article import ArticleListItem


def _read_bytes(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def _parse_previous(raw: bytes | None) -> dict | None:
    if raw is None:
        return {}
    try:
        previous = json.loads(raw.decode("utf-8-sig"))
    except ValueError:
        return None
    return previous if isinstance(previous, dict) else None


def _rebuild(posts: Path, previous: dict) -> dict:
    rebuilt = {}
    for path in sorted(posts.iterdir()):
        if path.suffix != ".md":
            continue
        if not path.is_file() or path.is_symlink():
            raise ValueError(f"请核对文章文件 {path.name}")
        article_id = path.stem
        prior = previous.get(article_id)
        old = prior if isinstance(prior, dict) else {}
        try:
            meta = frontmatter.loads(path.read_text(encoding="utf-8-sig")).metadata
            if not meta.get("title"):
                raise ValueError("缺少标题")
            # 旧版只在索引中保存摘要。保留扩展字段，绝不把正文或未知头字段加入索引。
            row = {"category": "未分类", "tags": [], "published_at": None, **old, "id": article_id}
            for key in ("title", "slug", "excerpt", "category", "tags",
                        "published_at", "created_at", "updated_at"):
                if key in meta:
                    value = meta[key]
                    row[key] = value.isoformat() if isinstance(value, date) else value
            row["slug"] = meta.get("slug") or old.get("slug") or article_id
            # 两份记录对发布状态有分歧时保留草稿，缺少明确发布标记也视为草稿。
            published = meta.get("status") == "published" and (
                article_id not in previous or old.get("status") == "published"
            )
            row["status"] = "published" if published else "draft"
            ArticleListItem.model_validate(row)
        except Exception as exc:
            raise ValueError(f"无法解析 {path.name} 的文章元数据，请核对后重试") from exc
        rebuilt[article_id] = row

    missing = previous.keys() - rebuilt.keys()
    if missing:
        raise ValueError(f"有 {len(missing)} 条索引找不到文章文件，请先恢复原文")
    return rebuilt


def _replace(index: Path, raw: bytes | None, rebuilt: dict) -> None:
    with NamedTemporaryFile(dir=index.parent, delete=False) as temp:
        temp_path = Path(temp.name)
    try:
        with temp_path.open("w", encoding="utf-8") as output:
            json.dump(rebuilt, output, ensure_ascii=False, indent=2, allow_nan=False)
            output.flush()
            os.fsync(output.fileno())
        if _read_bytes(index) != raw:
            raise ValueError("索引在校验期间已变化，请暂停写入并重新校验")
        if raw is not None:
            backup = index.with_name(f"{index.name}.{datetime.now():%Y%m%d-%H%M%S-%f}.bak")
            with backup.open("xb") as output:
                output.write(raw)
                output.flush()
                os.fsync(output.fileno())
            print(f"原索引备份：{backup}")
        temp_path.replace(index)
    finally:
        temp_path.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="离线校验文章索引，默认只读")
    parser.add_argument("--data-dir", type=Path, required=True, help="包含 posts 的数据目录")
    parser.add_argument("--apply", action="store_true", help="停写后使用，备份并替换索引")
    args = parser.parse_args(argv)
    index = args.data_dir / "index.json"
    posts = args.data_dir / "posts"
    try:
        if not posts.is_dir() or posts.is_symlink() or index.is_symlink():
            raise ValueError("请检查数据目录，posts 必须存在且不能使用符号链接")
        raw = _read_bytes(index)
        previous = _parse_previous(raw)
        if previous is None:
            print("原索引无法解析，仅存在于旧索引中的摘要等字段需从备份恢复。")
        rebuilt = _rebuild(posts, previous or {})
        if previous == rebuilt:
            print(f"索引校验通过，共 {len(rebuilt)} 篇。")
            return 0
        if not rebuilt:
            raise ValueError("没有可用于重建的文章文件")
        published = sum(row["status"] == "published" for row in rebuilt.values())
        print(f"拟重建 {len(rebuilt)} 篇，其中已发布 {published} 篇，草稿 {len(rebuilt) - published} 篇。")
        if not args.apply:
            print("只读校验未修改任何文件。确认后暂停写入并添加 --apply 重建。")
            return 1
        _replace(index, raw, rebuilt)
        print("文章索引已重建。")
        return 0
    except (OSError, ValueError, TypeError) as exc:
        print(f"未替换索引：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
