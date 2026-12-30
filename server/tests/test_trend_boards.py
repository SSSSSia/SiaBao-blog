"""隔离的 GitHub 总榜、刷新与星图联动测试。"""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import BackgroundTasks

from app.api import explore
from app.services import explore_service as graph
from app.services import github_trending_service as gh


@pytest.fixture(autouse=True)
def sandbox(tmp_path, monkeypatch):
    monkeypatch.setattr(gh, "CACHE_FILE", tmp_path / "github.json")
    monkeypatch.setattr(gh, "HISTORY_FILE", tmp_path / "history.json")
    monkeypatch.setattr(gh.settings, "explore_github_enabled", True)
    monkeypatch.setattr(gh.settings, "explore_github_fallback_scrape", True)
    monkeypatch.setattr(gh.settings, "explore_star_history_enabled", True)
    monkeypatch.setattr(gh, "_last_attempt", None, raising=False)
    monkeypatch.setattr(gh, "_failed", False, raising=False)
    monkeypatch.setattr(gh, "_refresh_lock", asyncio.Lock())


def rows(count=10):
    return [{"repo": f"org/project-{i}", "rank": i, "stars": i * 100, "periodStars": i}
            for i in range(1, count + 1)]


async def test_official_list_independent_of_graph_and_keeps_sixth(monkeypatch):
    daily = rows()
    gh._save_cache_atomic(gh._assemble_cache({}, 1, trending={"daily": daily}))

    async def trimmed(**kwargs):
        return {"nodes": [{"github": {"repo": r["repo"]}} for r in daily if r["rank"] != 6],
                "edges": [], "meta": {"builtAt": "unrelated"}}

    monkeypatch.setattr(graph, "build_explore_graph", trimmed)
    data = (await explore.get_graph(BackgroundTasks(), force=False)).data
    board = data["trends"]["daily"]
    assert [r["rank"] for r in board["items"]] == list(range(1, 11))
    assert board["items"][5]["repo"] == "org/project-6"
    assert board["fetchedAt"] == gh._load_cache()["fetched_at"]
    assert board["stale"] is False
    assert data["trends"]["weekly"]["items"] == []


async def test_successful_period_does_not_redate_other_period_or_replay_history(monkeypatch):
    ticks = [datetime.now(timezone.utc) - timedelta(hours=12)]
    monkeypatch.setattr(gh, "_now_iso", lambda: ticks[0].isoformat())

    async def search():
        return {}, 4

    async def scrape():
        item = rows(1)[0]
        return {item["repo"]: dict(item)}, {"daily": [] if gh.CACHE_FILE.exists() else rows(1),
                                           "weekly": rows(1)}

    monkeypatch.setattr(gh, "_fetch_via_search_api", search)
    monkeypatch.setattr(gh, "_fetch_trending", scrape)
    first = await gh._refresh()
    old = first["trending"]["daily"]
    ticks[0] += timedelta(hours=12)
    second = await gh._refresh()
    boards = gh.trend_boards(second)
    assert boards["daily"] == {"items": old, "fetchedAt": first["fetched_at"], "stale": True}
    assert boards["weekly"]["fetchedAt"] == second["fetched_at"]
    assert boards["weekly"]["stale"] is False
    assert len(boards["weekly"]["items"][0]["history"]) == 2
    assert len(old[0]["history"]) == 1
    assert len(gh._load_history()["org/project-1"]["weekly"]) == 2


async def test_normal_read_never_waits_for_network_and_failure_marks_previous_boards(monkeypatch):
    cache = gh._assemble_cache({}, 2, trending={"daily": rows(), "weekly": rows()})
    gh._save_cache_atomic(cache)
    calls = []

    async def failed():
        calls.append(1)
        await asyncio.sleep(0)
        return None

    monkeypatch.setattr(gh, "_refresh", failed)
    async with gh._refresh_lock:
        assert await asyncio.wait_for(gh.get_github_data(), timeout=0.3) == cache
    await asyncio.gather(gh.get_github_data(True), gh.get_github_data(True))
    assert len(calls) == 1
    boards = gh.trend_boards(await gh.get_github_data())
    assert all(b["stale"] and b["items"] == rows() for b in boards.values())
    assert gh._load_cache() == cache


