"""用独立的文章目录验证修订流程，访客和管理端共用真实路由。"""
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api import articles
from app.api.deps import get_admin_user
from app.core.exceptions import register_exception_handlers
from app.services import file_repository as repo, image_cleanup


@pytest.fixture
async def site(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"),
                      ("INDEX_FILE", "index.json"), ("LIKES_FILE", "likes.json"),
                      ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(articles.router, prefix="/api")
    app.dependency_overrides[get_admin_user] = lambda: {"sub": "test"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/api/articles", json={
            "title": "正式标题", "slug": "article", "content": "正式正文",
            "status": "published", "tags": ["原标签"], "category": "原分类",
            "published_at": "2026-06-01T00:00:00Z",
        })
        post = response.json()["data"]
        path = "/api/articles/" + post["id"]
        fields = {
            "base_updated_at": post["updated_at"], "title": "修订标题",
            "content": "仅修订可见", "category": "新分类", "tags": ["新标签"],
            "excerpt": "新摘要", "published_at": post["published_at"],
        }
        yield client, path, fields, app


async def test_revision_private_until_publish(site):
    client, path, fields, app = site
    url = path + "/revision"
    saved = await client.put(url, json=fields)
    assert saved.status_code == 200
    token = saved.json()["data"]["revision_id"]
    assert (await client.get(url)).json()["data"]["content"] == "仅修订可见"
    public = (await client.get(path)).json()["data"]
    assert public["content"] == "正式正文"
    assert public["updated_at"] == fields["base_updated_at"]
    assert (await client.get("/api/articles")).json()["data"]["articles"][0]["title"] == "正式标题"
    assert (await client.get("/api/articles/search", params={"q": "仅修订"})).json()["data"]["total"] == 0
    assert "仅修订" not in (await client.get(path + "/export")).text
    updated = await client.put(path, json={**fields, "revision_id": token, "status": "published"})
    assert updated.status_code == 200
    assert (await client.get(path)).json()["data"]["content"] == "仅修订可见"
    assert (await client.get(url)).json()["data"] is None
    app.dependency_overrides.clear()
    assert (await client.get(url)).status_code == 401
    assert (await client.put(url, json=fields)).status_code == 401
    assert (await client.delete(url, params={"revision_id": token})).status_code == 401


async def test_stale_tabs_cannot_overwrite_or_discard(site):
    client, path, fields, _ = site
    url = path + "/revision"
    first = await client.put(url, json=fields)
    assert first.status_code == 200
    old = first.json()["data"]["revision_id"]
    later = {**fields, "revision_id": old, "content": "第二次修订"}
    current = (await client.put(url, json=later)).json()["data"]["revision_id"]
    assert (await client.put(url, json=fields)).status_code == 409
    assert (await client.put(path, json={**later, "status": "published"})).status_code == 409
    assert (await client.delete(url, params={"revision_id": old})).status_code == 409
    assert (await client.get(url)).json()["data"]["content"] == "第二次修订"
    assert (await client.delete(url, params={"revision_id": current})).status_code == 200
    assert (await client.get(url)).json()["data"] is None
    assert (await client.get(path)).json()["data"]["content"] == "正式正文"
    assert (await client.put(path, json={**fields, "status": "published"})).status_code == 200
    assert (await client.put(url, json=fields)).status_code == 409
    assert (await client.put(path, json={**fields, "status": "published"})).status_code == 409


async def test_legacy_save_cannot_unpublish_but_explicit_status_change_can(site):
    client, path, fields, _ = site
    assert (await client.put(path, json={"status": "draft", "content": "覆盖"})).status_code == 409
    assert (await client.get(path)).json()["data"]["content"] == "正式正文"
    assert (await client.put(path, json={"status": "draft"})).status_code == 200
    assert (await client.get(path)).status_code == 404
    assert (await client.put(path, json={"status": "draft", "content": "已补齐内容，准备重新发布的草稿"})).status_code == 200
    assert (await client.put(path + "/revision", json=fields)).status_code == 409
    assert (await client.put(path, json={"status": "published"})).status_code == 200
    assert (await client.get(path)).json()["data"]["content"] == "已补齐内容，准备重新发布的草稿"


