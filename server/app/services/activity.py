"""北京时间逐日匿名汇总。只存计数和已公开的标识，不保存访问记录。"""
import logging
import os
import re
import unicodedata
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import unquote

from pydantic import BaseModel, ConfigDict, Field, NonNegativeInt

from app.services import file_repository as repo


logger = logging.getLogger(__name__)
PERIOD = 60
ZONE = timezone(timedelta(hours=8))
# 非公开标签的输入只允许归入固定主题，包含隐私信息的查询不会出现在明细中。
TOPICS = frozenset("""
ai agent agents rag graphrag hipporag lightrag raptor llm embedding transformer
langchain langgraph mcp prompt token bert python java kotlin rust c++ c# go golang
javascript typescript js ts node nodejs react vue angular vite css html markdown
katex fastapi flask django docker nginx linux windows git github kubernetes k8s
redis mysql sqlite postgresql mongodb database api http https sql websocket
算法 数据结构 面试 网络 编程 图谱 知识图谱 大模型 检索 增强检索 检索增强生成 向量 向量数据库
搜索 搜索引擎 机器学习 深度学习 人工智能 智能体 数据库 操作系统 前端 后端 部署 博客 图片
""".split())


class Day(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    pages: NonNegativeInt = 0
    searches: NonNegativeInt = 0
    views: dict[str, NonNegativeInt] = Field(default_factory=dict)
    finishes: dict[str, NonNegativeInt] = Field(default_factory=dict)
    terms: dict[str, NonNegativeInt] = Field(default_factory=dict)
    missing: dict[str, NonNegativeInt] = Field(default_factory=dict)
    jumps: dict[str, NonNegativeInt] = Field(default_factory=dict)


def today() -> date:
    return datetime.now(ZONE).date()


def _path(day: date) -> Path:
    return Path(os.environ.get("BLOG_METRICS_DIR") or repo.DATA_DIR) / "activity" / (day.isoformat() + ".json")


def _trim(now: date) -> None:
    folder = _path(now).parent
    cutoff = (now - timedelta(days=PERIOD - 1)).isoformat()
    for item in folder.glob("????-??-??.json"):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", item.stem) and item.stem < cutoff:
            item.unlink(missing_ok=True)


def _read(day: date) -> Day | None:
    try:
        return Day.model_validate_json(_path(day).read_bytes())
    except FileNotFoundError:
        return None


def _bump(values: dict, key: str, limit: int = 1000) -> None:
    if key in values or len(values) < limit:
        values[key] = values.get(key, 0) + 1


def _topic(query: str) -> str | None:
    if len(query) > 50:
        return None
    name = unicodedata.normalize("NFKC", query).casefold().strip()
    if name in TOPICS:
        return name
    if not re.fullmatch(r"[a-z0-9\u4e00-\u9fff +#_-]{2,24}", name) or re.search(r"\d{5}", name):
        return None
    for post in repo.public_index().values():
        for tag in [post.get("category"), *(post.get("tags") or [])]:
            if isinstance(tag, str) and name == tag.casefold().strip():
                return name
    return None


def _update(kind: str, source: str, target: str, query: str, found: bool) -> None:
    now = today()
    day = _read(now)
    if day is None:
        _trim(now)
        day = Day()
    if kind == "search":
        day.searches += 1
        if name := _topic(query):
            _bump(day.terms, name, 256)
            if not found:
                _bump(day.missing, name, 256)
    elif kind == "page":
        day.pages += 1
    elif kind == "view":
        # 由已验证文章存在且公开的浏览量接口提供 ID。
        day.pages += 1
        _bump(day.views, source)
    else:
        public = repo.public_index()
        paths = {unquote(row["public_path"]): key for key, row in public.items()}
        paths.update({"/articles/" + key: key for key in public})
        start = paths.get(unquote(source).rstrip("/"))
        end = paths.get(unquote(target).rstrip("/"))
        if kind == "finish" and start and day.finishes.get(start, 0) < day.views.get(start, 0):
            _bump(day.finishes, start)
        elif kind == "jump" and start and end and start != end:
            _bump(day.jumps, start + "/" + end)
        else:
            return

    path = _path(now)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    try:
        temp.write_text(day.model_dump_json(), encoding="utf-8")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


async def record(kind: str, *, source: str = "", target: str = "", query: str = "", found: bool = False) -> None:
    async with repo._index_lock:
        try:
            _update(kind, source, target, query, found)
        except (ValueError, OSError, TypeError):
            # 不覆盖损坏的统计，也不让可选统计中断阅读、搜索。异常可能含原始输入。
            logger.warning("匿名统计未能写入，请检查统计目录和当日文件")


def _ranking(days: list[Day], key: str) -> list[dict]:
    counts = Counter()
    for day in days:
        counts.update(getattr(day, key))
    return [{"name": name, "count": count} for name, count in counts.most_common(8)]


async def report(days: int) -> dict:
    now = today()
    dates = [now - timedelta(days=i) for i in reversed(range(PERIOD))]
    async with repo._index_lock:
        _trim(now)
        observed = [_read(d) for d in dates]
        public = repo.public_index()

    span = next((PERIOD - i for i, day in enumerate(observed) if day is not None), 0)
    series = [day or Day() for day in observed]
    current, previous = series[-days:], series[-2 * days:-days]
    gap = max(0, days - span)
    posts = []
    for key, row in public.items():
        views = sum(day.views.get(key, 0) for day in current)
        earlier = sum(day.views.get(key, 0) for day in previous)
        posts.append({
            "id": key, "title": row.get("title") or "无标题", "views": views,
            "finished": sum(day.finishes.get(key, 0) for day in current),
            "change": views - earlier if span >= days * 2 else None,
            "daily": [None] * gap + [day.views.get(key, 0) for day in current[gap:]],
        })
    links = Counter()
    for day in current:
        links.update(day.jumps)
    jumps = []
    for pair, count in links.most_common():
        source, _, target = pair.partition("/")
        if source in public and target in public:
            jumps.append({"source": public[source]["title"], "target": public[target]["title"], "count": count})
            if len(jumps) == 8:
                break
    return {
        "covered": days - gap, "dates": [d.isoformat() for d in dates[-days:]],
        "daily": [None] * gap + [day.pages for day in current[gap:]],
        "views": sum(row["views"] for row in posts), "finished": sum(row["finished"] for row in posts),
        "posts": sorted(posts, key=lambda row: -row["views"]),
        "searches": sum(day.searches for day in current),
        "terms": _ranking(current, "terms"), "missing": _ranking(current, "missing"), "jumps": jumps,
    }