def test_expired_board_and_legacy_cache_are_never_marked_fresh():
    cache = {"fetched_at": gh._now_iso(), "trending": {"daily": rows()}}
    board = gh.trend_boards(cache)["daily"]
    assert board["stale"] and board["fetchedAt"] is None and len(board["items"]) == 10
    cache = gh._assemble_cache({}, None, trending={"daily": rows()})
    cache["trending_meta"]["daily"]["fetchedAt"] = "2020-01-01T00:00:00Z"
    assert gh.trend_boards(cache)["daily"]["stale"]


def test_zero_and_unknown_period_stars_are_distinct():
    html = '<article><a href="/org/app">app</a><a href="/org/app/stargazers">12345</a>{}</article>'
    for label, expected in [("0 stars today", 0), ("", None)]:
        parsed = gh._parse_trending_page(html.format(label), "")[0]
        assert parsed["stars"] == 12345 and parsed["period_stars"] == expected
        assert parsed["momentum"] == 0


async def test_search_failure_does_not_lose_official_list(monkeypatch):
    async def broken():
        raise ValueError("bad upstream JSON")

    async def scrape():
        item = rows(1)[0]
        return {item["repo"]: dict(item)}, {"daily": [item], "weekly": []}

    monkeypatch.setattr(gh, "_fetch_via_search_api", broken)
    monkeypatch.setattr(gh, "_fetch_trending", scrape)
    assert (await gh._refresh())["trending"]["daily"][0]["rank"] == 1


async def test_new_snapshot_invalidates_graph_before_its_ttl(monkeypatch):
    monkeypatch.setattr(graph, "_graph_cache", None)
    monkeypatch.setattr(graph, "_graph_built_at", 0)
    monkeypatch.setattr(graph, "_graph_blog_hash", "")
    monkeypatch.setattr(graph, "_graph_github_fetch", None, raising=False)
    monkeypatch.setattr(graph, "_build_blog_signals", lambda: ({}, {}, [], "same-posts"))
    calls = []

    async def build(*args, github):
        calls.append(github["fetched_at"])
        return {"nodes": [], "edges": [], "meta": {}}

    monkeypatch.setattr(graph, "_construct", build)
    for timestamp in ("first", "first", "new"):
        await graph.build_explore_graph(github={"fetched_at": timestamp})
    assert calls == ["first", "new"]


async def test_slow_search_never_delays_the_start_of_the_official_fetch(monkeypatch):
    started = asyncio.Event()

    async def search():
        await asyncio.wait_for(started.wait(), 0.2)
        return {"other/repo": {"repo": "other/repo", "stars": 100}}, 10

    async def scrape():
        started.set()
        item = rows(1)[0]
        return {item["repo"]: dict(item)}, {"daily": [item]}

    monkeypatch.setattr(gh, "_fetch_via_search_api", search)
    monkeypatch.setattr(gh, "_fetch_trending", scrape)
    result = await gh._refresh()
    assert {r["repo"] for r in result["repos"]} == {"org/project-1", "other/repo"}


def test_missing_star_count_cannot_show_an_old_change_as_current():
    now = 1700000000
    history = {}
    for index in range(3):
        board = rows(1)
        board[0]["stars"] = None if index == 2 else index * 100
        history = gh.trend_history.observe(history, [], {"daily": board}, now + index * 43200)
    assert len(history["org/project-1"]["daily"]) == 2
    assert board[0]["history"] == []


async def test_even_official_repos_must_respect_small_graph_limit(monkeypatch):
    monkeypatch.setattr(gh.settings, "explore_max_nodes", 2)
    monkeypatch.setattr(gh.settings, "explore_npm_enabled", False)
    monkeypatch.setattr(graph, "_load_index", lambda: {})
    repos = [dict(item, trending_since="daily", trending_rank=item["rank"]) for item in rows(4)]
    data = await graph._construct({}, {}, "cap", github={"repos": repos})
    assert len(data["nodes"]) == 2
    assert all(n["github"]["trending"] for n in data["nodes"])
