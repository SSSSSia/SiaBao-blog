"""只在临时目录验证真实路由、匿名聚合、私有数据隔离与保留期限。"""
import json
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api import articles
from app.api.deps import get_admin_user, get_current_user_optional
from app.services import activity, file_repository as repo, image_cleanup


PATH = "/api/articles/activity"
TODAY = date(2026, 12, 28)


@pytest.fixture
async def site(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"),
                      ("INDEX_FILE", "index.json"), ("LIKES_FILE", "likes.json"),
                      ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(activity, "today", lambda: TODAY)
    app = FastAPI()
    app.include_router(articles.router, prefix="/api")
    first, second, draft = [await repo.create_article({
        "title": title, "slug": slug, "status": status, "content": "正文", "tags": ["自定主题"],
    }) for title, slug, status in [
        ("Rust 入门", "rust", "published"), ("第二篇", "next", "published"), ("草稿", "private", "draft")
    ]]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield app, client, first["id"], second["id"], draft["id"]


async def report(app, client, days=7):
    app.dependency_overrides[get_admin_user] = lambda: {"sub": "admin"}
    response = await client.get(PATH, params={"days": days})
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    return response.json()["data"]


async def test_aggregate_only_published_routes_and_protect_report(site):
    app, client, first, second, draft = site
    assert (await client.get(PATH)).status_code == 401
    empty = await report(app, client)
    assert empty["covered"] == 0 and empty["daily"] == [None] * 7
    assert (await client.get(PATH + "?days=8")).status_code == 422
    assert (await client.post(PATH, json={"kind": "page", "ip": "test"})).status_code == 422
    assert (await client.post(PATH, json={"kind": "other"})).status_code == 422
    assert (await client.post(PATH, json={"kind": "page"})).is_success
    assert (await client.post(f"/api/articles/{first}/views")).json()["data"]["views"] == 1
    await client.post(f"/api/articles/{draft}/views")
    await client.post("/api/articles/invalid/views")
    for source in ("/posts/rust", "/posts/unknown", "/posts/private"):
        await client.post(PATH, json={"kind": "finish", "source": source})
        await client.post(PATH, json={"kind": "jump", "source": source, "target": "/articles/" + second})
    await client.post(PATH, json={"kind": "jump", "source": "/posts/rust", "target": "/articles/" + first})
    stats = await report(app, client)
    assert stats["daily"] == [None] * 6 + [2]
    assert stats["covered"] == 1 and stats["finished"] == stats["views"] == 1
    assert stats["posts"][0]["title"] == "Rust 入门"
    assert stats["posts"][0]["daily"] == [None] * 6 + [1]
    assert stats["posts"][0]["change"] is None
    assert stats["jumps"] == [{"source": "Rust 入门", "target": "第二篇", "count": 1}]
    assert draft not in str(stats) and json.loads(repo.VIEWS_FILE.read_bytes()) == {first: 1}
    await repo.update_article(second, {"status": "draft"})
    assert (await report(app, client))["jumps"] == []


async def test_filter_personal_data_admin_pagination_and_opt_out(site):
    app, client, first, _, _ = site
    for term in [" Rust ", "Ｒｕｓｔ", "Kubernetes", "自定主题", "me@example.org", "13812345678",
                 "https://test.org", "password123", "某人的名字", "Bearer accessToken", ""]:
        assert (await client.get("/api/articles/search", params={"q": term})).is_success
    await client.get("/api/articles/search?q=Rust&page=2")
    await client.get("/api/articles/search?q=Rust", headers={"DNT": "1"})
    await client.post(PATH, json={"kind": "page"}, headers={"Sec-GPC": "1"})
    await client.post(f"/api/articles/{first}/views", headers={"DNT": "1"})
    app.dependency_overrides[get_current_user_optional] = lambda: {"sub": articles.settings.admin_username}
    await client.get("/api/articles/search?q=Rust&admin=1")
    stats = await report(app, client)
    assert stats["searches"] == 10 and stats["daily"][-1] == 0
    assert stats["terms"][0] == {"name": "rust", "count": 2}
    assert len(stats["terms"]) == 3
    # 全角输入在原搜索接口没有命中，按实际结果记入归一化主题。
    assert stats["missing"] == [{"name": "rust", "count": 1}, {"name": "kubernetes", "count": 1}]
    raw = "".join(p.read_text("utf-8") for p in (repo.DATA_DIR / "activity").glob("*.json"))
    for token in ("@", "1381234", "test.org", "password", "某人的名字", "bearer", "127.0.0.1", "httpx"):
        assert token not in raw.lower()


async def test_compare_periods_expire_at_sixty_days_and_isolate_corruption(site, monkeypatch):
    app, client, first, _, _ = site
    for offset in (60, 59, 12, 0, 0):
        monkeypatch.setattr(activity, "today", lambda: TODAY - timedelta(days=offset))
        await client.post(f"/api/articles/{first}/views")
    stats = await report(app, client, 30)
    assert stats["covered"] == 30 and len(stats["daily"]) == 30
    assert stats["posts"][0]["change"] == 2 and stats["views"] == 3
    folder = repo.DATA_DIR / "activity"
    assert not (folder / "2026-10-29.json").exists()
    assert len(list(folder.glob("*.json"))) == 3
    today = folder / (TODAY.isoformat() + ".json")
    today.write_text("broken", encoding="utf-8")
    assert (await client.get("/api/articles/search?q=Rust")).status_code == 200
    assert (await client.post(f"/api/articles/{first}/views")).json()["data"]["views"] == 6
    assert (await client.get(PATH)).status_code == 503
    assert today.read_text("utf-8") == "broken"

async def test_metrics_volume_stays_outside_content_backups(site, monkeypatch, tmp_path):
    app, client, *_ = site
    metrics = tmp_path / "metrics"
    monkeypatch.setenv("BLOG_METRICS_DIR", str(metrics))
    await client.post(PATH, json={"kind": "page"})
    assert (metrics / "activity" / "2026-12-28.json").is_file()
    assert not (repo.DATA_DIR / "activity").exists()
    assert (await report(app, client))["daily"][-1] == 1
