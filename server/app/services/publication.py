"""增量生成公开页和订阅。产物只在进程私有临时目录内存放，绝不从上传目录对外直出。"""
import asyncio
import logging
import re
from dataclasses import dataclass
from email.utils import format_datetime
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.parse import quote, unquote
from xml.etree import ElementTree as ET

from app.services import file_repository as repo
from app.services.article_page import SITE, render_page, site_url, timestamp, utc

logger = logging.getLogger(__name__)


@dataclass
class Page:
    row: dict
    version: tuple
    file: Path
    summary: str


def _xml(root: ET.Element) -> bytes:
    # 旧文中的控制字符在 XML 1.0 中非法，不能使整份订阅解析失败。
    text = ET.tostring(root, encoding="unicode", xml_declaration=True)
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text).encode("utf-8")


def _indexes(pages: dict[str, Page], base: str) -> dict[str, bytes]:
    sitemap = ET.Element("urlset", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
    for path in ("/", "/articles", "/series", "/about", "/projects", "/explore"):
        ET.SubElement(ET.SubElement(sitemap, "url"), "loc").text = base + path
    rss = ET.Element("rss", {"version": "2.0", "xmlns:atom": "http://www.w3.org/2005/Atom"})
    channel = ET.SubElement(rss, "channel")
    ET.SubElement(channel, "title").text = SITE
    ET.SubElement(channel, "link").text = base + "/"
    ET.SubElement(channel, "description").text = "SiaBao 的技术笔记与生活记录"
    ET.SubElement(channel, "language").text = "zh-CN"
    ET.SubElement(channel, "atom:link", href=base + "/rss.xml", rel="self", type="application/rss+xml")
    if pages:
        last = max(utc(page.row["updated_at"]) for page in pages.values())
        ET.SubElement(channel, "lastBuildDate").text = format_datetime(last, usegmt=True)

    def published(page):
        return utc(page.row.get("published_at") or page.row["created_at"])

    for page in sorted(pages.values(), key=published, reverse=True):
        row = page.row
        link = base + row["public_path"]
        url = ET.SubElement(sitemap, "url")
        ET.SubElement(url, "loc").text = link
        ET.SubElement(url, "lastmod").text = timestamp(row["updated_at"])
        item = ET.SubElement(channel, "item")
        ET.SubElement(item, "title").text = row["title"]
        ET.SubElement(item, "link").text = link
        ET.SubElement(item, "guid", isPermaLink="true").text = base + "/articles/" + quote(row["id"], safe="")
        ET.SubElement(item, "pubDate").text = format_datetime(published(page), usegmt=True)
        ET.SubElement(item, "description").text = page.summary
        ET.SubElement(item, "category").text = row.get("category") or "未分类"
    return {
        "/rss.xml": _xml(rss),
        "/sitemap.xml": _xml(sitemap),
        "/robots.txt": (
            f"User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: {base}/sitemap.xml\n"
        ).encode(),
    }


def _version(path: Path) -> tuple:
    try:
        stat = path.stat(follow_symlinks=False)
    except FileNotFoundError:
        return path, None
    return path, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size, stat.st_ino, stat.st_mode


class Publication:
    def __init__(self):
        self.directory = TemporaryDirectory(prefix="siabao-pages-")
        self.pages: dict[str, Page] = {}
        self.paths: dict[str, Page] = {}
        self.version = None
        self.indexes: dict[str, bytes] = {}
        self.base = ""

    def sync(self, request_path: str | None) -> bytes | None:
        base = site_url()
        version = (_version(repo.INDEX_FILE), _version(repo.POSTS_DIR))
        page = self.paths.get(request_path)
        if (page and self.base == base and self.version == version
                and page.version == _version(repo.POSTS_DIR / f"{page.row['id']}.md") and page.file.exists()):
            return page.file.read_bytes()

        pages = {}
        # 即使手动恢复备份、更换数据卷或另一进程下线文章，也不能继续提供旧正文。
        for key, row in repo.public_index().items():
            source = repo.POSTS_DIR / f"{key}.md"
            source_version = _version(source)
            prior = self.pages.get(key)
            if (prior and self.base == base and prior.row == row
                    and prior.version == source_version and prior.file.exists()):
                pages[key] = prior
                continue
            content = repo._frontmatter_load_file(source).content
            html, summary = render_page(row, content, base)
            with NamedTemporaryFile(dir=self.directory.name, suffix=".html", delete=False) as output:
                output.write(html.encode("utf-8"))
                pages[key] = Page(row, source_version, Path(output.name), summary)

        if self.base != base or pages != self.pages:
            indexes = _indexes(pages, base)
            paths = {"/articles/" + key: page for key, page in pages.items()}
            paths.update({unquote(page.row["public_path"]): page for page in pages.values()})
            # 所有内容就绪后才切换映射。旧页面和之前生成失败的临时文件一并清理。
            self.base, self.pages, self.paths, self.indexes = base, pages, paths, indexes
            active = {page.file for page in pages.values()}
            for file in Path(self.directory.name).glob("*.html"):
                if file not in active:
                    file.unlink(missing_ok=True)
        self.version = version
        if request_path in self.paths:
            return self.paths[request_path].file.read_bytes()
        return self.indexes.get(request_path)


_publication = Publication()


async def read_publication(path: str | None = None) -> bytes | None:
    # 与文章保存共用锁，保证读取索引到切换静态页之间没有发布操作穿插。
    async with repo._index_lock:
        task = asyncio.create_task(asyncio.to_thread(_publication.sync, path))
        try:
            return await asyncio.shield(task)
        except asyncio.CancelledError:
            await task
            raise


async def refresh_publication() -> None:
    try:
        await read_publication()
    except Exception:
        # 已落盘的写入仍然成功，读者请求会重新验证、重试生成，失败时绝不退回旧快照。
        logger.exception("公开页生成失败，下一次访问将重新生成")
