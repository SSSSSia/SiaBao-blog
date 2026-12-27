# -*- coding: utf-8 -*-
"""Tests for explore_service — graph construction, blog momentum, cache, pruning.

All external IO (blog files, GitHub) is monkeypatched; these tests are fully
offline and deterministic.
"""
from unittest.mock import Mock

import pytest

from app.services import explore_service


# ---------------------------------------------------------------------------
# Fixtures / helpers
# ---------------------------------------------------------------------------
def _agg(count: int, views: int, latest: str, tags=None) -> dict:
    """A blog-signal aggregate entry shaped like _build_blog_signals output."""
    return {
        "articleCount": count,
        "views": views,
        "latestDate": latest,
        "tags": set(tags or []),
        "articles": [],
    }


def _signals(tag_agg: dict, cat_agg: dict, h: str = "h1"):
    """Build a sync replacement for explore_service._build_blog_signals."""
    def fn():
        return tag_agg, cat_agg, [], h
    return fn


async def _gh_empty():
    return {"repos": []}


@pytest.fixture(autouse=True)
def _reset_graph_cache():
    """Each test starts with a cold in-memory graph cache."""
    explore_service._graph_cache = None
    explore_service._graph_built_at = 0.0
    explore_service._graph_blog_hash = ""
    explore_service._cooccur_cache = None
    explore_service._cooccur_blog_hash = ""
    yield


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------
def test_cooccur_cache_hit_on_same_hash(monkeypatch):
    """Same blog_hash → tag co-occurrence is computed once and reused."""
    load = Mock(return_value={"a1": {"status": "published", "tags": ["x", "y"]}})
    monkeypatch.setattr(explore_service, "_load_index", load)

    assert explore_service._build_tag_cooccurrence("h1") == {("x", "y"): 1}
    assert explore_service._build_tag_cooccurrence("h1") == {("x", "y"): 1}
    load.assert_called_once_with()


def test_cooccur_cache_invalidates_on_hash_change(monkeypatch):
    """Different blog_hash → co-occurrence is recomputed."""
    load = Mock(side_effect=[
        {"a1": {"status": "published", "tags": ["x", "y"]}},
        {"a1": {"status": "published", "tags": ["x", "z"]}},
    ])
    monkeypatch.setattr(explore_service, "_load_index", load)

    assert explore_service._build_tag_cooccurrence("h1") == {("x", "y"): 1}
    assert explore_service._build_tag_cooccurrence("h2") == {("x", "z"): 1}
    assert load.call_count == 2


def test_cooccur_counts_tag_pairs(monkeypatch):
    """Published articles contribute their tag pairs; non-published are skipped."""
    monkeypatch.setattr(
        explore_service,
        "_load_index",
        lambda: {
            "a1": {"status": "published", "tags": ["x", "y", "z"]},
            "a2": {"status": "published", "tags": ["x", "y"]},
            "a3": {"status": "draft", "tags": ["x", "y"]},  # skipped
        },
    )
    cooccur = explore_service._build_tag_cooccurrence("hx")
    # sorted pairs: a1 → (x,y)(x,z)(y,z), a2 → (x,y)
    assert cooccur[("x", "y")] == 2
    assert cooccur[("x", "z")] == 1
    assert cooccur[("y", "z")] == 1



def test_blog_hash_changes_with_published_at():
    a = [{"id": "1", "published_at": "2026-01-01"}]
    b = [{"id": "1", "published_at": "2026-02-01"}]
    assert explore_service._blog_hash(a) != explore_service._blog_hash(b)
    # stable for identical input / order-independent
    assert explore_service._blog_hash(a) == explore_service._blog_hash(list(a))


def test_days_since_floors_missing_and_future():
    assert explore_service._days_since(None) == 1.0
    assert explore_service._days_since("") == 1.0
    assert explore_service._days_since("not-a-date") == 1.0
    # future date is floored to 1 day
    assert explore_service._days_since("2999-01-01") == 1.0
    # a past date yields >= 1
    assert explore_service._days_since("2020-01-01") >= 1.0


