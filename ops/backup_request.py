#!/usr/bin/env python3
"""由 systemd 为每条本地连接启动一次。容器不能指定命令、路径、远端或分支。"""
from __future__ import annotations

import json
import os
import socket
from pathlib import Path

import content_backup as content

REPO = Path("/root/blog/sia-blog-content")
STATUS = Path("/root/blog/.siabao-ops/backup.json")


def write_receipt(started, state, reason=None):
    path = STATUS.with_name("manual.json")
    temp = path.with_suffix(f".{os.getpid()}.tmp")
    result = {
        "state": state,
        "started_at": started,
        "finished_at": None if state == "running" else content.current_time(),
    }
    if reason:
        result["reason"] = reason
    try:
        temp.write_text(json.dumps(result), encoding="utf-8")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def handle(client):
    client.settimeout(4)
    with client.makefile("rb") as reader:
        request = reader.readline(16)
    if request not in (b"ping\n", b"backup\n"):
        client.sendall(b"invalid\n")
        return
    try:
        content.check_branch(REPO, "main")
        if request == b"ping\n":
            client.sendall(b"ready\n")
            return
        with content.backup_lock(STATUS):
            started = content.current_time()
            write_receipt(started, "running")
            state = "failed"
            reason = None
            try:
                # 接受后即由宿主机独立完成，浏览器无须维持长连接。
                client.sendall(b"accepted\n")
                client.close()
                if content.backup(REPO, "main", STATUS, upload=True) == 0:
                    state = "verified"
                else:
                    report = json.loads(STATUS.read_text("utf-8"))
                    reason = report.get("reason")
                    if report.get("state") == "pending":
                        state = "pending"
            finally:
                write_receipt(started, state, reason)
    except content.Problem as exc:
        if client.fileno() >= 0:
            client.sendall(b"busy\n" if str(exc) == "busy" else b"unavailable\n")


if __name__ == "__main__":
    with socket.socket(fileno=0) as connection:
        handle(connection)
