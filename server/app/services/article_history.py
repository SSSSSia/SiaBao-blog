"""仅管理员读取的历史快照。由文章仓库持有索引锁后调用。"""
import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

LIMIT = 30
FIELDS = ("title", "content", "category", "tags", "excerpt", "published_at")


def load(path: Path) -> list[dict]:
    try:
        rows = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return []
    if not isinstance(rows, list) or not all(
        isinstance(row, dict) and isinstance(row.get("content"), str)
        and isinstance(row.get("id"), str) and isinstance(row.get("title"), str)
        for row in rows
    ):
        raise ValueError("文章历史记录已损坏")
    return rows


def archive(path: Path, *copies: dict | None) -> None:
    """先保留可恢复的旧内容，再允许替换当前文件。写入失败时停止覆盖。"""
    if not any(copies):
        return
    rows = load(path)
    for source in copies:
        if not source:
            continue
        fields = {key: source.get(key) for key in FIELDS}
        if rows and all(rows[0].get(key) == value for key, value in fields.items()):
            continue
        rows.insert(0, {
            **fields, "id": str(uuid4()), "kind": source.get("status", "revision"),
            "saved_at": datetime.now(UTC).isoformat(),
        })
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    try:
        temp.write_text(json.dumps(rows[:LIMIT], ensure_ascii=False), encoding="utf-8")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
