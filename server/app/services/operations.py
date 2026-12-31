"""后台运行监测。仅从站点配置和本机挂载读取目标，不接受用户提供的地址。"""
import asyncio
import json
import logging
import os
import shutil
import time
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

from app.services import file_repository as repo
from app.services.article_page import site_url
from app.services.public_checks import check, inspect_site

logger = logging.getLogger(__name__)
INTERVAL = 15 * 60
ZONE = timezone(timedelta(hours=8))


def _disk_risk(space):
    # 大容量卷按占用率、小容量卷按可用空间都可能先触发告警，先比较级别再挑展示项。
    free = space.free / 2**30
    used = (1 - space.free / space.total) * 100
    level = 2 if used >= 95 or free < 0.25 else 1 if used >= 85 or free < 1 else 0
    return level, used, -free


def disk_status():
    try:
        paths = [repo.DATA_DIR, repo.DATA_DIR.parent / "public"]
        if metrics := os.getenv("BLOG_METRICS_DIR"):
            paths.append(Path(metrics))
        usage = [shutil.disk_usage(path) for path in paths if path == repo.DATA_DIR or path.is_dir()]
        level, used, negative_free = max(_disk_risk(space) for space in usage)
        state = ("ok", "warning", "error")[level]
        return check("disk", state, f"已使用 {used:.1f}%，剩余 {-negative_free:.1f} GiB")
    except (OSError, ZeroDivisionError, ValueError):
        return check("disk", "error", "无法读取存储空间")


def _timestamp(value):
    moment = datetime.fromisoformat(value)
    if moment.tzinfo is None or moment > datetime.now(UTC) + timedelta(minutes=5):
        raise ValueError("time")
    return moment


BACKUP_MESSAGES = {
    "repository": "未识别到私有内容仓库，请核对路径和远端设置",
    "remote": "无法读取备份远端，请检查 GitHub 连接和访问权限",
    "push": "推送未成功，请检查远端写入权限后重试",
    "scope": "存在备份范围外的文件，请检查本地提交或文件类型",
    "ignored": "部分内容被 Git 忽略，请核对忽略规则",
    "staged": "已有暂存更改，未自动提交。请先在服务器核对暂存区",
    "diverged": "远端分支与服务器不一致，请先核对两端提交",
    "content": "内容文件或索引异常，请核对文章和资源",
    "branch": "备份分支不匹配",
    "prepare": "无法登记新增文件，请检查仓库权限和 Git 版本",
    "commit": "本地提交失败，请检查 Git 钩子、签名、权限和磁盘空间",
    "mismatch": "远端提交与本地不一致，请重新核验",
    "git": "仓库操作失败，请检查 Git 配置和索引状态",
}
BACKUP_GROUPS = {"posts": "文章与版本", "media": "图片", "settings": "站点与专栏",
                 "comments": "评论", "counters": "浏览与点赞", "outside": "范围外"}


def _staged_detail(raw):
    counts = raw.get("staged") or {}
    if not counts:
        return ""
    details = []
    for values, labels in ((counts, BACKUP_GROUPS), (raw, {
        "staged_deletions": "删除", "modified_after_stage": "暂存后又修改", "conflicts": "冲突",
    })):
        for key, label in labels.items():
            count = values.get(key)
            if type(count) is int and count > 0:
                details.append(f"{label} {count}")
    if raw.get("identity_fallback") is True:
        details.append("未配置提交身份")
    return "、".join(details)


