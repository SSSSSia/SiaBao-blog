"""真实的本机裸仓库演练，不使用个人 GitHub 仓库、令牌和业务数据。"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "ops/content_backup.py"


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
    write(repo / "server/data/index.json", '{"a":{"id":"a","status":"published","title":"草木"}}')
    write(repo / "server/data/posts/a.md", "草木初稿")
    write(repo / "server/public/uploads/leaf.png", b"\x89PNG\r\n\x1a\nTEST")
    git(repo, "add", "server/data", "server/public")
    git(repo, "commit", "-qm", "initial")
    git(repo, "push", "-q", "origin", "main")
    for name, value in {
        "data/posts/a.md": "草木正文 ![图](/public/uploads/leaf.png)",
        "data/revisions/a.json": '{"content":"未发布"}',
        "data/history/a.json": '[{"content":"草木初稿"}]',
        "data/series.json": '{"series":[]}',
        "data/comments_index.json": '{"a":["c"]}',
        "data/comments/c.json": '{"content":"留言"}',
        "data/site_config.json": '{"user_profile":{"name":"测试"}}',
        "data/media-trash/removed/info.json": '{"path":"old.jpg"}',
        "data/media-trash/removed/content.bin": b"old image",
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


def test_backup_retries_confirms_remote_and_restores_content_without_overwriting(setup, tmp_path):
    repo, remote, perform = setup
    original = git(repo, "rev-parse", "HEAD")
    pending = perform("verify", success=False)
    assert pending["state"] == "pending" and git(repo, "rev-parse", "HEAD") == original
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
    write(repo / "server/data/index.json", "broken")
    assert perform("backup", success=False)["reason"] == "content"
    write(repo / "server/data/index.json", '{"a":{"id":"a"}}')
    write(repo / ".gitignore", "server/data/history/\n")
    assert perform("backup", success=False)["reason"] == "ignored"