async def test_summary_uses_saved_revision_and_delete_clears_it(site, monkeypatch):
    client, path, fields, _ = site
    mock_summary = AsyncMock(return_value="修订稿的摘要")
    monkeypatch.setattr(articles, "generate_summary", mock_summary)
    response = await client.put(path + "/revision", json=fields)
    assert response.status_code == 200
    token = response.json()["data"]["revision_id"]
    summary = await client.post(path + "/ai-summary", params={"revision_id": token})
    assert summary.json()["data"]["summary"] == "修订稿的摘要"
    mock_summary.assert_awaited_once_with(title="修订标题", content="仅修订可见")
    assert (await client.delete(path)).status_code == 200
    assert not list((repo.DATA_DIR / "revisions").glob("*.json"))
    assert (await client.get(path + "/revision")).status_code == 404


async def test_no_unversioned_overwrite_of_live_content(site):
    client, path, _, _ = site
    write = await client.put(path, json={"status": "published", "title": "旧页面", "content": "覆盖"})
    assert write.status_code == 409
    assert (await client.get(path)).json()["data"]["content"] == "正式正文"


async def test_invalid_update_leaves_revision_intact(site):
    client, path, fields, _ = site
    saved = (await client.put(path + "/revision", json=fields)).json()["data"]
    invalid = {**saved, "status": "published", "content": None}
    assert (await client.put(path, json=invalid)).status_code == 422
    assert (await client.get(path + "/revision")).json()["data"] == saved
    assert (await client.get(path)).json()["data"]["content"] == "正式正文"


async def test_status_change_keeps_uploads_and_handles_index_unavailable(site):
    client, path, _, _ = site
    pending = image_cleanup.UPLOAD_DIR / path.split("/")[-1] / "unsaved.png"
    pending.parent.mkdir(parents=True)
    pending.write_bytes(b"pending")
    assert (await client.put(path, json={"status": "draft"})).status_code == 200
    assert pending.exists()
    repo.INDEX_FILE.write_bytes(b"{")
    assert (await client.get(path)).status_code == 503
    assert (await client.get("/api/articles")).status_code == 503
    assert repo.INDEX_FILE.read_bytes() == b"{"

async def test_version_history_private_preview_no_live_changes(site):
    client, path, fields, app = site
    url = path + "/history"
    assert (await client.get(url)).json()["data"] == []
    first = (await client.put(path + "/revision", json=fields)).json()["data"]
    second = (await client.put(path + "/revision", json={**first, "content": "草稿版本二"})).json()["data"]
    assert (await client.put(path, json={**second, "status": "published", "content": "公开版本三"})).status_code == 200
    history = await client.get(url)
    assert "no-store" in history.headers["cache-control"]
    versions = history.json()["data"]
    assert len(versions) == 3
    assert all("content" not in v and v["saved_at"] for v in versions)
    docs = [(await client.get(url + "/" + v["id"])).json()["data"] for v in versions]
    assert {v["content"] for v in docs} == {"正式正文", "仅修订可见", "草稿版本二"}
    assert (await client.get(path)).json()["data"]["content"] == "公开版本三"
    assert (await client.get(url + "/missing")).status_code == 404
    app.dependency_overrides.clear()
    assert (await client.get(url)).status_code == 401
    assert (await client.get(url + "/" + versions[0]["id"])).status_code == 401


async def test_version_history_retention_draft_and_delete(site):
    client, path, _, _ = site
    await client.put(path, json={"status": "draft"})
    for number in range(32):
        assert (await client.put(path, json={"content": f"笔记 {number}"})).status_code == 200
    versions = (await client.get(path + "/history")).json()["data"]
    assert len(versions) == 30
    assert (await client.get(path + "/history/" + versions[0]["id"])).json()["data"]["content"] == "笔记 30"
    await client.delete(path)
    assert (await client.get(path + "/history")).status_code == 404
    assert not list((repo.DATA_DIR / "history").glob("*.json"))

