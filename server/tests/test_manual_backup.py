"""手动备份的请求权限、回执和宿主机通信，均只用临时文件。"""
import asyncio
import json
import os
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI

from app.api import manual_backup
from app.api.deps import get_admin_user, get_current_user

URL = "/api/operations/backup"


@pytest.fixture
def service(monkeypatch, tmp_path):
    monkeypatch.setenv("BLOG_BACKUP_STATUS", str(tmp_path / "backup.json"))
    app = FastAPI()
    app.include_router(manual_backup.router)
    return app


def client(service):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=service), base_url="http://test")


async def test_only_admin_with_explicit_confirmation(service, monkeypatch):
    def unexpected(*args):
        pytest.fail("只读和未确认操作都不能触发上传")

    monkeypatch.setattr(manual_backup, "request_sync", unexpected)
    async with client(service) as http:
        assert (await http.get(URL)).status_code == 401
        assert (await http.post(URL, json={"confirm": True})).status_code == 401
        service.dependency_overrides[get_current_user] = lambda: {"sub": "reader"}
        assert (await http.post(URL, json={"confirm": True})).status_code == 403
        service.dependency_overrides[get_admin_user] = lambda: {}
        for body in [{}, {"confirm": False}, {"confirm": 1}, {"confirm": "true"},
                     {"confirm": True, "repo": "/data"}]:
            assert (await http.post(URL, json=body)).status_code == 422
        result = await http.get(URL)
        assert result.json()["data"]["configured"] is False
        assert "no-store" in result.headers["cache-control"]


async def test_unconfigured_cannot_claim_success(service):
    service.dependency_overrides[get_admin_user] = lambda: {}
    async with client(service) as http:
        assert (await http.post(URL, json={"confirm": True})).status_code == 503


async def test_receipt_is_sanitized_and_interrupted_task_is_not_stuck(service, tmp_path):
    service.dependency_overrides[get_admin_user] = lambda: {}
    record = tmp_path / "manual.json"
    now = datetime.now(UTC)
    async with client(service) as http:
        for state in ["verified", "pending", "failed", "running"]:
            record.write_text(json.dumps({
                "started_at": (now - timedelta(minutes=1)).isoformat(), "state": state,
                "finished_at": None if state == "running" else now.isoformat(),
                "reason": "sensitive private data",
            }))
            result = (await http.get(URL)).json()["data"]
            assert result["state"] == state
            assert "sensitive" not in str(result)
        record.write_text(json.dumps({"started_at": (now-timedelta(hours=2)).isoformat(), "state": "running"}))
        assert (await http.get(URL)).json()["data"]["state"] == "failed"
        record.write_text("malformed")
        assert (await http.get(URL)).json()["data"]["state"] == "failed"


async def test_manual_job_retains_its_own_known_reason(service, tmp_path):
    service.dependency_overrides[get_admin_user] = lambda: {}
    now = datetime.now(UTC).isoformat()
    (tmp_path / "manual.json").write_text(json.dumps({
        "state": "failed", "started_at": now, "finished_at": now, "reason": "commit",
    }))
    (tmp_path / "backup.json").write_text(json.dumps({"mode": "verify", "state": "verified"}))
    async with client(service) as http:
        data = (await http.get(URL)).json()["data"]
        assert "本地提交" in data["detail"]


@pytest.mark.skipif(os.name != "posix", reason="生产 Linux 套接字")
async def test_start_only_fixed_request_and_reject_duplicate(service, tmp_path):
    received = []
    service.dependency_overrides[get_admin_user] = lambda: {}

    async def respond(reader, writer):
        received.append(await reader.readline())
        if len(received) == 1:
            (tmp_path / "manual.json").write_text(json.dumps({
                "state": "running", "started_at": datetime.now(UTC).isoformat(),
            }))
            writer.write(b"accepted\n")
        else:
            writer.write(b"busy\n")
        await writer.drain()
        writer.close()

    async with await asyncio.start_unix_server(respond, path=str(tmp_path / "backup.sock")):
        async with client(service) as http:
            assert (await http.get(URL)).json()["data"]["configured"] is True
            assert not received
            result = await http.post(URL, json={"confirm": True})
            assert result.status_code == 202
            assert result.json()["data"]["state"] == "running"
            assert (await http.post(URL, json={"confirm": True})).status_code == 409
            assert received == [b"backup\n", b"backup\n"]
