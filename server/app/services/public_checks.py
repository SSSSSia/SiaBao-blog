"""审核站点固定的公开读取路径。既用于后台，也可在 CI 上从站点外部执行。"""
import asyncio
import math
import re
import ssl
from datetime import UTC, datetime
from html import escape
from urllib.parse import quote, urlsplit

import httpx


def check(key, state, detail):
    return {"key": key, "state": state, "detail": detail}


async def certificate_expiry(host):
    context = ssl.create_default_context()
    _, writer = await asyncio.open_connection(host, 443, ssl=context, server_hostname=host)
    try:
        cert = writer.get_extra_info("ssl_object").getpeercert()
        return datetime.fromtimestamp(ssl.cert_time_to_seconds(cert["notAfter"]), UTC)
    finally:
        writer.close()


async def _certificate(host):
    try:
        async with asyncio.timeout(4):
            expiry = await certificate_expiry(host)
        days = math.floor((expiry - datetime.now(UTC)).total_seconds() / 86400)
        level = "error" if days <= 7 else "warning" if days <= 21 else "ok"
        return check("certificate", level, f"剩余 {days} 天，{expiry:%Y-%m-%d} 到期")
    except (OSError, TimeoutError, KeyError, ValueError, AttributeError):
        return check("certificate", "error", "无法验证站点证书或有效期")


async def _get(client, path, limit):
    async with asyncio.timeout(4):
        async with client.stream("GET", path) as response:
            if response.status_code != 200:
                raise ValueError("http")
            body = bytearray()
            async for chunk in response.aiter_bytes(chunk_size=16384):
                body.extend(chunk)
                if len(body) >= limit:
                    break
            return body.decode("utf-8", "replace"), response.headers.get("content-type", "").lower()


ERRORS = (OSError, TimeoutError, ValueError, httpx.HTTPError)


async def _entry(client):
    try:
        page, mime = await _get(client, "/", 128 * 1024)
        if "text/html" not in mime or not page.strip():
            raise ValueError("html")
        home = check("https", "ok", "首页通过 HTTPS 返回正常")
    except ERRORS:
        return [check("https", "error", "首页连接失败或响应异常"),
                check("script", "unknown", "首页不可用，无法定位入口脚本")]
    match = re.search(r'<script\b[^>]*\bsrc=["\'](/assets/index-[\w-]+\.js)["\']', page)
    if not match:
        return [home, check("script", "error", "未找到本站构建的入口脚本")]
    try:
        script, mime = await _get(client, match[1], 32768)
        if "javascript" not in mime or not script.strip() or script.lstrip().startswith("<"):
            raise ValueError("script")
        return [home, check("script", "ok", "首页引用的脚本可加载")]
    except ERRORS:
        return [home, check("script", "error", "脚本加载失败或返回了错误内容")]


async def _articles(client, known):
    import json

    try:
        body, mime = await _get(client, "/api/articles?status=published&page_size=1", 512 * 1024)
        payload = json.loads(body)
        data = payload["data"]
        total = int(data["total"])
        rows = data["articles"]
        if "application/json" not in mime or str(payload["code"]) != "200" or not isinstance(rows, list):
            raise ValueError("json")
        if total == 0 and not rows:
            listing = check("articles", "warning", "尚无可读的公开文章")
        else:
            row = rows[0]
            candidate = row["id"]
            if total < 1 or row["status"] != "published" or not valid_id(candidate):
                raise ValueError("list")
            known = known or candidate
            listing = check("articles", "ok", f"公开列表可用，共 {total} 篇")
    except (*ERRORS, KeyError, IndexError, TypeError, OverflowError):
        listing = check("articles", "error", "文章列表不可用或格式异常")
    if not valid_id(known):
        return [listing, check("article", "unknown", "没有可供核验的正文")]
    try:
        page, mime = await _get(client, "/articles/" + quote(known, safe=""), 1024 * 1024)
        article = page.partition('<main id="public-reader">')[2].partition("<article>")[2]
        content = article.partition('<p class="published">')[2].partition("</p>")[2].partition("</article>")[0]
        if ("text/html" not in mime or f'data-article-id="{escape(known)}"' not in page
                or "<h1" not in article or not content.strip()):
            raise ValueError("body")
        return [listing, check("article", "ok", "文章标识、标题与预渲染正文可读")]
    except ERRORS:
        return [listing, check("article", "error", "文章无法访问、标识不符或正文为空")]


def valid_id(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[\w-]{1,128}", value))


async def inspect_site(origin, known=None, *, transport=None):
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.path not in ("", "/"):
        raise ValueError("站点地址异常")
    async with httpx.AsyncClient(base_url=origin, follow_redirects=False, trust_env=False,
                                 transport=transport, timeout=3.5,
                                 headers={"User-Agent": "SiaBao-Status/1", "Accept-Encoding": "identity"}) as client:
        entry, articles, certificate = await asyncio.gather(
            _entry(client), _articles(client, known), _certificate(parsed.hostname),
        )
    return [*entry, *articles, certificate]


if __name__ == "__main__":
    rows = asyncio.run(inspect_site("https://www.siabao.top"))
    for row in rows:
        print("Public check", row["key"], row["state"])
    if any(row["state"] == "error" for row in rows):
        raise SystemExit(1)