async def test_quick_note_cannot_bypass_publish_validation(site):
    client, _, _, _ = site
    response = await client.post("/api/articles", json={
        "title": "备忘", "slug": "note", "content": "不完整的笔记", "category": "", "tags": [],
    })
    path = "/api/articles/" + response.json()["data"]["id"]
    assert (await client.put(path, json={"status": "published"})).status_code == 422
    assert (await client.get(path)).status_code == 404

async def test_quick_notes_preserve_the_first_public_url_and_require_real_fields(site):
    client, *_ = site
    first = None
    for n in range(2):
        new = await client.post("/api/articles", json={
            "title": "未命名笔记", "slug": "未命名笔记", "content": "草稿", "temp_article_id": f"temp_2026_note{n}",
        })
        assert new.status_code == 201
        post = new.json()["data"]
        assert post["slug"] != "未命名笔记"
        path = "/api/articles/" + post["id"]
        draft = {"title": "短", "content": "短", "category": "随笔", "tags": ["备忘"]}
        assert (await client.put(path, json=draft)).is_success
        assert (await client.put(path, json={"status": "published"})).status_code == 422
        ready = {**draft, "title": "重复标题", "content": "写完再发布的一篇短笔记正文。", "status": "published"}
        assert (await client.put(path, json=ready)).status_code == 200
        listing = repo.public_index()
        first = first or (post["id"], listing[post["id"]]["public_path"])
        assert first[1].startswith("/posts/")
        assert listing[first[0]]["public_path"] == first[1]
        if n:
            assert listing[post["id"]]["public_path"] != first[1]


async def test_new_post_retry_is_idempotent_preserves_images_and_detects_conflicts(site, tmp_path, monkeypatch):
    from app.api import upload

    client, *_ = site
    root = tmp_path / "uploads"
    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", root)
    folder = root / "temp_new_note"
    folder.mkdir(parents=True)
    (folder / "photo.png").write_bytes(b"valid")
    url = "/public/uploads/temp_new_note/photo.png"
    body = {
        "title": "拍摄记录", "slug": "journal", "content": "保存图片的个人笔记\n\n![预览](" + url + ")",
        "excerpt": url, "temp_article_id": folder.name,
    }
    new = (await client.post("/api/articles", json=body)).json()["data"]
    again = (await client.post("/api/articles", json=body)).json()["data"]
    assert again["id"] == new["id"]
    assert len(repo._load_index()) == 2
    assert (root / new["id"] / "photo.png").read_bytes() == b"valid"
    assert new["id"] in again["content"] and new["id"] in again["excerpt"]
    assert not (folder / "photo.png").exists()
    changed = await client.post("/api/articles", json={**body, "content": "原稿的另一个版本"})
    assert changed.status_code == 409
    assert len(repo._load_index()) == 2


async def test_creating_post_requires_readable_temporary_image_and_never_loses_it_on_failure(site, tmp_path, monkeypatch):
    from app.api import upload

    client, *_ = site
    root = tmp_path / "uploads"
    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", root)
    payload = {"title": "新笔记", "slug": "note", "content": "![图](/public/uploads/temp_42/a.png)",
               "temp_article_id": "temp_42"}
    assert (await client.post("/api/articles", json=payload)).status_code == 409
    source = root / "temp_42/a.png"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"image")
    with monkeypatch.context() as patch:
        def unavailable(*args):
            raise OSError("disk full")

        patch.setattr(repo, "_save_article_files", unavailable)
        with pytest.raises(OSError):
            await repo.create_article(payload, "temp_42")
    assert source.read_bytes() == b"image"
    assert (await client.post("/api/articles", json=payload)).status_code == 201
    assert len(repo._load_index()) == 2