def test_mom_score_increases_with_recency():
    old = explore_service._mom_score(100, "2020-01-01")
    recent = explore_service._mom_score(100, "2999-01-01")  # floored to 1 day
    assert recent > old


# ---------------------------------------------------------------------------
# _construct — structure & invariants
# ---------------------------------------------------------------------------
async def test_construct_structure(monkeypatch):
    tag_agg = {"React": _agg(3, 120, "2026-06-01", ["React"])}
    cat_agg = {"frontend": _agg(3, 120, "2026-06-01")}
    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals(tag_agg, cat_agg))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh_empty)

    graph = await explore_service._construct(tag_agg, cat_agg, "h1")

    assert set(graph) >= {"nodes", "edges", "meta"}
    for n in graph["nodes"]:
        assert 0.0 <= n["weight"] <= 1.0
        assert 0.0 <= n["momentum"] <= 1.0
        assert "id" in n and "sources" in n
    for e in graph["edges"]:
        assert e["strength"] >= explore_service.MIN_EDGE_STRENGTH
    assert graph["meta"]["nodeCount"] == len(graph["nodes"])
    assert graph["meta"]["edgeCount"] == len(graph["edges"])


async def test_blog_momentum_nonzero(monkeypatch):
    """High-view + recent tag → its tag node gets nonzero momentum (gap #3)."""
    tag_agg = {"HotTag": _agg(5, 5000, "2026-06-10")}
    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals(tag_agg, {}))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh_empty)

    graph = await explore_service._construct(tag_agg, {}, "h1")
    tag_nodes = [n for n in graph["nodes"] if n["id"].startswith("tag:")]
    assert tag_nodes, "expected a standalone tag node"
    assert any(n["momentum"] > 0 for n in tag_nodes)


async def test_curated_momentum_stays_zero(monkeypatch):
    """Curated concept nodes are structural — momentum must remain 0."""
    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals({}, {}))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh_empty)

    graph = await explore_service._construct({}, {}, "h1")
    curated_nodes = [n for n in graph["nodes"] if "curated" in n.get("sources", [])]
    assert curated_nodes, "curated file should provide concept nodes"
    assert all(n["momentum"] == 0.0 for n in curated_nodes)


# ---------------------------------------------------------------------------
# build_explore_graph — caching & invalidation
# ---------------------------------------------------------------------------
async def test_graph_rebuild_on_hash_change(monkeypatch):
    """Changing the blog content hash must invalidate the in-memory cache."""
    calls = {"n": 0}

    async def fake_construct(*_a, **_k):
        calls["n"] += 1
        return {"nodes": [], "edges": [], "meta": {}}

    monkeypatch.setattr(explore_service, "_construct", fake_construct)
    seq = iter(["h1", "h2"])
    monkeypatch.setattr(explore_service, "_build_blog_signals", lambda: ({}, {}, [], next(seq)))

    await explore_service.build_explore_graph()
    await explore_service.build_explore_graph()
    assert calls["n"] == 2  # different hash → rebuild


async def test_graph_cache_hit(monkeypatch):
    """Same hash within TTL → single build."""
    calls = {"n": 0}

    async def fake_construct(*_a, **_k):
        calls["n"] += 1
        return {"nodes": [], "edges": [], "meta": {}}

    monkeypatch.setattr(explore_service, "_construct", fake_construct)
    monkeypatch.setattr(explore_service, "_build_blog_signals", lambda: ({}, {}, [], "same"))

    await explore_service.build_explore_graph()
    await explore_service.build_explore_graph()
    assert calls["n"] == 1


# ---------------------------------------------------------------------------
# Pruning
# ---------------------------------------------------------------------------
async def test_node_prune_respects_cap(monkeypatch):
    monkeypatch.setattr(explore_service.settings, "explore_max_nodes", 5)
    tag_agg = {f"t{i}": _agg(1, i + 1, "2026-06-01") for i in range(30)}
    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals(tag_agg, {}))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh_empty)

    graph = await explore_service._construct(tag_agg, {}, "h")
    assert len(graph["nodes"]) <= 5
    keep = {n["id"] for n in graph["nodes"]}
    for e in graph["edges"]:
        assert e["source"] in keep and e["target"] in keep


