"""从已发布 Markdown 的站内链接生成文章双向引用。"""
import asyncio
import re
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from markdown_it import MarkdownIt

from app.core import APIException
from app.core.config import get_settings
from app.services import file_repository as repo
from app.services.series_service import public_articles

_parser = MarkdownIt("commonmark").enable(["table", "strikethrough"])


def _target(href: str, source_id: str, domain: str) -> str | None:
    """与浏览器一致地解析相对链接，忽略查询参数和章节锚点。"""
    try:
        url = urlsplit(urljoin(f"https://{domain}/articles/{source_id}", href))
        if url.scheme not in ("https", "http") or url.username is not None:
            return None
        if url.hostname not in (domain, f"www.{domain}"):
            return None
        if url.port not in (None, 443 if url.scheme == "https" else 80):
            return None
    except ValueError:
        return None
    path = unquote(url.path).rstrip("/")
    if not path.startswith("/articles/"):
        return None
    key = path.removeprefix("/articles/")
    return key if key and "/" not in key and key != source_id else None


class _ArticleLinks(HTMLParser):
    """只提取实际链接和 GFM 支持的裸网址，不把图片、代码和链接文字再次解析。"""

    _skip = {"code", "pre", "script", "style", "a"}
    _url = re.compile(r"(?<![\w./])(?:https?://|www\.)[^\s<>]+", re.IGNORECASE)

    def __init__(self, article_id: str, domain: str):
        super().__init__()
        self.article_id = article_id
        self.domain = domain
        self.depth = 0
        self.links = {}

    def add(self, href: str):
        key = _target(href, self.article_id, self.domain)
        if key:
            self.links[key] = None

    def handle_starttag(self, tag, attrs):
        if tag == "a" and not self.depth:
            self.add(dict(attrs).get("href") or "")
        if tag in self._skip:
            self.depth += 1

    def handle_endtag(self, tag):
        if tag in self._skip:
            self.depth = max(0, self.depth - 1)

    def handle_data(self, data):
        if not self.depth:
            for match in self._url.finditer(data):
                href = match.group().rstrip(".,!?:;)。，！？；）")
                self.add("https://" + href if href.lower().startswith("www.") else href)


@lru_cache(maxsize=512)
def _outbound(path: Path, version: tuple, domain: str) -> tuple[str, ...]:
    """缓存每个文件版本的目标 ID，保留首次出现顺序，不缓存正文或公开状态。"""
    body = repo._frontmatter_load_file(path).content
    scanner = _ArticleLinks(path.stem, domain)
    scanner.feed(_parser.render(body))
    scanner.close()
    return tuple(scanner.links)


def _collect(article_id: str, articles: dict) -> dict:
    domain = get_settings().domain.strip().lower().removeprefix("www.") or "siabao.top"
    outgoing, incoming = [], []
    for key, article in articles.items():
        path = repo.POSTS_DIR / f"{key}.md"
        try:
            stat = path.stat()
            version = (article.updated_at, stat.st_mtime_ns, stat.st_size, stat.st_ino)
            targets = _outbound(path, version, domain)
        except (OSError, ValueError, AssertionError):
            # 单篇正文丢失或 HTML 声明损坏不能阻止其它文章返回引用。
            continue
        if key == article_id:
            outgoing = [articles[target] for target in targets if target in articles]
        elif article_id in targets:
            incoming.append(article)
    return {"outgoing": outgoing, "incoming": incoming}


async def get_article_links(article_id: str) -> dict:
    async with repo._index_lock:
        articles = public_articles()
        if article_id not in articles:
            raise APIException("文章不存在", status_code=404)
        # 首次扫描期间让出事件循环。持有与文章写入相同的锁，防止索引与正文版本交错。
        return await asyncio.to_thread(_collect, article_id, articles)
