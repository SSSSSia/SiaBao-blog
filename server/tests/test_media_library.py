"""在临时目录通过真实 API 测试图片引用、隔离与恢复。"""
import json

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api import upload
from app.api.deps import get_admin_user
from app.core.exceptions import register_exception_handlers
from app.services import file_repository as repo, image_cleanup


@pytest.fixture
async def library(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "data"), ("POSTS_DIR", "data/posts"),
                      ("INDEX_FILE", "data/index.json"), ("LIKES_FILE", "data/likes.json"),
                      ("VIEWS_FILE", "data/views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    root = tmp_path / "public" / "uploads"
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", root)
    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", root)
    (root / "general").mkdir(parents=True)
    for name in ("free.png", "linked.png", "profile.jpg"):
        (root / "general" / name).write_bytes(name.encode())
    post = await repo.create_article({"title": "草稿文章", "content": "![图](https://www.siabao.top/public/uploads/general/linked.png?x=1)"})
    (repo.DATA_DIR / "site_config.json").write_text(json.dumps({
        "user_profile": {"avatar": "/public/uploads/general/profile.jpg"}
    }))
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(upload.router, prefix="/api")
    app.dependency_overrides[get_admin_user] = lambda: {"sub": "test"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client, root, app, post


URL = "/api/upload/library"


async def test_inventory_is_private_and_tracks_all_sources(library):
    client, root, app, _ = library
    result = await client.get(URL)
    assert result.status_code == 200
    assert "no-store" in result.headers["cache-control"]
    entries = {r["filename"]: r for r in result.json()["data"]["items"]}
    assert entries["free.png"]["references"] == []
    assert entries["linked.png"]["references"][0]["title"] == "草稿文章"
    assert entries["profile.jpg"]["references"][0]["kind"] == "site"
    for file in ("profile.jpg", "linked.png"):
        assert (await client.post(URL + "/trash", json={"path": "general/" + file})).status_code == 409
        assert (await client.delete("/api/upload/image/" + file)).status_code == 409
        assert (root / "general" / file).exists()
    app.dependency_overrides.clear()
    assert (await client.get(URL)).status_code == 401
    assert (await client.post(URL + "/trash", json={"path": "general/free.png"})).status_code == 401


async def test_trash_preview_is_private_and_uses_the_archived_copy(library):
    client, root, app, _ = library
    row = (await client.post(URL + "/trash", json={"path": "general/free.png"})).json()["data"]
    preview = URL + "/trash/" + row["id"] + "/preview"
    original = root / "general/free.png"
    assert not original.exists()
    original.write_bytes(b"replacement")
    res = await client.get(preview)
    assert res.status_code == 200 and res.content == b"free.png"
    assert res.headers["content-type"] == "image/png"
    assert "no-store" in res.headers["cache-control"]
    assert res.headers["x-content-type-options"] == "nosniff"
    assert (await client.get(URL + "/trash/invalid/preview")).status_code == 400
    app.dependency_overrides.clear()
    assert (await client.get(preview)).status_code == 401
    assert (await client.delete(URL + "/trash/" + row["id"])).status_code == 401


async def test_newly_recycled_image_can_be_purged_immediately_without_touching_replacement(library):
    client, root, _, _ = library
    await client.post(URL + "/trash", json={"path": "general/free.png"})
    row = (await client.get(URL)).json()["data"]["trash"][0]
    assert row["can_purge"]
    target = URL + "/trash/" + row["id"]
    original = root / "general/free.png"
    original.write_bytes(b"replacement")
    assert (await client.delete(target)).status_code == 200
    assert original.read_bytes() == b"replacement"
    assert (await client.get(target + "/preview")).status_code == 404
    assert (await client.get(URL)).json()["data"]["trash"] == []


async def test_incomplete_trash_content_cannot_be_previewed_restored_or_purged(library):
    client, _, _, _ = library
    row = (await client.post(URL + "/trash", json={"path": "general/free.png"})).json()["data"]
    target = URL + "/trash/" + row["id"]
    archived = repo.DATA_DIR / "media-trash" / row["id"] / "content.bin"
    archived.write_bytes(b"partial")
    assert (await client.get(target + "/preview")).status_code == 409
    assert (await client.post(target + "/restore")).status_code == 409
    assert (await client.delete(target)).status_code == 409
    assert archived.exists()


async def test_recycle_restore_never_overwrites_and_rechecks_before_purge(library):
    client, root, _, _ = library
    src = root / "general/free.png"
    result = await client.post(URL + "/trash", json={"path": "general/free.png"})
    assert result.status_code == 200 and not src.exists()
    row = (await client.get(URL)).json()["data"]["trash"][0]
    target = URL + "/trash/" + row["id"]
    src.write_bytes(b"newer")
    assert (await client.post(target + "/restore")).status_code == 409
    assert src.read_bytes() == b"newer"
    src.unlink()
    assert (await client.post(target + "/restore")).status_code == 200
    assert src.read_bytes() == b"free.png"
    await client.post(URL + "/trash", json={"path": "general/free.png"})
    row = (await client.get(URL)).json()["data"]["trash"][0]
    target = URL + "/trash/" + row["id"]
    record = repo.DATA_DIR / "media-trash" / row["id"] / "info.json"
    profile = repo.DATA_DIR / "site_config.json"
    profile.write_text(json.dumps({"user_profile": {"avatar": "/public/uploads/general/free.png"}}))
    assert (await client.delete(target)).status_code == 409
    assert not (await client.get(URL)).json()["data"]["trash"][0]["can_purge"]
    profile.write_text("{")
    assert (await client.delete(target)).status_code == 503
    assert record.exists()
    profile.write_text("{}")
    assert (await client.delete(target)).status_code == 200
    assert not record.exists()


async def test_library_skips_cleanup_when_scan_incomplete_and_rejects_invalid_keys(library):
    client, root, _, _ = library
    for path in ("../data/index.json", "general/../x.png", "general\\free.png", "/tmp/x.png", "general/a.txt"):
        assert (await client.post(URL + "/trash", json={"path": path})).status_code in (400, 422)
    (repo.DATA_DIR / "site_config.json").write_text("{")
    assert (await client.post(URL + "/trash", json={"path": "general/free.png"})).status_code == 503
    assert (root / "general/free.png").exists()


async def test_auto_cleanup_recycles_instead_of_unlinking(library):
    client, root, _, article = library
    folder = root / article['id']
    folder.mkdir()
    (folder / "extra.jpg").write_bytes(b"extra")
    await repo.update_article(article["id"], {"content": "更新正文"})
    trash = (await client.get(URL)).json()["data"]["trash"]
    assert any(r["path"] == article["id"] + "/extra.jpg" for r in trash)
    assert (root / "general/linked.png").exists()
    refs = (await client.get(URL)).json()["data"]["items"]
    assert next(r for r in refs if r["filename"] == "linked.png")["references"][0]["kind"] == "history"

async def test_relative_markdown_and_profile_paths_protect_all_operations(library):
    client, root, _, article = library
    folder = root / article["id"]
    folder.mkdir()
    file = folder / "图 一.png"
    file.write_bytes(b"in use")
    body = "![图](public/uploads/" + article["id"] + "/%E5%9B%BE%20%E4%B8%80.png)"
    await repo.update_article(article["id"], {"content": body})
    assert file.is_file()
    await repo.update_article(article["id"], {"content": "保留历史"})
    assert file.is_file()
    settings = repo.DATA_DIR / "site_config.json"
    settings.write_text(json.dumps({"user_profile": {"avatar": "general/profile.jpg"}}))
    assert (await client.post(URL + "/trash", json={"path": "general/profile.jpg"})).status_code == 409
    entries = {r["filename"]: r for r in (await client.get(URL)).json()["data"]["items"]}
    assert entries[file.name]["references"][0]["kind"] == "history"
    assert entries["profile.jpg"]["references"][0]["kind"] == "site"
    await client.post(URL + "/trash", json={"path": "general/free.png"})
    row = (await client.get(URL)).json()["data"]["trash"][0]
    revisions = repo.DATA_DIR / "revisions"
    revisions.mkdir(exist_ok=True)
    (revisions / "draft.json").write_text(json.dumps({"content": "![图](./public/uploads/general/free.png)"}))
    assert (await client.delete(URL + "/trash/" + row["id"])).status_code == 409
