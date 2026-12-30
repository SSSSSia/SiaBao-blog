"""管理员下载只用临时目录中的合成内容，绝不读取站点数据。"""
import asyncio
import io
import json
import os
import subprocess
import sys
import threading
from pathlib import Path
from zipfile import ZipFile

import httpx
import pytest
from fastapi import FastAPI

from app.api import backup_download as download
from app.api.deps import get_admin_user, get_current_user
from app.core.exceptions import register_exception_handlers
from app.services import backup_scope, file_repository as repo

URL = "/api/operations/backup/download"
CONFIRM = {"confirm": True}


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(value if isinstance(value, bytes) else value.encode())


@pytest.fixture
def content(tmp_path, monkeypatch):
    root = tmp_path / "app"
    monkeypatch.setattr(repo, "DATA_DIR", root / "data")
    date = "2026-12-29T01:01:01Z"
    files = {
        "data/index.json": json.dumps({"a": {"id": "a", "slug": "post", "title": "草稿",
                                             "created_at": date, "updated_at": date, "status": "draft"}}),
        "data/posts/a.md": "私有草稿",
        "data/revisions/a.json": json.dumps({"revision_id": "1", "title": "草稿",
                                              "content": "修订", "base_updated_at": date}),
        "data/history/a.json": "[]",
        "data/series.json": '{"version":"1","series":[]}',
        "data/comments_index.json": "{}",
        "data/comments/c.json": "{}",
        "data/views.json": '{"a":1}',
        "data/likes.json": '{"a":1}',
        "data/site_config.json": "{}",
        "data/media-trash/test/content.bin": b"\x00\x01",
        "public/uploads/a/测试.png": bytes(range(256)) * 512,
    }
    for name, value in files.items():
        write(root / name, value)
    for excluded in (".env", "public/.env", "public/x.key", "public/a.pem", "public/.git/config",
                     "data/posts/a.md.tmp", "data/index.json.bak", "data/metrics/2026.json",
                     "data/explore_feed_cache.json", "data/activity/2026.json"):
        write(root / excluded, "secret")
    return root, files


@pytest.fixture
def app():
    instance = FastAPI()
    register_exception_handlers(instance)
    instance.include_router(download.router)
    return instance


