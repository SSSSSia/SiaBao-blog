"""用离线快照核对趋势时间窗、冷启动和可展示的榜单历史。"""
import json
from datetime import datetime, timezone

import pytest

from app.services.trend_history import MAX_REPOS, observe, score

HOUR = 3600
DAY = 24 * HOUR
NOW = 1_800_000_000


def repo(name, stars, **extra):
    return {"repo": name, "stars": stars, **extra}


def point(age, stars, **extra):
    return {"ts": NOW - age, "stars": stars, **extra}


def test_score_measures_growth_to_current_fetch_with_matching_intervals():
    # 23 小时涨 23 星、7 天涨 168 星，都相当于每天 24 星。
    history = {
        "org/day": [point(23 * HOUR, 100)],
        "org/week": [point(7 * DAY, 100)],
        "org/both": [point(7 * DAY, 100), point(DAY, 262)],
        "org/flat": [point(29 * DAY, 1), point(DAY, 100)],
        "org/lost": [point(DAY, 105)],
    }
    rows = [
        repo("org/day", 123), repo("org/week", 268), repo("org/both", 268),
        repo("org/flat", 100, trending_since="daily", trending_stars=900),
        repo("org/lost", 100),
    ]
    before = json.dumps(history)
    score(rows, history, NOW)
    day, week, both, flat, lost = (r["momentum"] for r in rows)
    assert day == pytest.approx(week)
    assert 0 < both < week <= 1
    assert flat == lost == 0
    assert json.dumps(history) == before


def test_no_total_stars_or_out_of_window_proxy_in_cold_start():
    rows = [
        repo("a/day", 100, trending_since="daily", trending_stars=10),
        repo("a/week", 3000, period="weekly", period_stars=70),
        repo("a/zero", 10000, trending_since="daily", trending_stars=0),
        repo("a/missing", 50000, momentum=50000, period_stars=100),
        repo("a/old", 90000),
        repo("a/both", 3000, trending_since="daily", trending_stars=None,
             trending_also={"since": "weekly", "periodStars": 70}),
    ]
    score(rows, {"a/old": [point(12 * HOUR, 10), point(5 * DAY, 5)]}, NOW)
    day, week, zero, missing, old, both = (r["momentum"] for r in rows)
    assert day == week == both > 0
    assert zero == missing == old == 0


