"""监测只用合成站点和临时回执。验证权限、真实正文、缓存与异常恢复。"""
import asyncio
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from app.api import health
from app.api.deps import get_admin_user
from app.services import operations, public_checks
from fastapi import FastAPI

HOST = "https://www.example.test"
API = "/api/operations/status"


def states(checks):
    return {row["key"]: row["state"] for row in checks}


async def public(monkeypatch, days=50, failures=None, known="known"):
    failures = failures or {}
    calls = []

    async def certificate(host):
        assert host == "www.example.test"
        if days is None:
            raise OSError("sensitive details")
        return datetime.now(UTC) + timedelta(days=days)

    def response(request):
        assert request.url.host == "www.example.test"
        assert request.method == "GET" and "authorization" not in request.headers
        path = request.url.path
        calls.append(path)
        if path in failures:
            failure = failures[path]
            if isinstance(failure, Exception):
                raise failure
            return failure
        if path == "/":
            return httpx.Response(200, html='<script type="module" src="/assets/index-AB12.js"></script>')
        if path == "/assets/index-AB12.js":
            return httpx.Response(200, content=b"console.log('ok')", headers={"Content-Type": "application/javascript"})
        if path == "/api/articles":
            return httpx.Response(200, json={"code": "200", "data": {
                "articles": [{"id": "latest", "status": "published", "public_path": "//other.host/"}], "total": 4}})
        if path == "/articles/known":
            return httpx.Response(200, html='<div data-article-id="known"><main id="public-reader">'
                                  '<article><h1>文</h1><p class="published">作者</p><p>有内容</p></article></main></div>')
        raise AssertionError(path)

    monkeypatch.setattr(public_checks, "certificate_expiry", certificate)
    checks = await public_checks.inspect_site(HOST, known, transport=httpx.MockTransport(response))
    return checks, calls


async def test_verified_https_entry_and_known_body_even_when_latest_changes(monkeypatch):
    checks, calls = await public(monkeypatch)
    assert states(checks) == {k: "ok" for k in ("https", "script", "articles", "article", "certificate")}
    assert set(calls) == {"/", "/assets/index-AB12.js", "/api/articles", "/articles/known"}


@pytest.mark.parametrize("html", [
    '<script src="https://elsewhere.test/main.js"></script>',
    '<script src="//elsewhere.test/index.js"></script>', '<div id="root"></div>',
])
async def test_no_external_script_or_redirect_following(monkeypatch, html):
    checks, calls = await public(monkeypatch, failures={
        "/": httpx.Response(200, html=html),
        "/api/articles": httpx.Response(302, headers={"Location": "https://elsewhere.test"}),
    })
    assert states(checks)["script"] == states(checks)["articles"] == "error"
    assert set(calls) == {"/", "/api/articles", "/articles/known"}


@pytest.mark.parametrize("html", [
    '<div id="root"></div>', '<div data-article-id="other"><article>不匹配</article></div>',
    ('<div data-article-id="known"><main id="public-reader"><article><h1>空</h1>'
     '<p class="published">日期</p></article></main></div>'),
])
async def test_detect_200_html_fallback_empty_body_and_certificate_expiration(monkeypatch, html):
    checks, _ = await public(monkeypatch, 15, {
        "/assets/index-AB12.js": httpx.Response(200, html='<div id="root"/>'),
        "/articles/known": httpx.Response(200, html=html),
    })
    assert states(checks)["article"] == states(checks)["script"] == "error"
    assert states(checks)["certificate"] == "warning"


async def test_failure_isolated_and_errors_sanitized(monkeypatch):
    checks, calls = await public(monkeypatch, None, {
        "/": httpx.ReadTimeout("private url"),
        "/api/articles": httpx.Response(200, json={"data": {"total": 0, "articles": []}}),
    }, known=None)
    assert states(checks)["https"] == states(checks)["certificate"] == "error"
    assert states(checks)["article"] == "unknown"
    assert "sensitive details" not in str(checks) and "private url" not in str(checks)
    assert set(calls) == {"/", "/api/articles"}


