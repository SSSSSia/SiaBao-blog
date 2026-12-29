"""在受限的 JS 环境中运行前端编译器。文章仅作为字符串入参，产物经白名单清理后才能写入 HTML。"""
import json
import logging
import re
from datetime import UTC, datetime
from functools import lru_cache
from html import escape, unescape
from pathlib import Path

import nh3
import quickjs

from app.core.config import get_settings

logger = logging.getLogger(__name__)
SITE = "SiaBao's Blog"
ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "templates" if (ROOT / "templates").exists() else ROOT.parent / "react-ui" / "dist"
TITLE = f"<title>{SITE}</title>"
CONTAINER = '<div id="root"></div>'


def site_url() -> str:
    domain = get_settings().domain.strip().lower().removeprefix("www.") or "siabao.top"
    if not re.fullmatch(r"[\w.-]+", domain):
        raise ValueError("DOMAIN 应为站点域名")
    return f"https://www.{domain}"


def utc(value: str) -> datetime:
    result = datetime.fromisoformat(value)
    return (result.replace(tzinfo=UTC) if result.tzinfo is None else result.astimezone(UTC))


def timestamp(value: str) -> str:
    return utc(value).isoformat(timespec="seconds").replace("+00:00", "Z")


@lru_cache(maxsize=1)
def assets() -> tuple[str, str]:
    # 模板与脚本由同一次 CI 构建产生，部署重启后使用新的静态资源指纹。
    template = (DIST / "index.html").read_text(encoding="utf-8")
    compiler = (DIST / "_server/markdown.js").read_text(encoding="utf-8")
    if template.count(TITLE) != 1 or template.count(CONTAINER) != 1:
        raise ValueError("前端入口缺少标题或挂载点")
    return template, compiler


def _markdown(source: str, compiler: str) -> str:
    try:
        context = quickjs.Context()
        context.set_memory_limit(48 * 1024 * 1024)
        context.set_time_limit(2)
        context.eval(compiler)
        raw = context.eval("Publication.render")(source)
    except (quickjs.JSException, MemoryError, ValueError):
        logger.warning("正文预渲染失败，已保留转义后的原文")
        return "<pre>" + escape(source) + "</pre>"
    return nh3.clean(
        raw,
        tags=nh3.ALLOWED_TAGS - {"article", "nav", "header", "footer", "aside"},
        attributes={
            "*": {"title"},
            "a": {"href"},
            "img": {"src", "alt", "loading"},
            "ol": {"start"},
            "td": {"colspan", "rowspan"},
            "th": {"colspan", "rowspan"},
            **{f"h{i}": {"id"} for i in range(1, 7)},
        },
        url_schemes={"https", "http", "mailto"},
    )


def _text(html: str) -> str:
    return " ".join(unescape(re.sub(r"<[^>]+>", " ", html)).split())


def _safe_json(value: dict) -> str:
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            .replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026"))


def _head(row: dict, description: str, base: str) -> str:
    title = row["title"]
    url = base + row["public_path"]
    published = timestamp(row.get("published_at") or row["created_at"])
    updated = timestamp(row["updated_at"])
    image = base + "/social-preview.png"
    data = {
        "@context": "https://schema.org", "@type": "BlogPosting",
        "url": url, "mainEntityOfPage": url, "headline": title, "description": description,
        "inLanguage": "zh-CN", "image": image,
        "author": {"@type": "Person", "name": "SiaBao", "url": base + "/about"},
        "datePublished": published, "dateModified": updated,
        "articleSection": row.get("category"), "keywords": row.get("tags") or [],
    }
    properties = {
        "og:type": "article", "og:locale": "zh_CN", "og:site_name": SITE,
        "og:title": title, "og:description": description, "og:url": url,
        "og:image": image, "og:image:alt": SITE, "og:image:width": "1200", "og:image:height": "630",
        "article:published_time": published, "article:modified_time": updated,
    }
    head = [
        f"<title>{escape(title)} · {SITE}</title>",
        f'<link data-public rel="canonical" href="{escape(url)}">',
        f'<meta data-public name="description" content="{escape(description)}">',
        '<meta data-public name="twitter:card" content="summary_large_image">',
        *(f'<meta data-public property="{key}" content="{escape(value)}">' for key, value in properties.items()),
        *(f'<meta data-public property="article:tag" content="{escape(tag)}">' for tag in data["keywords"]),
        f'<script data-public type="application/ld+json">{_safe_json(data)}</script>',
        '<link data-public rel="stylesheet" href="/publication.css">',
    ]
    return "\n    ".join(head)


def render_page(row: dict, content: str, base: str) -> tuple[str, str]:
    template, compiler = assets()
    body = _markdown(content, compiler)
    title = escape(row["title"])
    # 与交互阅读页一样，首个同名一级标题合并到页标题，并保留对应锚点。
    first = re.match(r'^\s*(<h1(?: [^>]*)?>(.*?)</h1>)', body, re.S)
    if first and _text(first[2]) == row["title"].strip():
        heading, body = first[1], body[first.end():]
    else:
        heading = f"<h1>{title}</h1>"
    summary = (" ".join((row.get("excerpt") or "").split()) or _text(body) or row["title"])[:200]
    published = timestamp(row.get("published_at") or row["created_at"])
    article = (
        f'<div id="root" data-article-id="{escape(row["id"])}" data-article-path="{escape(row["public_path"])}">'
        '<main id="public-reader"><nav><a href="/">SiaBao</a><a href="/rss.xml">RSS 订阅</a></nav>'
        f'<article>{heading}<p class="published"><time datetime="{published}">{published[:10]}</time>'
        f' · {escape(row.get("category") or "未分类")}</p>{body}</article>'
        '<footer><a href="/articles">全部文章</a></footer></main></div>'
    )
    # 先拆分模板再插入内容，用户的标题和正文不参与模板替换。
    before, after = template.split(CONTAINER)
    return before.replace(TITLE, _head(row, summary, base)) + article + after, summary