@pytest.mark.parametrize("days", [1, 7])
@pytest.mark.parametrize("direction", [-1, 1])
def test_six_hour_tolerance_is_inclusive_and_does_not_accept_a_missing_window(days, direction):
    edge = days * DAY + direction * 6 * HOUR
    rows = [repo("a/edge", 200), repo("a/outside", 200), repo("a/exact", 200)]
    score(rows, {
        "a/edge": [point(edge, 200 - edge // HOUR)],
        "a/outside": [point(edge + direction, 1)],
        "a/exact": [point(days * DAY, 200 - days * 24)],
    }, NOW)
    assert [row["momentum"] for row in rows] == [1, 0, 1]


def test_nearest_baseline_wins_and_stale_rank_does_not_leak_into_new_sample():
    old = {
        "a/x": {
            "stars": [point(DAY, 9), point(DAY + 6 * HOUR, 0)],
            "daily": [point(DAY, 200, rank=0), point(30 * DAY + 1, 20, rank=3)],
            "weekly": [point(11 * HOUR, 9, rank=1)],
        },
    }
    rows = [repo("a/x", 10), repo("a/y", None, period="daily", period_stars=1)]
    day = repo("a/x", 10, rank=7, periodStars=55)
    updated = observe(old, rows, {"daily": [day], "weekly": []}, NOW)
    assert rows[0]["momentum"] == rows[1]["momentum"] == 1
    assert day["history"] == [point(0, 10, rank=7)]
    assert updated["a/x"]["weekly"] == [point(11 * HOUR, 9, rank=1)]


def test_invalid_history_root_and_empty_candidates_are_safe():
    assert observe(["invalid"], [], {}, NOW) == {}
    rows = [repo("org/x", 12345, momentum=1)]
    score(rows, None, NOW)
    assert rows[0]["momentum"] == 0


def test_hourly_retries_do_not_slide_the_sampling_window_forever():
    history = {}
    for hour in range(49):
        day = repo("org/x", 200 + hour, rank=2, periodStars=None)
        rows = [repo("org/x", 200 + hour)]
        history = observe(history, rows, {"daily": [day]}, NOW + hour * HOUR)
    assert rows[0]["momentum"] > 0
    assert 4 <= len(day["history"]) <= 5
    assert day["history"][-1] == point(-48 * HOUR, 248, rank=2)
    assert all(set(p) == {"ts", "stars", "rank"} for p in day["history"])


def test_rank_curves_are_observations_of_that_period_only():
    old_day = repo("org/x", 100, rank=8, periodStars=10)
    old_week = repo("org/x", 98, rank=2, periodStars=50)
    rows = [repo("org/x", 101), repo("org/y", 200)]
    history = observe({}, rows, {"daily": [old_day], "weekly": [old_week]}, NOW - DAY)
    assert rows[0]["momentum"] > 0 == rows[1]["momentum"]
    assert old_day["history"] == [point(DAY, 100, rank=8)]
    history = observe(history, [repo("org/x", 120)], {}, NOW - 12 * HOUR)
    day = repo("org/x", 140, rank=4, periodStars=0)
    rows = [repo("org/x", 141)]
    history = observe(history, rows, {"daily": [day]}, NOW)
    assert rows[0]["momentum"] > 0
    assert day["history"] == [point(DAY, 100, rank=8), point(0, 140, rank=4)]
    week = repo("org/x", 150, rank=1, periodStars=60)
    observe(json.loads(json.dumps(history)), [], {"weekly": [week]}, NOW + DAY)
    assert week["history"] == [point(DAY, 98, rank=2), point(-DAY, 150, rank=1)]


def test_legacy_points_migrate_without_inventing_rank_or_unobserved_stars():
    t = datetime.fromtimestamp(NOW - DAY, timezone.utc).isoformat()
    history = {
        "org/x": [None, {"ts": t, "stars": 0}, {"ts": "bad", "stars": 2},
                  point(-HOUR, 7), point(2 * DAY, -10), point(2 * DAY, True)],
        "org/old": [point(31 * DAY, 100)],
        "org/bad": {"stars": [point(float("nan"), 10)], "daily": "wrong"},
    }
    rows = [repo("org/x", 10), repo("org/y", None)]
    day = repo("org/x", 10, rank=3, periodStars=None)
    missing = repo("org/y", None, rank=4, periodStars=None)
    result = observe(history, rows, {"daily": [day, missing]}, NOW)
    assert set(result) == {"org/x"}
    assert result["org/x"]["stars"] == [point(DAY, 0), point(0, 10)]
    assert day["history"] == [point(0, 10, rank=3)]
    assert missing["history"] == []
    assert rows[0]["momentum"] > rows[1]["momentum"] == 0
    json.dumps(result, allow_nan=False)


def test_history_is_bounded_and_repeated_refresh_replaces_nearby_observation():
    result = {}
    for i in range(70):
        result = observe(result, [repo("a/x", i)], {}, NOW - (69 - i) * 12 * HOUR)
    day = repo("a/x", 70, rank=7, periodStars=1)
    result = observe(result, [repo("a/x", 70)], {"daily": [day]}, NOW)
    assert len(result["a/x"]["stars"]) == 61
    day = repo("a/x", 71, rank=1, periodStars=2)
    result = observe(result, [repo("a/x", 71)], {"daily": [day]}, NOW + 60)
    assert day["history"] == [point(-60, 71, rank=1)]
    latest = result["a/x"]["stars"][-1]
    assert latest["ts"] == NOW + 60 and latest["stars"] == 71
    assert len(result["a/x"]["stars"]) == 60
    cold = {f"a/{i}": [point(i + 1, 1)] for i in range(MAX_REPOS)}
    result = observe(cold, [repo("a/new", 0)], {}, NOW)
    assert len(result) == MAX_REPOS
    assert "a/new" in result and f"a/{MAX_REPOS - 1}" not in result