# ---------------------------------------------------------------------------
# GitHub trending — 官方飙升榜身份进图谱
# ---------------------------------------------------------------------------
async def test_trending_repo_bypasses_cap_and_carries_badge(monkeypatch):
    """官方飙升榜仓库：豁免每话题上限、携带 trending 徽标、rank 动量 ≥0.4。"""

    async def _gh():
        return {
            "repos": [
                # 6 个同语言普通仓库：第 6 个应被 5 个/话题上限挤掉
                *[
                    {"repo": f"plain/p{i}", "stars": 100, "language": "Nim", "topics": [], "momentum": 0.1}
                    for i in range(6)
                ],
                # 榜首仓库排在最后且动量更低，仍应入选并发光
                {
                    "repo": "rising/star",
                    "stars": 50,
                    "language": "Nim",
                    "topics": [],
                    "momentum": 0.05,
                    "trending_since": "daily",
                    "trending_rank": 1,
                    "trending_stars": 812,
                },
            ]
        }

    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals({}, {}))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh)

    graph = await explore_service._construct({}, {}, "h")
    by_id = {n["id"]: n for n in graph["nodes"]}
    assert "gh:plain/p4" in by_id and "gh:plain/p5" not in by_id  # 普通仓库仍受上限约束
    tr = by_id["gh:rising/star"]  # trending 豁免上限
    assert tr["github"]["trending"] == [
        {"since": "daily", "rank": 1, "periodStars": 812}
    ]
    assert tr["momentum"] >= 0.4  # rank 动量托底（前端辉光阈值）


async def test_trending_dual_list_node_carries_both_badges(monkeypatch):
    """同时上日榜与周榜的仓库：节点携带两份榜单身份（日榜在前）。"""

    async def _gh():
        return {
            "repos": [
                {
                    "repo": "dual/list",
                    "stars": 9000,
                    "language": "Nim",
                    "topics": [],
                    "momentum": 0.05,
                    "trending_since": "daily",
                    "trending_rank": 13,
                    "trending_stars": 300,
                    "trending_also": {
                        "since": "weekly",
                        "rank": 2,
                        "periodStars": 9146,
                    },
                }
            ]
        }

    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals({}, {}))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh)

    graph = await explore_service._construct({}, {}, "h")
    tr = next(n for n in graph["nodes"] if n["id"] == "gh:dual/list")
    assert tr["github"]["trending"] == [
        {"since": "daily", "rank": 13, "periodStars": 300},
        {"since": "weekly", "rank": 2, "periodStars": 9146},
    ]


async def test_node_prune_keeps_trending_nodes(monkeypatch):
    """节点硬上限裁剪时官方飙升榜节点优先保留。"""
    monkeypatch.setattr(explore_service.settings, "explore_max_nodes", 3)

    async def _gh():
        return {
            "repos": [
                {
                    "repo": "rising/star",
                    "stars": 10,
                    "language": "Nim",
                    "topics": [],
                    "momentum": 0.01,
                    "trending_since": "weekly",
                    "trending_rank": 8,
                    "trending_stars": 45,
                }
            ]
        }

    tag_agg = {f"t{i}": _agg(1, 1000 - i, "2026-06-01") for i in range(6)}
    monkeypatch.setattr(explore_service, "_build_blog_signals", _signals(tag_agg, {}))
    monkeypatch.setattr(explore_service, "_load_index", lambda: {})
    monkeypatch.setattr(explore_service.github_trending_service, "get_github_data", _gh)

    graph = await explore_service._construct(tag_agg, {}, "h")
    assert len(graph["nodes"]) <= 3
    trending = [n for n in graph["nodes"] if (n.get("github") or {}).get("trending")]
    assert len(trending) == 1  # 即使 weight 低也被保留