@pytest.fixture
async def client(app, content):
    app.dependency_overrides[get_admin_user] = lambda: {"sub": "admin"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as session:
        yield session


async def test_admin_and_explicit_confirmation_required(app, content):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as session:
        assert (await session.post(URL, json=CONFIRM)).status_code == 401
        app.dependency_overrides[get_current_user] = lambda: {"sub": "non-admin-test-account"}
        assert (await session.post(URL, json=CONFIRM)).status_code == 403
        app.dependency_overrides[get_admin_user] = lambda: {"sub": "admin"}
        assert (await session.get(URL)).status_code == 405
        for body in ({}, {"confirm": False}, {"confirm": 1}, {"confirm": "true"}, {**CONFIRM, "path": ".."}):
            response = await session.post(URL, json=body)
            assert response.status_code == 422
            assert response.headers["content-type"].startswith("application/json")


async def test_zip_contains_verified_content_only_and_closes_on_success(client, content, monkeypatch):
    root, files = content
    opened = track_temporary_file(monkeypatch)
    response = await client.post(URL, json=CONFIRM)
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["content-disposition"].startswith('attachment; filename="siabao-content-')
    assert int(response.headers["content-length"]) == len(response.content)
    assert opened[0].closed
    with ZipFile(io.BytesIO(response.content)) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == {"server/" + name for name in files}
        for name in files:
            assert archive.read("server/" + name) == (root / name).read_bytes()


def track_temporary_file(monkeypatch):
    opened = []
    temp = download.TemporaryFile

    def track():
        opened.append(temp())
        return opened[-1]

    monkeypatch.setattr(download, "TemporaryFile", track)
    return opened


async def test_invalid_index_or_missing_draft_stops_download(client, content):
    root, _ = content
    (root / "data/posts/a.md").unlink()
    response = await client.post(URL, json=CONFIRM)
    assert response.status_code == 409
    assert str(root) not in response.text and "草稿" not in response.text
    assert response.headers["cache-control"] == "private, no-store"


async def test_link_to_outside_aborts_instead_of_archiving_target(client, content):
    root, _ = content
    try:
        (root / "public/alias.png").symlink_to(root / ".env")
    except OSError:
        pytest.skip("当前平台无创建符号链接的权限")
    response = await client.post(URL, json=CONFIRM)
    assert response.status_code == 409 and "secret" not in response.text


async def test_hard_link_to_private_file_also_stops_download(client, content):
    root, _ = content
    (root / "public/alias.png").hardlink_to(root / ".env")
    response = await client.post(URL, json=CONFIRM)
    assert response.status_code == 409 and "secret" not in response.text


async def test_empty_blog_archive_restores_both_directories(client, tmp_path, monkeypatch):
    data = tmp_path / "empty" / "data"
    monkeypatch.setattr(repo, "DATA_DIR", data)
    (data / "posts").mkdir(parents=True)
    (data.parent / "public").mkdir()
    write(data / "index.json", "{}")
    response = await client.post(URL, json=CONFIRM)
    assert response.status_code == 200
    with ZipFile(io.BytesIO(response.content)) as archive:
        assert set(archive.namelist()) == {"server/data/posts/", "server/data/index.json", "server/public/"}


async def test_detect_concurrent_edit_and_release_temporary_file(client, content, monkeypatch):
    original = download.write_archive
    root, _ = content
    opened = track_temporary_file(monkeypatch)

    def edit(*args):
        write(root / "data/posts/a.md", "新的内容")
        return original(*args)

    with monkeypatch.context() as patch:
        patch.setattr(download, "write_archive", edit)
        assert (await client.post(URL, json=CONFIRM)).status_code == 409
    assert opened[0].closed
    assert (await client.post(URL, json=CONFIRM)).status_code == 200


async def test_no_duplicate_export_or_leaked_temp_on_failure(client, monkeypatch):
    started, finish = threading.Event(), threading.Event()
    opened = track_temporary_file(monkeypatch)

    def block(*args):
        started.set()
        assert finish.wait(8)
        raise OSError("secret")

    with monkeypatch.context() as patch:
        patch.setattr(download, "write_archive", block)
        first = asyncio.create_task(client.post(URL, json=CONFIRM))
        try:
            assert await asyncio.to_thread(started.wait, 5)
            assert (await client.post(URL, json=CONFIRM)).status_code == 409
        finally:
            finish.set()
        response = await first
    assert response.status_code == 503 and "secret" not in response.text
    assert len(opened) == 1 and opened[0].closed
    assert (await client.post(URL, json=CONFIRM)).status_code == 200


async def test_client_disconnect_closes_archive_and_unlocks(client, monkeypatch):
    opened = track_temporary_file(monkeypatch)
    response = download.download_backup(download.Confirmation(confirm=True), {})

    async def broken_send(event):
        if event["type"] == "http.response.body":
            raise RuntimeError("simulated disconnect")

    with pytest.raises(RuntimeError, match="simulated disconnect"):
        await response({"type": "http", "asgi": {"spec_version": "2.4"}}, None, broken_send)
    assert opened[0].closed
    assert (await client.post(URL, json=CONFIRM)).status_code == 200


def test_host_cli_uses_same_scope_without_site_packages(content):
    root, files = content
    root = root.rename(root.parent / "server")
    expected = {"server/" + name for name in files}
    assert backup_scope.read_content(root.parent) == expected
    script = Path(__file__).resolve().parents[2] / "ops/content_backup.py"
    command = ("import json, pathlib, runpy, sys; module=runpy.run_path(sys.argv[1]); "
               "print(json.dumps(sorted(module['read_content'](pathlib.Path.cwd()))))")
    proc = subprocess.run([sys.executable, "-I", "-S", "-c", command, str(script)], cwd=root.parent,
                          capture_output=True, check=True, env=dict(os.environ, PYTHONUTF8="1"), timeout=15)
    assert set(json.loads(proc.stdout)) == expected