def test_disk_thresholds_backup_pending_failure_expired_and_recovery(monkeypatch, tmp_path):
    path = tmp_path / "backup.json"
    monkeypatch.setenv("BLOG_BACKUP_STATUS", str(path))
    assert operations.backup_status()["state"] == "unknown"
    now = datetime.now(UTC)
    recent = (now - timedelta(minutes=4)).isoformat()
    old = (now - timedelta(days=3)).isoformat()
    for state, checked, expected in [("pending", recent, "warning"), ("failed", recent, "error"),
                                     ("verified", old, "warning"), ("verified", recent, "ok")]:
        path.write_text(json.dumps({
            "state": state, "mode": "backup", "checked_at": checked, "last_verified_at": checked,
            "last_backup_at": checked, "reason": "不应泄露的路径",
        }), encoding="utf-8")
        row = operations.backup_status()
        assert row["state"] == expected
        assert "路径" not in str(row)
    path.write_text(json.dumps({
        "state": "pending", "checked_at": recent, "mode": "verify", "pending": {"counters": 1},
    }), encoding="utf-8")
    assert "浏览与点赞" in operations.backup_status()["detail"]
    path.write_text("bad", encoding="utf-8")
    assert operations.backup_status()["state"] == "error"
    for free, expected in [(3, "error"), (12, "warning"), (58, "ok")]:
        monkeypatch.setattr(operations.shutil, "disk_usage",
                            lambda _, n=free: SimpleNamespace(total=100 * 2**30, free=n * 2**30))
        assert operations.disk_status()["state"] == expected


def test_backup_report_keeps_stage_blocker_visible_after_read_only_verify(monkeypatch, tmp_path):
    path = tmp_path / "backup.json"
    monkeypatch.setenv("BLOG_BACKUP_STATUS", str(path))
    path.write_text(json.dumps({
        "state": "pending", "mode": "verify", "checked_at": datetime.now(UTC).isoformat(),
        "staged": {"posts": 4, "outside": 1, "private-name": 2}, "staged_deletions": 2,
        "modified_after_stage": 1, "pending": {"posts": 4},
    }), encoding="utf-8")
    result = operations.backup_status()
    assert result["state"] == "error"
    assert "文章与版本 4" in result["detail"] and "范围外 1" in result["detail"]
    assert "删除 2" in result["detail"] and "暂存后又修改 1" in result["detail"]
    assert "private" not in str(result)


async def test_only_admin_refreshes_deduplicated_checks_and_recovery(monkeypatch):
    app = FastAPI()
    app.include_router(health.router)
    monitor = operations.Monitor()
    monkeypatch.setattr(operations, "monitor", monitor)
    calls = []

    async def read():
        calls.append(1)
        await asyncio.sleep(0)
        return [{"key": "https", "state": "error" if len(calls) == 1 else "ok", "detail": "检查结果"}]

    monkeypatch.setattr(operations, "run_checks", read)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=HOST) as client:
        assert (await client.get(API)).status_code == 401
        assert not calls
        app.dependency_overrides[get_admin_user] = lambda: {"sub": "admin"}
        responses = await asyncio.gather(*(client.get(API) for _ in range(3)))
        assert len(calls) == 1
        assert all(r.json()["data"]["checks"][0]["state"] == "error" for r in responses)
        assert "no-store" in responses[0].headers["cache-control"]
        recovered = (await client.get(API + "?refresh=1")).json()["data"]
        assert recovered["checks"][0]["state"] == "ok" and recovered["recovered"] == ["https"]
        assert len(calls) == 2
        assert (await client.get("/health")).json()["data"] == {"status": "ok"}

async def test_corrupt_local_index_does_not_hide_disk_backup_or_homepage(monkeypatch):
    def broken():
        raise operations.repo.ArticleIndexError("broken")

    async def public_only(origin, known):
        assert known is None
        return [public_checks.check(key, "ok", "ok") for key in ("articles", "https")]

    monkeypatch.setattr(operations.repo, "public_index", broken)
    monkeypatch.setattr(operations, "inspect_site", public_only)
    monkeypatch.delenv("BLOG_BACKUP_STATUS", raising=False)
    result = states(await operations.run_checks())
    assert result["articles"] == "error" and result["https"] == "ok"
    assert result["backup"] == "unknown" and "disk" in result

@pytest.mark.parametrize(("large_free", "small_total", "small_free", "expected"), [
    (14.5, 5, 1.1, "warning"),
    (4.9, 1, 0.4, "error"),
    (30, 2, 0.24, "error"),
])
def test_disk_uses_highest_severity_across_volumes(
    monkeypatch, tmp_path, large_free, small_total, small_free, expected,
):
    monkeypatch.delenv("BLOG_METRICS_DIR", raising=False)
    monkeypatch.setattr(operations.repo, "DATA_DIR", tmp_path / "data")
    (tmp_path / "public").mkdir()

    def usage(path):
        total, free = (100, large_free) if path.name == "data" else (small_total, small_free)
        return SimpleNamespace(total=total * 2**30, free=free * 2**30)

    monkeypatch.setattr(operations.shutil, "disk_usage", usage)
    assert operations.disk_status()["state"] == expected
