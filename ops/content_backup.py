#!/usr/bin/env python3
"""私有内容仓库备份、远端核验及隔离恢复。只使用 Python 标准库和 Git。"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

# 宿主机只安装了 Python 和 Git，直接按脚本路径加载共享模块，不导入应用。
_spec = importlib.util.spec_from_file_location(
    "backup_scope", Path(__file__).resolve().parents[1] / "server/app/services/backup_scope.py"
)
_scope = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_scope)
CONTENT, FILES, FOLDERS = _scope.CONTENT, _scope.FILES, _scope.FOLDERS
Problem, allowed, read_content = _scope.Problem, _scope.allowed, _scope.read_content
require_strings, check_time, check_metadata = _scope.require_strings, _scope.check_time, _scope.check_metadata
ATTEMPTS = 3


def git(root, *args, reason="git", timeout=60, paths=None):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0")
    env.setdefault("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=10")
    try:
        payload = None if paths is None else b"".join(os.fsencode(p) + b"\0" for p in paths)
        result = subprocess.run(["git", "-C", str(root), *args], input=payload,
                                stdin=subprocess.DEVNULL if payload is None else None,
                                capture_output=True, env=env, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise Problem(reason) from exc
    if result.returncode:
        raise Problem(reason)
    return result.stdout.decode("utf-8", errors="strict").rstrip("\n")


def names(root, *args):
    return {item for item in git(root, *args).split("\0") if item}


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


def commit_identity(root):
    # systemd 启动时可能没有交互式用户的 Git 配置。只为这次提交提供机器人身份。
    try:
        for role in ("GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"):
            git(root, "-c", "user.useConfigOnly=true", "var", role, reason="identity")
    except Problem:
        return ("-c", "user.name=SiaBao Backup", "-c", "user.email=backup@siabao.invalid")
    return ()


def inspect_staging(root, state):
    # 不记录文件名、正文、远端地址或 Git 原始错误，部署核验也能发现阻塞。
    staged = names(root, "diff", "--cached", "--no-renames", "--name-only", "-z")
    if not staged:
        return
    deleted = names(root, "diff", "--cached", "--no-renames", "--diff-filter=D", "--name-only", "-z")
    edited = names(root, "diff", "--no-renames", "--name-only", "-z")
    state["staged"] = dict(Counter(category(p) if allowed(p) else "outside" for p in staged))
    state["staged_deletions"] = len(deleted)
    state["modified_after_stage"] = len(edited & staged)
    state["conflicts"] = len(names(root, "diff", "--name-only", "--diff-filter=U", "-z"))
    state["identity_fallback"] = bool(commit_identity(root))


def commit_files(root, files):
    # 新文件先登记意向，不将正文放进暂存区。由 Git 在一次提交中准备临时索引，
    # 即使钩子、签名或提交失败，下一次请求也不会被备份自己留下的暂存内容挡住。
    new = names(root, "ls-files", "-z", "--others", "--exclude-standard", "--", *CONTENT)
    additions = sorted(new.intersection(files))
    specs = ("--pathspec-from-file=-", "--pathspec-file-nul")
    if additions:
        git(root, "--literal-pathspecs", "add", "-N", *specs, paths=additions, reason="prepare")
    if names(root, "diff", "--cached", "--no-renames", "--name-only", "-z"):
        raise Problem("staged")
    git(root, *commit_identity(root), "--literal-pathspecs", "commit", "--only", "-qm",
        "内容备份 " + current_time(), *specs, paths=files, reason="commit")


def perform(root, branch, upload, state):
    check_branch(root, branch)
    tip = remote_tip(root, branch)
    clean_history(root, tip)
    inspect_staging(root, state)
    if upload and state.get("staged"):
        raise Problem("staged")
    files = changes(root)
    if upload and files:
        commit_files(root, files)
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
    if state.get("staged"):
        raise Problem("staged")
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
            for field in ("pending", "staged", "staged_deletions", "modified_after_stage", "conflicts", "identity_fallback"):
                state.pop(field, None)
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


@contextmanager
def backup_lock(status):
    """部署核验、已有任务和仪表盘请求共用同一把非阻塞锁。"""
    status.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with status.with_suffix(".lock").open("ab") as handle:
        if os.name == "posix":
            import fcntl
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise Problem("busy") from exc
        yield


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
    with backup_lock(status):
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
