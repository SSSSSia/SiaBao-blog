"""真实的本机裸仓库演练，不使用个人 GitHub 仓库、令牌和业务数据。"""
import base64
import json
import os
import runpy
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "ops/content_backup.py"
IMAGE = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()


def write(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(value if isinstance(value, bytes) else value.encode())


@pytest.fixture
def setup(tmp_path):
    repo = tmp_path / "content"
    remote = tmp_path / "remote.git"
    repo.mkdir()
    remote.mkdir()
    git(remote, "init", "--bare", "-q", "-b", "main")
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.name", "Content test")
    git(repo, "config", "user.email", "test@example.invalid")
    git(repo, "config", "core.autocrlf", "false")
    git(repo, "remote", "add", "origin", str(remote))
    article = {
        "id": "a", "status": "published", "title": "草木", "created_at": "2026-12-01T00:00:00Z",
        "updated_at": "2026-12-10T00:00:00Z", "slug": "leaf", "category": "测试", "tags": ["自然"],
    }
    write(repo / "server/data/index.json", json.dumps({"a": article}))
    write(repo / "server/data/posts/a.md", "草木初稿")
    write(repo / "server/public/uploads/a/leaf.png", IMAGE)
    git(repo, "add", "server/data", "server/public")
    git(repo, "commit", "-qm", "initial")
    git(repo, "push", "-q", "origin", "main")
    from app.schemas.article import ArticleRevision
    from app.schemas.comment import CommentResponse
    from app.schemas.series import SeriesConfig
    from app.services import article_history

    article_history.archive(repo / "server/data/history/a.json", {**article, "content": "草木初稿"})
    revision = ArticleRevision(
        title="草木修订", revision_id="r1", base_updated_at=article["updated_at"], content="未发布",
    )
    comment = CommentResponse(
        id="c", article_id="a", author_name="读者", content="留言",
        created_at=article["created_at"], updated_at=article["updated_at"],
    )
    series = SeriesConfig(version="demo", series=[{
        "slug": "nature", "title": "自然", "article_ids": ["a"], "published": True,
        "cover": "/public/uploads/a/leaf.png",
    }])
    trash = "data/media-trash/" + "a" * 32
    for name, value in {
        "data/posts/a.md": "草木正文 ![图](/public/uploads/a/leaf.png)",
        "data/revisions/a.json": revision.model_dump_json(),
        "data/series.json": series.model_dump_json(),
        "data/comments_index.json": json.dumps({"c": comment.model_dump(mode="json")}),
        "data/comments/c.json": comment.model_dump_json(),
        "data/site_config.json": '{"user_profile":{"name":"测试"}}',
        f"{trash}/info.json": json.dumps({
            "path": "a/old.png", "filename": "old.png", "size": len(IMAGE), "removed_at": article["updated_at"],
        }),
        f"{trash}/content.bin": IMAGE,
        "data/likes.json": '{"a":2}', "data/views.json": '{"a":9}',
        "data/activity/2026-11-02.json": "{}", ".env": "DO_NOT_COPY=true",
        "public/.env": "DO_NOT_COPY=true", "data/index.json.bak": "old",
        "data/posts/a.md.tmp": "temporary", "data/explore_feed_cache.json": "{}",
    }.items():
        write(repo / "server" / name, value)
    status = tmp_path / "monitor" / "backup.json"

    def perform(mode, *extra, success=True):
        result = subprocess.run([sys.executable, SCRIPT, mode, str(repo), "--state", str(status), *extra],
                                env=dict(os.environ, PYTHONUTF8="1"), timeout=55,
                                capture_output=True, check=False, text=True, encoding="utf-8")
        assert (result.returncode == 0) == success, result.stderr + result.stdout
        assert "DO_NOT_COPY" not in (result.stderr + result.stdout)
        return json.loads(status.read_text("utf-8"))
    return repo, remote, perform


def test_local_socket_limits_requests_and_verifies_manual_backup(setup, tmp_path, monkeypatch):
    """和生产入口使用相同的字节协议，只向本机临时裸仓库提交。"""
    repo, remote, perform = setup
    monkeypatch.syspath_prepend(str(SCRIPT.parent))
    import backup_request as bridge

    state = tmp_path / "monitor/backup.json"
    job = state.with_name("manual.json")
    monkeypatch.setattr(bridge, "REPO", repo)
    monkeypatch.setattr(bridge, "STATUS", state)

    def request(payload):
        client, server = socket.socketpair()
        with client, server:
            client.settimeout(2)
            client.sendall(payload)
            bridge.handle(server)
            return client.recv(128)

    before = git(remote, "rev-parse", "main")
    assert request(b"ping\n") == b"ready\n"
    assert request(b"backup /tmp\n") == b"invalid\n"
    if os.name == "posix":
        with bridge.content.backup_lock(state):
            assert request(b"backup\n") == b"busy\n"
    assert not job.exists() and not state.exists()
    assert git(remote, "rev-parse", "main") == before
    assert request(b"backup\n") == b"accepted\n"
    result = json.loads(job.read_text("utf-8"))
    assert set(result) == {"state", "started_at", "finished_at"}
    assert result["state"] == "verified" and result["finished_at"] >= result["started_at"]
    assert git(remote, "rev-parse", "main") == git(repo, "rev-parse", "HEAD") != before
    assert perform("verify")["state"] == "verified"
    assert json.loads(job.read_text("utf-8")) == result
    write(repo / "server/data/index.json", "broken")
    assert request(b"backup\n") == b"accepted\n"
    assert json.loads(job.read_text("utf-8"))["state"] == "failed"


def test_backup_retries_confirms_remote_and_restores_content_without_overwriting(setup, tmp_path):
    repo, remote, perform = setup
    original = git(repo, "rev-parse", "HEAD")
    pending = perform("verify", success=False)
    assert pending["state"] == "pending" and git(repo, "rev-parse", "HEAD") == original
    assert pending["pending"] == {"posts": 3, "media": 2, "settings": 2, "comments": 2, "counters": 2}
    assert "leaf.png" not in str(pending) and "草木" not in str(pending)
    assert git(repo, "diff", "--cached", "--name-only") == ""
    hook = remote / "hooks" / "pre-receive"
    write(hook, "#!/bin/sh\nif [ ! -e retry ]; then touch retry; exit 1; fi\n")
    hook.chmod(0o755)
    status = perform("backup")
    assert status["state"] == "verified" and status["attempts"] == 2
    assert status["last_backup_at"] and status["last_verified_at"]
    assert (remote / "retry").exists()
    current = git(repo, "rev-parse", "HEAD")
    assert current == git(remote, "rev-parse", "main") != original
    assert perform("verify")["state"] == "verified"
    files = git(remote, "ls-tree", "-r", "--name-only", "HEAD").splitlines()
    assert len(files) == 13
    assert not any(s in str(files) for s in (".env", ".bak", ".tmp", "activity", "explore_feed_cache"))
    target = tmp_path / "restored"
    start = time.monotonic()
    perform("restore", "--target", str(target))
    for path in files:
        assert (target / path).read_bytes() == (repo / path).read_bytes()
    print(f"Restore drill passed: {len(files)} files, {time.monotonic()-start:.2f}s")
    perform("restore", "--target", str(target), success=False)
    assert git(repo, "rev-parse", "HEAD") == current


def test_unpushed_commit_is_retried_without_new_edits(setup):
    repo, remote, perform = setup
    hook = remote / "hooks" / "pre-receive"
    write(hook, "#!/bin/sh\nexit 1\n")
    hook.chmod(0o755)
    failure = perform("backup", success=False)
    assert failure["state"] == "failed" and failure["attempts"] == 3
    local = git(repo, "rev-parse", "HEAD")
    assert git(remote, "rev-parse", "main") != local
    hook.unlink()
    assert perform("backup")["state"] == "verified"
    assert git(remote, "rev-parse", "main") == git(repo, "rev-parse", "HEAD") == local


def test_never_push_out_of_scope_commits_or_rewrite_on_divergence(setup, tmp_path):
    repo, remote, perform = setup
    original = git(remote, "rev-parse", "main")
    git(repo, "add", "server/.env")
    git(repo, "commit", "-qm", "unrelated local change")
    assert perform("backup", success=False)["reason"] == "scope"
    assert git(remote, "rev-parse", "main") == original
    other = tmp_path / "other"
    git(tmp_path, "clone", "-q", str(remote), str(other))
    git(other, "-c", "user.name=test", "-c", "user.email=test@example.invalid",
        "commit", "--allow-empty", "-qm", "diverged")
    git(other, "push", "-q", "origin", "main")
    local = git(repo, "rev-parse", "HEAD")
    assert perform("backup", success=False)["reason"] == "diverged"
    assert git(repo, "rev-parse", "HEAD") == local
    assert git(remote, "rev-parse", "main") == git(other, "rev-parse", "HEAD")


def test_invalid_article_set_and_ignored_material_cannot_claim_success(setup):
    repo, _, perform = setup
    index = (repo / "server/data/index.json").read_bytes()
    write(repo / "server/data/index.json", "broken")
    assert perform("backup", success=False)["reason"] == "content"
    write(repo / "server/data/index.json", '{"a":{"id":"a","slug":"a","title":"无日期","status":"published"}}')
    assert perform("backup", success=False)["reason"] == "content"
    write(repo / "server/data/index.json", index)
    write(repo / ".gitignore", "server/data/history/\n")
    assert perform("backup", success=False)["reason"] == "ignored"

async def test_restored_site_serves_article_image_comment_and_settings(setup, tmp_path, monkeypatch):
    from app.api import articles, comments, publication, series, site_config, upload
    from app.api.deps import get_admin_user
    from app.schemas.article import ArticleListItem, ArticleResponse, ArticleRevision
    from app.schemas.comment import CommentResponse
    from app.services import (
        comment_service,
        file_repository,
        image_cleanup,
        site_config_service,
    )
    from fastapi import FastAPI
    from fastapi.staticfiles import StaticFiles
    from httpx import ASGITransport, AsyncClient

    _, _, perform = setup
    perform("backup")
    target = tmp_path / "demo-site"
    start = time.monotonic()
    perform("restore", "--target", str(target))
    data = target / "server/data"
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"), ("INDEX_FILE", "index.json"),
                      ("LIKES_FILE", "likes.json"), ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(file_repository, key, data / name)
    monkeypatch.setattr(comment_service, "DATA_DIR", data / "comments")
    monkeypatch.setattr(comment_service, "COMMENTS_INDEX_FILE", data / "comments_index.json")
    monkeypatch.setattr(site_config_service, "CONFIG_FILE", data / "site_config.json")
    for service, field in ((image_cleanup, "UPLOAD_DIR"), (upload, "UPLOAD_BASE_DIR")):
        monkeypatch.setattr(service, field, target / "server/public/uploads")
    app = FastAPI()
    app.include_router(publication.router)
    for router in (articles.router, series.router, comments.router, upload.router):
        app.include_router(router, prefix="/api")
    app.include_router(site_config.router, prefix="/api/site")
    app.mount("/public", StaticFiles(directory=target / "server/public"))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test.invalid") as client:
        async def get(path):
            response = await client.get("/api/" + path)
            assert response.status_code == 200
            return response.json()["data"]

        listing = ArticleListItem.model_validate((await get("articles"))["articles"][0])
        post = ArticleResponse.model_validate(await get("articles/a"))
        assert listing.id == post.id == "a" and listing.public_path == "/posts/leaf"
        assert listing.stats.likes == 2 and post.stats.views == 9
        assert "草木正文" in post.content and "未发布" not in post.content
        assert (await get("series"))[0]["articles"][0]["id"] == "a"
        for path in ("/articles/a", listing.public_path):
            page = await client.get(path)
            assert page.status_code == 200 and "草木正文" in page.text and "/public/uploads/a/leaf.png" in page.text
        assert listing.public_path in (await client.get("/sitemap.xml")).text
        assert (await client.get("/public/uploads/a/leaf.png")).content == IMAGE
        assert CommentResponse.model_validate(await get("comments/c")).content == "留言"
        assert (await get("site/config"))["user_profile"]["name"] == "测试"

        assert (await client.get("/api/articles/a/history")).status_code == 401
        app.dependency_overrides[get_admin_user] = lambda: {"sub": "demo"}
        version = (await get("articles/a/history"))[0]
        assert (await get("articles/a/history/" + version["id"]))["content"] == "草木初稿"
        revision = ArticleRevision.model_validate(await get("articles/a/revision"))
        assert revision.content == "未发布" and revision.base_updated_at == post.updated_at
        assert (await get("series/admin"))["series"][0]["slug"] == "nature"
        media = await get("upload/library")
        assert media["items"][0]["path"] == "a/leaf.png"
        assert {r["kind"] for r in media["items"][0]["references"]} == {"article", "series"}
        key = media["trash"][0]["id"]
        assert (await client.post(f"/api/upload/library/trash/{key}/restore")).status_code == 200
        assert (await client.get("/public/uploads/a/old.png")).content == IMAGE

        change = {**revision.model_dump(mode="json"), "content": "恢复后继续修订"}
        response = await client.put("/api/articles/a/revision", json=change)
        assert response.status_code == 200 and response.json()["data"]["revision_id"] != revision.revision_id
        assert (await get("articles/a"))["content"] == post.content
    print(f"Restore and serve site passed: {time.monotonic()-start:.2f}s")

def test_pending_staged_deletion_cannot_look_backed_up_or_be_pushed(setup):
    repo, remote, perform = setup
    verified = perform("backup")
    original = git(remote, "rev-parse", "main")
    path = "server/data/comments_index.json"
    (repo / path).unlink()
    git(repo, "add", "-A", "--", path)
    pending = perform("verify", success=False)
    assert pending["state"] == "pending" and pending["pending"] == {"comments": 1}
    assert pending["last_verified_at"] == verified["last_verified_at"]
    failed = perform("backup", success=False)
    assert failed["reason"] == "staged" and failed["state"] == "failed"
    assert git(repo, "diff", "--cached", "--name-only") == path
    assert git(remote, "rev-parse", "main") == original


def test_stage_diagnostics_count_only_and_preserve_work_in_progress(setup):
    repo, remote, perform = setup
    tip = git(remote, "rev-parse", "main")
    git(repo, "add", "--", "server/data/posts/a.md", "server/.env", "server/data/likes.json")
    write(repo / "server/data/posts/a.md", "编辑尚未结束")
    before = git(repo, "ls-files", "--stage")
    for mode in ("verify", "backup"):
        state = perform(mode, success=False)
        assert state["staged"] == {"posts": 1, "outside": 1, "counters": 1}
        assert state["modified_after_stage"] == 1 and state["staged_deletions"] == 0
        assert "a.md" not in str(state) and ".env" not in str(state)
        assert git(repo, "ls-files", "--stage") == before
        assert git(remote, "rev-parse", "main") == tip


def test_failed_commit_does_not_block_next_backup(setup):
    repo, remote, perform = setup
    before = git(remote, "rev-parse", "main")
    hook = repo / ".git/hooks/pre-commit"
    write(hook, "#!/bin/sh\nexit 1\n")
    hook.chmod(0o755)
    result = perform("backup", success=False)
    assert result["reason"] == "commit"
    assert git(repo, "diff", "--cached", "--name-only") == ""
    assert git(remote, "rev-parse", "main") == before
    hook.unlink()
    assert perform("backup")["state"] == "verified"
    assert git(repo, "rev-parse", "HEAD") == git(remote, "rev-parse", "main") != before


def test_missing_git_identity_uses_local_backup_identity_only(setup):
    repo, _, perform = setup
    git(repo, "config", "user.useConfigOnly", "true")
    git(repo, "config", "user.name", "")
    git(repo, "config", "user.email", "")
    assert perform("backup")["state"] == "verified"
    assert git(repo, "log", "-1", "--format=%an") == "SiaBao Backup"
    assert git(repo, "config", "user.name") == ""


def test_error_after_pending_retry_keeps_the_final_failure(monkeypatch, tmp_path):
    module = runpy.run_path(str(SCRIPT))
    attempts = iter(["changes", "push", "push"])

    def perform(_root, _branch, _upload, _state):
        raise module["Problem"](next(attempts))

    backup = module["backup"]
    monkeypatch.setitem(backup.__globals__, "perform", perform)
    monkeypatch.setattr(time, "sleep", lambda _delay: None)
    status = tmp_path / "backup.json"
    assert backup(tmp_path, "main", status, True) == 1
    result = json.loads(status.read_text("utf-8"))
    assert result["attempts"] == 3 and result["reason"] == "push"
    assert result["state"] == "failed" and "last_backup_at" not in result


def test_valid_json_with_unusable_blog_data_is_rejected(tmp_path):
    module = runpy.run_path(str(SCRIPT))
    read_content = module["read_content"]
    (tmp_path / "server/public").mkdir(parents=True)
    data = tmp_path / "server/data"
    row = {"id": "a", "title": "草木", "status": "published", "created_at": "2026-11-02T09:10:00",
           "updated_at": "2026-12-01T10:10:00"}
    write(data / "posts/a.md", "正文")
    write(data / "index.json", json.dumps({"a": row}))
    with pytest.raises(module["Problem"], match="content"):
        read_content(tmp_path)
    write(data / "index.json", json.dumps({"a": {**row, "slug": "leaf"}}))
    for name, broken in [
        ("series.json", {"series": []}),
        ("series.json", {"version": "old", "series": [{"title": "缺少文章和地址"}]}),
        ("history/a.json", [{"content": "草木原稿"}]),
        ("revisions/a.json", {"content": "草稿"}),
    ]:
        file = data / name
        write(file, json.dumps(broken))
        with pytest.raises(module["Problem"], match="content"):
            read_content(tmp_path)
        file.unlink()
    assert len(read_content(tmp_path)) == 2
