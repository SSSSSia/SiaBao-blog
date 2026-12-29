"""通过受控路径返回可直接阅读的 HTML 和订阅文件，后台仍由前端 SPA 处理。"""
import logging

from fastapi import APIRouter, Request, Response
from fastapi.responses import HTMLResponse

from app.services.publication import read_publication

router = APIRouter(include_in_schema=False)
logger = logging.getLogger(__name__)
_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
}
_TYPES = {
    "/rss.xml": "application/rss+xml",
    "/sitemap.xml": "application/xml",
    "/robots.txt": "text/plain",
}


@router.api_route("/articles/{key:path}", methods=["GET", "HEAD"])
@router.api_route("/posts/{key:path}", methods=["GET", "HEAD"])
@router.api_route("/rss.xml", methods=["GET", "HEAD"])
@router.api_route("/robots.txt", methods=["GET", "HEAD"])
@router.api_route("/sitemap.xml", methods=["GET", "HEAD"])
async def published_content(request: Request) -> Response:
    path = request.scope["path"].rstrip("/")
    try:
        data = await read_publication(path)
    except Exception:
        logger.exception("读取公开内容失败")
        return Response("内容暂不可用", 503, media_type="text/plain", headers=_HEADERS)
    if data is None:
        return HTMLResponse(
            '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta name="robots" content="noindex"><title>文章不存在 · SiaBao</title>'
            '<link rel="stylesheet" href="/publication.css"></head>'
            '<body><main id="public-reader"><nav><a href="/">SiaBao</a></nav><p>404</p>'
            '<h1>文章不存在或已下线</h1><a href="/articles">返回文章列表</a></main></body></html>',
            status_code=404, headers=_HEADERS,
        )
    return Response(data, media_type=_TYPES.get(path, "text/html"), headers=_HEADERS)