def backup_status():
    path = os.getenv("BLOG_BACKUP_STATUS")
    if not path or not Path(path).is_file():
        return check("backup", "unknown", "尚无核验回执，无法确认最近一次备份")
    try:
        raw = json.loads(Path(path).read_text("utf-8"))
        now = datetime.now(UTC)
        checked = _timestamp(raw["checked_at"])
        previous = raw.get("last_verified_at")
        suffix = f" · 上次通过 {_timestamp(previous).astimezone(ZONE):%m-%d %H:%M}" if previous else ""
        staged = _staged_detail(raw)
        if staged and raw["state"] in ("pending", "failed") and raw.get("reason") in ("changes", "staged", None):
            return check("backup", "error", "暂存区待核对 · " + staged + "。自动提交已暂停，仍可下载 ZIP。" + suffix)
        if raw["state"] == "failed":
            reason = BACKUP_MESSAGES.get(raw.get("reason"), "远端核验失败")
            return check("backup", "error", reason + suffix)
        if raw["state"] == "pending":
            reason = "有提交尚未推送" if raw.get("reason") == "unpushed" else "有待备份的本地变更"
            pending = raw.get("pending", {})
            groups = [name for key, name in BACKUP_GROUPS.items() if pending.get(key)]
            if groups:
                reason = "待备份 · " + "、".join(groups)
            return check("backup", "warning", reason + f" · {checked.astimezone(ZONE):%m-%d %H:%M} 核验" + suffix)
        if raw["state"] != "verified" or not previous:
            raise ValueError("state")
        latest = _timestamp(previous)
        if now - min(checked, latest) > timedelta(hours=36):
            return check("backup", "warning", "超过 36 小时未核验" + suffix)
        if raw.get("last_backup_at"):
            backup = _timestamp(raw["last_backup_at"])
            if now - backup > timedelta(hours=36):
                return check("backup", "warning", f"远端一致，上次备份任务完成于 {backup.astimezone(ZONE):%m-%d %H:%M}")
        if raw.get("mode") == "verify" and not raw.get("last_backup_at"):
            return check("backup", "warning", "远端提交一致，尚无备份任务回执" + suffix)
        return check("backup", "ok", f"远端一致 · {latest.astimezone(ZONE):%m-%d %H:%M} 已核验")
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return check("backup", "error", "备份回执损坏或时间异常")


async def run_checks():
    index_failed = False
    try:
        async with repo._index_lock:
            # 稳定选择一篇有正文的公开文章。下线后自动换用其他文章。
            public = repo.public_index()
            known = min(public, key=lambda k: (str(public[k].get("created_at") or ""), k), default=None)
    except (repo.ArticleIndexError, OSError, TypeError):
        known = None
        index_failed = True
    try:
        online = await inspect_site(site_url(), known)
    except (OSError, ValueError):
        online = [check(key, "unknown", "无法读取站点配置或启动检测") for key in (
            "https", "script", "articles", "article", "certificate",
        )]
    if index_failed:
        online = [check("articles", "error", "服务器文章索引异常，请检查并恢复")
                  if row["key"] == "articles" else row for row in online]
    return [*online, disk_status(), backup_status()]


class Monitor:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.updated = 0.0
        self.snapshot = None

    async def read(self, refresh=False):
        started = time.monotonic()
        async with self.lock:
            if self.snapshot and (started < self.updated or (not refresh and started - self.updated < INTERVAL)):
                return self.snapshot
            checks = await run_checks()
            failed = {row["key"] for row in (self.snapshot or {}).get("checks", []) if row["state"] != "ok"}
            self.snapshot = {
                "checked_at": datetime.now(UTC).isoformat(),
                "checks": checks,
                "recovered": [row["key"] for row in checks if row["state"] == "ok" and row["key"] in failed],
            }
            self.updated = time.monotonic()
            return self.snapshot

    async def run(self):
        # 等待容器和网关就绪，检查失败不能影响应用启动和公开健康端点。
        await asyncio.sleep(30)
        while True:
            try:
                await self.read()
            except (OSError, ValueError, RuntimeError, TypeError, KeyError):
                logger.warning("站点运行检查未完成")
            await asyncio.sleep(INTERVAL)


monitor = Monitor()

if __name__ == "__main__":
    # 发布日志只写检查项与状态，不输出文章、目录或备份的内部信息。
    for item in asyncio.run(run_checks()):
        print("Server check", item["key"], item["state"])
