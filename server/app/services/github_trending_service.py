# -*- coding: utf-8 -*-
"""探索页的 GitHub 信号。独立保留官方日榜和周榜，搜索结果只补充星图候选和元数据。"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone

import httpx

from app.core.config import get_settings
from app.services import trend_history
from app.services.file_repository import DATA_DIR

settings = get_settings()
logger = logging.getLogger(__name__)

CACHE_FILE = DATA_DIR / "explore_github_cache.json"
HISTORY_FILE = DATA_DIR / "explore_github_history.json"
GITHUB_API = "https://api.github.com"
REQUEST_TIMEOUT = 15.0  # seconds — project rule: all network calls must time out
# 缓存 schema 版本：payload 结构变更时 bump。旧结构缓存即使 fetched_at 尚在 TTL 内
# 也视为过期——否则部署重启时 preheat 看到「新鲜但缺新字段」的缓存会跳过重抓，
# 新功能静默失效（曾因此上线后 2 小时内 trending 一直是空的）。
CACHE_SCHEMA_VERSION = 3
# 多个页面同时过期、连续点击同步、上游不可用时，合并短时间内的重复请求。
RETRY_SECONDS = 300
FETCH_BUDGET = 35  # 两路并行，给前端 60 秒同步超时留出图谱构建时间

# Topics / languages to query. Keys match curated concept github_topics where
# possible so fetched repos can be joined back to concepts.
QUERY_TOPICS = [
    "react",
    "nextjs",
    "vite",
    "tailwindcss",
    "tauri",
    "agents",
    "rag",
    "llm",
    "ollama",
    "mcp",
    "rust",
    "go",
    "zig",
    "python",
    "astro",
    "bun",
    "biome",
]
QUERY_LANGUAGES = ["rust", "go", "typescript", "python"]

# --- github.com/trending 爬取（官方飙升榜，唯一真实 rising 信号）---
TRENDING_URL = "https://github.com/trending"
TRENDING_PERIODS = ("daily", "weekly")
# 注意：daily 榜在 UTC 午夜重置，刚过午夜（约 00:00–01:00 UTC）抓取可能得到空榜——
# 属数据源日节律而非故障；届时 weekly 仍在，下一个刷新周期 daily 自动恢复。
TRENDING_LANGUAGES = ["rust", "go", "typescript", "python"]
# 缓存中每个榜单（daily/weekly）保留的官方榜条数。
TRENDING_LIST_SIZE = 15
# 爬虫客户端保持匿名：绝不携带 github_token / Authorization 头——PAT 只允许用于
# 官方 API；把自动化页面抓取绑定到账号才是真正的条款/封号风险。这里仅带常规浏览器
# UA，避免默认脚本 UA 直接被 429。请求量：每次刷新 (1 总榜 + N 语言) × 2 周期页。
TRENDING_HEADERS = {
    "Accept": "text/html",
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}

_refresh_lock = asyncio.Lock()
_last_attempt: float | None = None
_failed = False


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _load_cache() -> dict | None:
    if not CACHE_FILE.exists():
        return None
    try:
        with open(CACHE_FILE, encoding="utf-8-sig") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else None
    except (OSError, ValueError) as e:
        logger.warning("Failed to load github cache: %s", e)
        return None


def _save_cache_atomic(data: dict) -> None:
    """Save cache atomically (temp file + replace), mirroring file_repository."""
    CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp_file = CACHE_FILE.with_suffix(".tmp")
    try:
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        temp_file.replace(CACHE_FILE)
    except Exception:
        if temp_file.exists():
            temp_file.unlink()
        raise


def _load_history() -> dict:
    """仅记录真实抓取，旧版历史由 trend_history 迁移。"""
    if not HISTORY_FILE.exists():
        return {}
    try:
        with open(HISTORY_FILE, encoding="utf-8-sig") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError) as e:
        logger.warning("Failed to load github history: %s", e)
        return {}


def _save_history_atomic(data: dict) -> None:
    HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp_file = HISTORY_FILE.with_suffix(".tmp")
    try:
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        temp_file.replace(HISTORY_FILE)
    except Exception:
        if temp_file.exists():
            temp_file.unlink()
        raise


def _build_query(*qualifiers: str) -> str:
    """Join GitHub Search API qualifiers with SPACES (not '+').

    httpx encodes spaces to %20 correctly. A literal '+' would be sent as %2B
    (a literal plus sign), producing a 422 'not a numeric value' error.
    Kept as a pure function so the separator contract is unit-testable.
    """
    return " ".join(q for q in qualifiers if q)


def _build_headers() -> dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if settings.github_token:
        headers["Authorization"] = f"Bearer {settings.github_token}"
    return headers


def _parse_rate_limit(resp: httpx.Response) -> int | None:
    try:
        remaining = int(resp.headers.get("X-RateLimit-Remaining", ""))
    except (TypeError, ValueError):
        return None
    return remaining


async def _search_repos(
    client: httpx.AsyncClient,
    query: str,
    per_page: int = 10,
) -> tuple[list[dict], int | None]:
    """Run one GitHub Search API query. Returns (repos, rate_limit_remaining)."""
    url = f"{GITHUB_API}/search/repositories"
    params = {"q": query, "sort": "stars", "order": "desc", "per_page": per_page}
    try:
        resp = await client.get(url, params=params)
    except httpx.HTTPError as e:
        logger.warning("GitHub search request failed (%s): %s", query, e)
        return [], None

    remaining = _parse_rate_limit(resp)
    if resp.status_code != 200:
        logger.warning(
            "GitHub search non-200 (%s) for %s: %s",
            resp.status_code,
            query,
            resp.text[:200],
        )
        return [], remaining

    try:
        items = resp.json().get("items", [])
    except (ValueError, json.JSONDecodeError):
        return [], remaining

    repos = []
    for it in items:
        created_at = it.get("created_at")
        repos.append(
            {
                "repo": it.get("full_name", ""),
                "stars": it.get("stargazers_count"),
                "language": it.get("language") or "",
                "description": it.get("description") or "",
                "url": it.get("html_url", ""),
                "topics": it.get("topics", []) or [],
                "created_at": created_at,
                "pushed_at": it.get("pushed_at"),
            }
        )
    return repos, remaining


async def _fetch_via_search_api() -> tuple[dict[str, dict], int | None]:
    """Primary path: GitHub Search API across curated topics/languages.

    Returns the raw ``seen`` map (repo -> data, tagged ``_src="search"``) and the
    last observed rate-limit remaining. Assembly/normalization happens once, in
    ``_refresh``, after merging with the scrape source.
    """
    headers = _build_headers()
    seen: dict[str, dict] = {}
    rate_remaining: int | None = None

    async with httpx.AsyncClient(headers=headers, timeout=REQUEST_TIMEOUT) as client:
        week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).strftime("%Y-%m-%d")
        # Per-topic queries. Use spaces as qualifier separators (httpx encodes
        # them properly); literal '+' would be sent as %2B and break the query.
        for topic in QUERY_TOPICS:
            if rate_remaining is not None and rate_remaining <= 1:
                logger.info("GitHub rate limit near zero, stopping early")
                break
            q = _build_query(f"topic:{topic}", "stars:>50", f"pushed:>{week_ago}")
            repos, rate_remaining = await _search_repos(client, q, per_page=8)
            for r in repos:
                r["_src"] = "search"
                seen.setdefault(r["repo"], r)

        # Global recent hot list
        month_ago = (datetime.now(timezone.utc) - timedelta(days=30)).strftime(
            "%Y-%m-%d"
        )
        global_q = _build_query("stars:>1000", f"created:>{month_ago}")
        repos, rate_remaining = await _search_repos(client, global_q, per_page=10)
        for r in repos:
            r["_src"] = "search"
            seen.setdefault(r["repo"], r)

    return seen, rate_remaining


_ARTICLE_RE = re.compile(r"<article[^>]*>.*?</article>", re.S)
_REPO_HREF_RE = re.compile(r'href="/([^"]+/[^"]+)"')
_TOTAL_STARS_RE = re.compile(r'/stargazers"[^>]*>\s*(?:<[^>]+>\s*)*(\d[\d,]*)\s*<')
_PERIOD_STARS_RE = re.compile(r"(\d[\d,]*)\s*stars?\s*(today|this week)")
# trending 页上非仓库的单段路径 href（如 /features、/collections），按段名排除。
_NON_REPO_SEGMENTS = {
    "features",
    "collections",
    "topics",
    "trending",
    "settings",
    "marketplace",
    "sponsors",
    "security",
    "enterprise",
    "pricing",
    "about",
    "site",
    "readme",
}


def _parse_trending_page(html: str, lang: str) -> list[dict]:
    """Parse a github.com/trending page into rank-ordered repo dicts.

    Kept as a pure function so the regex contract is unit-testable. Each
    ``<article>`` row yields the repo full name, its total stars (from the
    ``/stargazers`` link) and the per-period delta ("N stars today / this
    week") — the delta is the genuine rising signal the Search API cannot
    provide. Rows keep page order, which is the official trending rank.
    Intentionally lenient: if GitHub changes its markup this returns an empty
    list — callers treat that as a parse-failure signal worth logging.
    """
    out: list[dict] = []
    for row in _ARTICLE_RE.findall(html):
        repo = None
        for href in _REPO_HREF_RE.findall(row):
            if href.count("/") != 1:
                continue
            owner, name = href.split("/")
            if (
                not owner
                or not name
                or owner.lower() in _NON_REPO_SEGMENTS
                or name.lower() in _NON_REPO_SEGMENTS
            ):
                continue
            repo = href
            break
        if not repo:
            continue

        # 缺少数字和实际零新增要分开，累计 Star 不参与填补缺失的周期增量。
        m_total = _TOTAL_STARS_RE.search(row)
        m_period = _PERIOD_STARS_RE.search(row)
        total_stars = int(m_total[1].replace(",", "")) if m_total else None
        period_stars = int(m_period[1].replace(",", "")) if m_period else None

        out.append(
            {
                "repo": repo,
                "stars": total_stars,
                "momentum": float(period_stars or 0),
                "period_stars": period_stars,
                "language": lang.capitalize(),
                "description": "",
                "url": f"https://github.com/{repo}",
                "topics": [],
                "created_at": None,
                "pushed_at": None,
                "_src": "scrape",
            }
        )
    return out


def _merge_overall_entry(
    seen: dict[str, dict], repo: str, since: str, rank: int, period_stars: int | None, base: dict
) -> None:
    """Fold one overall-trending entry into ``seen`` (pure, unit-testable).

    The primary badge (``trending_since/rank/stars``) goes to the first overall
    list a repo joins in page order (daily pages are scraped before weekly); a
    repo on BOTH lists keeps the primary and records the other period in
    ``trending_also`` so it surfaces under both sidebar tabs.
    """
    membership = {"since": since, "rank": rank, "periodStars": period_stars}
    prev = seen.get(repo)
    if prev is None or not prev.get("trending_since"):
        # 还没有总榜身份（不存在 / 语言榜普通条目）→ 升级为主徽标
        entry = dict(base)
        entry["trending_since"] = since
        entry["trending_rank"] = rank
        entry["trending_stars"] = period_stars
        seen[repo] = entry
    elif prev["trending_since"] == since:
        # 同榜重现：保留更靠前的排名（防御性，总榜每周期只有一页）
        if rank < prev.get("trending_rank", 999):
            prev["trending_rank"] = rank
            prev["trending_stars"] = period_stars
    else:
        # 另一张总榜的身份 → 记为副榜身份（节点在两个 tab 都可见）
        prev["trending_also"] = membership


async def _fetch_trending() -> tuple[dict[str, dict], dict[str, list]]:
    """Scrape github.com/trending daily+weekly (overall + per-language pages).

    This is the only source that reflects genuine rising repos (the Search API
    has no trending sort). Best-effort and lenient — any per-page failure is
    logged and skipped. Returns:

    - ``seen``: repo -> data, tagged ``_src="scrape"``. Repos on the *overall*
      daily/weekly lists carry ``trending_since`` / ``trending_rank`` /
      ``trending_stars`` (the canonical 飙升榜 badge the graph and sidebar
      render); a repo on BOTH periods keeps the daily badge as primary and the
      weekly one in ``trending_also`` so it surfaces under both tabs.
      Language-page repos join the pool as regular coverage so they compete
      under the normal per-topic caps instead of flooding the graph.
    - ``trending``: ``{"daily": [...], "weekly": [...]}`` rank-ordered overall
      entries (``repo/rank/stars/periodStars/language``) for the cache payload
      and the frontend sidebar.
    """
    # 总榜先于各语言页启动，语言页超时不影响已到达的榜单。
    pages = [(since, lang) for lang in ["", *TRENDING_LANGUAGES] for since in TRENDING_PERIODS]

    async def _scrape_page(
        client: httpx.AsyncClient, since: str, lang: str, attempts: int = 2
    ) -> list[dict]:
        url = f"{TRENDING_URL}/{lang}?since={since}" if lang else f"{TRENDING_URL}?since={since}"
        # github.com 的 HTML 端点从部分网络（尤其国内）访问时常被间歇性重置，
        # 单页瞬时失败重试一次能挽回大多数页面。
        for attempt in range(1, attempts + 1):
            try:
                resp = await client.get(url, headers=TRENDING_HEADERS)
                if resp.status_code != 200:
                    logger.warning(
                        "GitHub trending scrape non-200 (%s) for %s",
                        resp.status_code,
                        url,
                    )
                    return []
                parsed = _parse_trending_page(resp.text, lang)
                # Got a 200 (so HTML was served) but matched nothing → the regex
                # likely broke after a GitHub markup change. Surface it so it
                # isn't silently mistaken for "no trending repos this period".
                if not parsed:
                    logger.warning(
                        "GitHub trending scrape parsed 0 repos for %s "
                        "(markup changed? payload=%d bytes)",
                        url,
                        len(resp.text),
                    )
                return parsed
            except httpx.HTTPError as e:
                if attempt >= attempts:
                    logger.warning("GitHub trending scrape failed (%s): %s", url, e)
                    return []
                await asyncio.sleep(1.5)
        return []

    async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT) as client:
        # 并发上限 3：10 页全并发对一个 IP 来说太像机器人流量，容易招致连接重置；
        # 配合单页重试，整体成功率比「更快但更脆」的全并发高。
        sem = asyncio.Semaphore(3)

        deadline = asyncio.get_running_loop().time() + FETCH_BUDGET

        async def _bounded(since: str, lang: str) -> list[dict]:
            try:
                async with asyncio.timeout_at(deadline), sem:
                    return await _scrape_page(client, since, lang)
            except TimeoutError:
                logger.warning("Trending fetch timed out (%s/%s)", since, lang)
                return []

        # Fetch all pages concurrently (bounded) — each page is independent and
        # best-effort.
        results = await asyncio.gather(
            *(_bounded(since, lang) for since, lang in pages)
        )

    seen: dict[str, dict] = {}
    trending: dict[str, list] = {"daily": [], "weekly": []}
    for (since, lang), parsed in zip(pages, results):
        is_overall = lang == ""
        for rank, r in enumerate(parsed, start=1):
            repo = r["repo"]
            r["period"] = since
            if is_overall and rank <= TRENDING_LIST_SIZE:
                # 只有总榜（lang=""）前列才是「飙升榜」本体：badge、豁免、榜单
                # 区块都以它为准；语言榜只作覆盖补充，避免图谱被仓库淹没。
                trending[since].append(
                    {
                        "repo": repo,
                        "rank": rank,
                        "stars": r["stars"],
                        "periodStars": r["period_stars"],
                        "language": r["language"],
                    }
                )
                _merge_overall_entry(
                    seen, repo, since, rank, r["period_stars"], r
                )
            elif repo not in seen:
                # 语言榜 / 总榜尾部：进普通抓取池（无 trending 身份），
                # 与 Search 仓库一起按每话题上限竞争进图。
                seen[repo] = dict(r)

    for since in trending:
        trending[since] = trending[since][:TRENDING_LIST_SIZE]
    return seen, trending


def _trending_key(since: str, rank: int) -> tuple[int, int]:
    """Sort key so daily beats weekly and lower rank wins within a period."""
    return (0 if since == "daily" else 1, rank)


def _assemble_cache(
    seen: dict[str, dict],
    rate_remaining: int | None,
    trending: dict[str, list] | None = None,
    prev_trending: dict[str, list] | None = None,
    prev_meta: dict | None = None,
    fetched_at: str | None = None,
) -> dict:
    """榜单与图谱候选分别保存。官方项目优先入图，图谱大小不影响榜单。"""
    fetched_at = fetched_at or _now_iso()
    repos = sorted(
        seen.values(),
        key=lambda r: (bool(r.get("trending_since")), r.get("momentum", 0), r.get("stars") or 0),
        reverse=True,
    )[:80]

    # Strip the internal source tag before persisting / returning.
    for r in repos:
        r.pop("_src", None)

    # Language frequency
    lang_counts: dict[str, int] = {}
    for r in repos:
        lang = r.get("language")
        if lang:
            lang_counts[lang] = lang_counts.get(lang, 0) + 1
    languages = [
        {"name": k, "count": v}
        for k, v in sorted(lang_counts.items(), key=lambda kv: -kv[1])
    ]

    # 官方每日/每周飙升榜（已按 rank 排序、截断到 TRENDING_LIST_SIZE）。
    # 本期抓取为空（网络抖动/被重置）时沿用上一份好榜：对用户来说「稍旧的真实
    # 榜单」远好于「凭空消失」，下一次成功刷新会自动替换。
    merged_trending: dict[str, list] = {}
    metadata = {}
    for period in TRENDING_PERIODS:
        fresh = (trending or {}).get(period) or []
        items = fresh or (prev_trending or {}).get(period) or []
        merged_trending[period] = items[:TRENDING_LIST_SIZE]
        previous = (prev_meta or {}).get(period) or {}
        metadata[period] = {
            "fetchedAt": fetched_at if fresh else previous.get("fetchedAt"),
            "stale": not fresh,
        }

    return {
        "schema": CACHE_SCHEMA_VERSION,
        "fetched_at": fetched_at,
        "trending_meta": metadata,
        "rate_limit_remaining": rate_remaining,
        "repos": repos,
        "languages": languages,
        "trending": merged_trending,
    }


def _merge_sources(
    search_seen: dict[str, dict], scrape_seen: dict[str, dict]
) -> dict[str, dict]:
    """Merge trending-scrape + search maps.

    Search wins on metadata (richer topics and creation dates) so
    concept-linking still works for those repos — but the official-list
    identity (``trending_since/rank/stars`` + ``trending_also``) only exists on
    the scrape side and must survive the override, otherwise the graph loses
    track of which repos are genuinely rising.
    """
    merged: dict[str, dict] = {}
    merged.update(scrape_seen)
    for repo, data in search_seen.items():
        prev = merged.get(repo)
        if prev is not None:
            for k in (
                "period",
                "period_stars",
                "trending_since",
                "trending_rank",
                "trending_stars",
                "trending_also",
            ):
                if k in prev:
                    data[k] = prev[k]
        merged[repo] = data
    return merged


async def _search_candidates():
    try:
        return await asyncio.wait_for(_fetch_via_search_api(), timeout=FETCH_BUDGET)
    except Exception:
        logger.exception("GitHub search unavailable")
        return {}, None


async def _official_lists():
    if settings.explore_github_fallback_scrape:
        try:
            return await _fetch_trending()
        except Exception:
            logger.exception("GitHub Trending unavailable")
    return {}, {}


async def _refresh() -> dict | None:
    """独立请求搜索和榜单。只对本次成功取得的数据采样，之后才补上旧榜。"""
    try:
        (search_seen, rate_remaining), (scrape_seen, trending) = await asyncio.gather(
            _search_candidates(), _official_lists()
        )
        merged = _merge_sources(search_seen, scrape_seen)
        if not merged:
            logger.warning("GitHub fetch returned no data; keeping old cache if any")
            return None

        fetched_at = _now_iso()
        now = datetime.fromisoformat(fetched_at).timestamp()
        repos = list(merged.values())
        history = None
        if settings.explore_star_history_enabled:
            history = trend_history.observe(_load_history(), repos, trending, now)
        else:
            trend_history.score(repos, {}, now)

        previous = _load_cache() or {}
        data = _assemble_cache(
            merged, rate_remaining, trending=trending, fetched_at=fetched_at,
            prev_trending=previous.get("trending"), prev_meta=previous.get("trending_meta"),
        )
        _save_cache_atomic(data)
        if history is not None:
            try:
                _save_history_atomic(history)
            except OSError:
                logger.exception("GitHub history could not be saved")
        logger.info(
            "GitHub explore refreshed: %d repos, daily=%d, weekly=%d",
            len(data["repos"]), len(trending.get("daily", [])), len(trending.get("weekly", [])),
        )
        return data
    except Exception:
        logger.exception("GitHub trending refresh failed")
        return None


def _expired(value) -> bool:
    if not isinstance(value, str):
        return True
    try:
        fetched = datetime.fromisoformat(value.replace("Z", "+00:00"))
        age = (datetime.now(timezone.utc) - fetched).total_seconds()
    except (ValueError, TypeError):
        return True
    return age > settings.explore_cache_ttl or age < -60


def _is_stale(cache: dict | None, force: bool) -> bool:
    return (force or not cache or cache.get("schema") != CACHE_SCHEMA_VERSION
            or _expired(cache.get("fetched_at")))


def trend_boards(cache: dict | None) -> dict:
    """按请求计算每张榜的时效，避免图谱缓存延长榜单寿命。旧缓存没有分榜时间。"""
    cache = cache or {}
    boards = {}
    for period in TRENDING_PERIODS:
        meta = (cache.get("trending_meta") or {}).get(period) or {}
        stamp = meta.get("fetchedAt")
        items = (cache.get("trending") or {}).get(period) or []
        boards[period] = {
            "items": items[:TRENDING_LIST_SIZE],
            "fetchedAt": stamp,
            "stale": _failed or not items or bool(meta.get("stale")) or _expired(stamp),
        }
    return boards


async def refresh_if_needed(force: bool = False) -> dict | None:
    """启动、定时任务、过期后的后台任务和手动同步共享同一把锁。"""
    global _last_attempt, _failed
    if not settings.explore_github_enabled:
        return None
    async with _refresh_lock:
        cache = _load_cache()
        if _last_attempt is not None and time.monotonic() - _last_attempt < RETRY_SECONDS:
            return cache
        partial = settings.explore_github_fallback_scrape and any(
            board["stale"] for board in trend_boards(cache).values()
        )
        if not partial and not _is_stale(cache, force):
            return cache
        fresh = await _refresh()
        _last_attempt = time.monotonic()
        _failed = fresh is None
        return fresh or cache


async def get_github_data(force: bool = False) -> dict | None:
    """普通请求直接读取原子替换的文件，网络请求由后台执行。"""
    if not settings.explore_github_enabled:
        return None
    return await refresh_if_needed(True) if force else _load_cache()


async def preheat() -> None:
    """Called from lifespan startup. Swallows all errors."""
    try:
        await refresh_if_needed()
    except Exception as e:  # noqa: BLE001 — startup must not crash
        logger.warning("GitHub explore preheat failed: %s", e)
