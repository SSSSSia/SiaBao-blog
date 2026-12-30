"""GitHub 快照采样和图谱动量。日榜、周榜记录的是实际观察到的排名，互不补点。"""
from datetime import datetime, timezone
from math import log1p

DAY = 86400
HALF_INTERVAL = DAY // 4  # 正常每 12 小时采样，前后半个周期内取最近点
MAX_POINTS = 61  # 30 天及两个端点
MAX_REPOS = 1500


def _count(value):
    return type(value) is int and 0 <= value < 2**53


def _timestamp(value):
    if type(value) in (int, float):
        return value
    if isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp()
        except (ValueError, OverflowError, OSError):
            pass
    return None


def _append(points, point):
    # 保留近时间采样中的最新值，同时固定首次观测时间，避免每小时重试永远只留一个点。
    if points and point["ts"] - points[-1]["ts"] < HALF_INTERVAL:
        start = points[-1].get("_start", points[-1]["ts"])
        if point["ts"] - start < DAY // 2:
            point["_start"] = start
            points[-1] = point
            return
    points.append(point)
    del points[:-MAX_POINTS]


def _clean(history, now):
    """迁移旧的 {repo: [{ts: ISO, stars}]}，逐点过滤破损、过期和未来的记录。"""
    if not isinstance(history, dict):
        return {}
    clean = {}
    for name, series in history.items():
        if not isinstance(name, str) or not name:
            continue
        if isinstance(series, list):
            series = {"stars": series}
        if not isinstance(series, dict):
            continue
        for key in ("stars", "daily", "weekly"):
            entries = series.get(key)
            if not isinstance(entries, list):
                continue
            valid = []
            for entry in entries:
                if not isinstance(entry, dict) or not _count(entry.get("stars")):
                    continue
                ts = _timestamp(entry.get("ts"))
                if ts is None or not now - 30 * DAY <= ts <= now:
                    continue
                point = {"ts": int(ts), "stars": entry["stars"]}
                start = entry.get("_start")
                if _count(start) and 0 <= point["ts"] - start < DAY // 2:
                    point["_start"] = start
                if key != "stars":
                    rank = entry.get("rank")
                    if not _count(rank) or not rank:
                        continue
                    point["rank"] = rank
                valid.append(point)
            if valid:
                points = clean.setdefault(name, {})[key] = []
                for point in sorted(valid, key=lambda p: p["ts"]):
                    _append(points, point)
    return clean


def _rate(row, points, now, official):
    """将可比较的快照差折算为日均，真实零增长优先于其他来源。"""
    stars = row.get("stars")
    rates = {}
    if points and _count(stars):
        for period, days in (("daily", 1), ("weekly", 7)):
            target = now - days * DAY
            base = min(points, key=lambda p: abs(p["ts"] - target))
            if abs(base["ts"] - target) <= HALF_INTERVAL:
                elapsed = now - base["ts"]
                rates[period] = max(stars - base["stars"], 0) * DAY / elapsed

    if not rates:
        # 冷启动仅接受明确了周期的新增星数，不混入累计星数或库龄均值。
        also = row.get("trending_also") or {}
        for period, gain in [
            *official.items(),
            (row.get("trending_since"), row.get("trending_stars")),
            (also.get("since"), also.get("periodStars")),
            (row.get("period"), row.get("period_stars")),
        ]:
            if period in ("daily", "weekly") and _count(gain):
                rates.setdefault(period, gain if period == "daily" else gain / 7)

    if len(rates) == 2:
        return 0.7 * rates["daily"] + 0.3 * rates["weekly"]
    return next(iter(rates.values()), 0)


def _score(repos, history, now, official):
    # 同一尺度压缩极端值；不改变官方榜单的次序。
    values = []
    for row in repos:
        name = row.get("repo")
        points = history.get(name, {}).get("stars", [])
        values.append(log1p(_rate(row, points, now, official.get(name, {}))))
    peak = max(values, default=0) or 1
    for row, value in zip(repos, values):
        row["momentum"] = round(value / peak, 4)


def score(repos: list, history: dict, now: float) -> None:
    """只更新候选的 momentum，不向历史追加样本。"""
    now = int(now)
    _score(repos, _clean(history, now), now, {})


def observe(history: dict, repos: list[dict], trending: dict, now: float) -> dict:
    """仅传本次成功抓取的榜单。更新候选动量和榜单曲线，返回待保存的历史。"""
    now = int(now)
    clean = _clean(history, now)
    official = {}
    for period in ("daily", "weekly"):
        for row in trending.get(period) or []:
            name, rank, stars = row["repo"], row.get("rank"), row.get("stars")
            official.setdefault(name, {})[period] = row.get("periodStars")
            if not (_count(rank) and rank and _count(stars)):
                # 没有本次观测时保留磁盘历史，但不能把旧曲线的终点解释成本次变化。
                row["history"] = []
                continue
            points = clean.setdefault(name, {}).setdefault(period, [])
            _append(points, {"ts": now, "stars": stars, "rank": rank})
            row["history"] = [
                {"ts": p["ts"], "stars": p["stars"], "rank": p["rank"]}
                for p in points
            ]

    _score(repos, clean, now, official)
    for row in repos:
        name, stars = row.get("repo"), row.get("stars")
        if name and _count(stars):
            points = clean.setdefault(name, {}).setdefault("stars", [])
            _append(points, {"ts": now, "stars": stars})

    if len(clean) > MAX_REPOS:
        def latest(name):
            return max(points[-1]["ts"] for points in clean[name].values())

        keep = sorted(clean, key=latest, reverse=True)[:MAX_REPOS]
        return {name: clean[name] for name in keep}
    return clean
