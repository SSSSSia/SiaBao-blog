#!/usr/bin/env python3
"""私有内容仓库备份、远端核验及隔离恢复。只使用 Python 标准库和 Git。"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

CONTENT = ("server/data", "server/public")
FILES = {"index.json", "site_config.json", "comments_index.json", "series.json", "likes.json", "views.json"}
FOLDERS = {"posts", "comments", "revisions", "history", "media-trash", "uploads"}
ATTEMPTS = 3


class Problem(Exception):
    """只向输出和状态文件写入稳定的错误码。"""


def allowed(name):
    path = PurePosixPath(name)
    parts = path.parts
    if len(parts) < 3 or parts[0] != "server" or "\\" in name or ":" in name:
        return False
    if any(p.startswith(".") or p in {"..", "node_modules"} for p in parts):
        return False
    if path.suffix.lower() in {".tmp", ".bak", ".pem", ".key", ".p12", ".env", ".part", ".lock"}:
        return False
    if parts[1] == "public":
        return True
    return parts[1] == "data" and (
        (len(parts) == 3 and parts[2] in FILES) or (len(parts) >= 4 and parts[2] in FOLDERS)
    )


def git(root, *args, reason="git", timeout=60):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0")
    env.setdefault("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=10")
    try:
        result = subprocess.run(["git", "-C", str(root), *args], stdin=subprocess.DEVNULL,
                                capture_output=True, env=env, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise Problem(reason) from exc
    if result.returncode:
        raise Problem(reason)
    return result.stdout.decode("utf-8", errors="strict").rstrip("\n")


def names(root, *args):
    return {item for item in git(root, *args).split("\0") if item}


def require_strings(row, *fields):
    if not isinstance(row, dict) or any(not isinstance(row.get(field), str) for field in fields):
        raise Problem("content")


def check_time(value):
    # 生产主机可能使用早于 3.11 的 Python，需要兼容 UTC 尾缀。
    if not isinstance(value, str):
        raise Problem("content")
    datetime.fromisoformat(value.replace("Z", "+00:00"))


def check_metadata(path, value):
    """在没有 FastAPI 依赖的主机上核对读取文章、版本和专栏所必需的字段。"""
    if len(path.parts) == 2 and path.parent.name == "history":
        if not isinstance(value, list):
            raise Problem("content")
        for row in value:
            require_strings(row, "id", "title", "kind", "content")
            check_time(row.get("saved_at"))
    elif len(path.parts) == 2 and path.parent.name == "revisions":
        require_strings(value, "revision_id", "title", "content")
        check_time(value.get("base_updated_at"))
    elif path.as_posix() == "series.json":
        require_strings(value, "version")
        if not value["version"] or not isinstance(value.get("series"), list):
            raise Problem("content")
        for row in value["series"]:
            require_strings(row, "title", "slug")
            ids = row.get("article_ids")
            if not isinstance(ids, list) or not all(isinstance(key, str) for key in ids):
                raise Problem("content")
    elif len(path.parts) == 1 and path.name in FILES and not isinstance(value, dict):
        raise Problem("content")


def read_content(root):
    data = root / "server/data"
    if not (data / "index.json").is_file() or not (root / "server/public").is_dir():
        raise Problem("content")
    files = set()
    try:
        for directory in CONTENT:
            base = root / directory
            if base.is_symlink() or base.parent.is_symlink():
                raise Problem("scope")
            for file in base.rglob("*"):
                name = file.relative_to(root).as_posix()
                if file.is_symlink():
                    raise Problem("scope")
                if not allowed(name) or not file.is_file():
                    continue
                files.add(name)
                if name.startswith("server/data/") and file.suffix == ".json":
                    check_metadata(file.relative_to(data), json.loads(file.read_text("utf-8-sig")))
        index = json.loads((data / "index.json").read_text("utf-8-sig"))
        posts = {p.stem for p in (data / "posts").glob("*.md") if p.is_file()}
        if not isinstance(index, dict) or set(index) != posts:
            raise Problem("content")
        for key, row in index.items():
            require_strings(row, "id", "title", "slug")
            if (row["id"] != key or not row["slug"] or not row["title"]
                    or row.get("status", "draft") not in ("draft", "published")):
                raise Problem("content")
            check_time(row.get("created_at"))
            check_time(row.get("updated_at"))
            if row.get("published_at") is not None:
                check_time(row["published_at"])
    except (ValueError, OSError) as exc:
        raise Problem("content") from exc
    return files


def current_time():
    return datetime.now(timezone.utc).isoformat()


def remote_tip(root, branch):
    fields = git(root, "ls-remote", "--exit-code", "origin", "refs/heads/" + branch,
                 reason="remote", timeout=30).split()
    if len(fields) != 2 or fields[1] != "refs/heads/" + branch:
        raise Problem("remote")
    return fields[0]


def check_branch(root, branch):
    if not (root / ".git").is_dir() or (root / "Dockerfile.backend").exists() or (root / "server/app").exists():
        raise Problem("repository")
    if git(root, "symbolic-ref", "--short", "HEAD") != branch:
        raise Problem("branch")
    url = git(root, "remote", "get-url", "--all", "origin")
    if "\n" in url or not url or git(root, "remote", "get-url", "--push", "--all", "origin") != url:
        raise Problem("repository")


def changes(root):
    live = read_content(root)
    tracked = {p for p in names(root, "ls-files", "-z", "--", *CONTENT) if allowed(p)}
    new = {p for p in names(root, "ls-files", "-z", "--others", "--exclude-standard", "--", *CONTENT) if allowed(p)}
    if (live - tracked) - new:
        raise Problem("ignored")
    changed = names(root, "diff", "--no-renames", "--name-only", "-z", "HEAD", "--", *CONTENT)
    # 暂存的删除操作已从 ls-files 消失，但文件仍在远端，不能判定为已同步。
    return sorted(new | {path for path in changed if allowed(path)})


def category(name):
    if name in {"server/data/views.json", "server/data/likes.json"}:
        return "counters"
    if name.startswith(("server/public/", "server/data/uploads/", "server/data/media-trash/")):
        return "media"
    if name.startswith("server/data/comments"):
        return "comments"
    if name in {"server/data/site_config.json", "server/data/series.json"}:
        return "settings"
    return "posts"


def clean_history(root, tip):
    git(root, "merge-base", "--is-ancestor", tip, "HEAD", reason="diverged")
    unpushed = names(root, "log", "--no-renames", "--name-only", "--format=", "-z", tip + "..HEAD")
    if any(not allowed(p) for p in unpushed):
        raise Problem("scope")


def perform(root, branch, upload, state):
    check_branch(root, branch)
    tip = remote_tip(root, branch)
    clean_history(root, tip)
    if upload and git(root, "diff", "--cached", "--name-only"):
        raise Problem("staged")
    files = changes(root)
    if upload and files:
        for i in range(0, len(files), 80):
            git(root, "--literal-pathspecs", "add", "-A", "--", *files[i:i + 80])
        if any(not allowed(p) for p in names(root, "diff", "--cached", "--name-only", "-z")):
            raise Problem("scope")
        git(root, "commit", "-qm", "内容备份 " + current_time())
        clean_history(root, tip)

    head = git(root, "rev-parse", "HEAD")
    if head != tip:
        if not upload:
            raise Problem("unpushed")
        git(root, "push", "--no-follow-tags", "origin", head + ":refs/heads/" + branch,
            reason="push", timeout=300)
    # 没有新增提交时同样验证远端，不能用本地的 origin/main 缓存代替。
    if remote_tip(root, branch) != head:
        raise Problem("mismatch")
    state["commit_at"] = datetime.fromtimestamp(int(git(root, "show", "-s", "--format=%ct", head)),
                                                timezone.utc).isoformat()
    changed = changes(root)
    state["pending"] = dict(Counter(category(name) for name in changed))
    if changed or git(root, "rev-parse", "HEAD") != head:
        raise Problem("changes")
    state["last_verified_at"] = current_time()
    if upload:
        state["last_backup_at"] = state["last_verified_at"]


def restore(root, branch, target):
    if not target or target.exists() or target.is_symlink() or root == target or root in target.parents:
        raise Problem("target")
    check_branch(root, branch)
    tip = remote_tip(root, branch)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        clone = Path(temp) / "snapshot"
        git(root, "clone", "--no-local", "--no-checkout", "--single-branch", "--branch", branch, "--",
            git(root, "remote", "get-url", "origin"), str(clone), timeout=300)
        if git(clone, "rev-parse", "HEAD") != tip:
            raise Problem("mismatch")
        files = []
        for record in names(clone, "ls-tree", "-rz", "HEAD", "--", *CONTENT):
            meta, path = record.split("\t", 1)
            if allowed(path):
                if not meta.startswith(("100644 ", "100755 ")):
                    raise Problem("scope")
                files.append(path)
        if not files:
            raise Problem("content")
        for i in range(0, len(files), 80):
            git(clone, "--literal-pathspecs", "checkout", "HEAD", "--", *files[i:i + 80])
        (clone / "server/public").mkdir(exist_ok=True, parents=True)
        if read_content(clone) != set(files):
            raise Problem("content")
        # 只移出已验证的正文和资源，恢复副本不携带 Git 历史或环境变量。
        target.mkdir(mode=0o700)
        (clone / "server").rename(target / "server")
    print(f"已核验并恢复 {len(files)} 个文件")


def backup(root, branch, status, upload):
    mode = "backup" if upload else "verify"
    state = {"mode": mode, "state": "failed"}
    try:
        previous = json.loads(status.read_text("utf-8"))
        for key in ("last_verified_at", "last_backup_at", "commit_at"):
            if isinstance(previous, dict) and isinstance(previous.get(key), str):
                state[key] = previous[key]
    except (OSError, ValueError):
        pass
    for attempt in range(1, ATTEMPTS + 1):
        state["attempts"] = attempt
        try:
            state.pop("pending", None)
            perform(root, branch, upload, state)
            state.update(state="verified", reason="ok")
            break
        except Problem as exc:
            reason = str(exc)
            state["reason"] = reason
            state["state"] = "pending" if reason in {"changes", "unpushed"} else "failed"
            if reason not in {"remote", "push", "mismatch", "changes"} or attempt == ATTEMPTS or (
                not upload and reason == "changes"
            ):
                break
            time.sleep(2 ** (attempt - 1))
    state["checked_at"] = current_time()
    temp = status.with_name(f"{status.name}.{os.getpid()}.tmp")
    try:
        temp.write_text(json.dumps(state), encoding="utf-8")
        temp.replace(status)
    finally:
        if temp.exists():
            temp.unlink()
    print(f"Content {mode}: {state['state']} ({state['reason']}), attempts={state['attempts']}")
    if state.get("pending"):
        print("Pending categories:", ", ".join(sorted(state["pending"])))
    return 0 if state["state"] == "verified" else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["backup", "verify", "restore"])
    parser.add_argument("repo", type=Path)
    parser.add_argument("--branch", choices=["main", "master"], default="main")
    parser.add_argument("--state", type=Path, default=Path("/root/blog/.siabao-ops/backup.json"))
    parser.add_argument("--target", type=Path)
    args = parser.parse_args()
    root = args.repo.resolve()
    if args.mode == "restore":
        target = args.target.parent.resolve() / args.target.name if args.target else None
        restore(root, args.branch, target)
        return 0
    status = args.state.resolve()
    if root == status.parent or root in status.parents:
        raise Problem("state")
    status.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # 生产主机的部署核验与既有备份任务共用锁，避免覆盖正在生成的回执。
    with status.with_suffix(".lock").open("ab") as handle:
        if os.name == "posix":
            import fcntl
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise Problem("busy") from exc
        return backup(root, args.branch, status, args.mode == "backup")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Problem as problem:
        print(f"备份操作未完成 ({problem})", file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError):
        print("备份目录或元数据异常", file=sys.stderr)
        sys.exit(1)
