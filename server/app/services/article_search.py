"""把搜索命中转成纯文本片段，保持 Markdown 章节顺序，不生成高亮 HTML。"""
from dataclasses import dataclass
from html import escape
from html.parser import HTMLParser

from markdown_it import MarkdownIt

_markdown = MarkdownIt("commonmark").enable(["table", "strikethrough"])
_MAX_EXCERPT = 180


@dataclass(frozen=True, slots=True)
class SearchMatch:
    excerpt: str
    heading: str | None = None
    heading_index: int | None = None


class _VisibleText(HTMLParser):
    """保留正文内嵌 HTML 的可见文字，忽略属性、注释、脚本及样式。"""

    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = False

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden = True
        elif tag in ("br", "div", "p", "li", "td"):
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = False

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def _text_only(value: str) -> str:
    if "<" not in value:
        return value
    parser = _VisibleText()
    try:
        parser.feed(value)
        parser.close()
    except (AssertionError, ValueError):
        # Python 部分版本遇到破损的 HTML 声明会在内部抛出断言。
        return ""
    return "".join(parser.parts)


def _excerpt(value: str, needle: str) -> str | None:
    text = " ".join(value.split())
    offset = text.lower().find(needle)
    if offset < 0:
        return None
    if len(text) <= _MAX_EXCERPT:
        return text
    width = _MAX_EXCERPT - 2
    start = min(max(0, offset - max(0, (width - len(needle)) // 2)), len(text) - width)
    end = start + width
    return ("…" if start else "") + text[start:end] + ("…" if end < len(text) else "")


def match_metadata(article: dict, needle: str) -> SearchMatch | None:
    fields = (article["title"], article.get("excerpt") or "", *article["tags"])
    for field in fields:
        if excerpt := _excerpt(_text_only(field), needle):
            return SearchMatch(excerpt)
    return None


def match_markdown(content: str, needle: str) -> SearchMatch | None:
    # 仅用最长连续片段预筛，允许短语跨越换行、多个空格和强调标记。
    if max(needle.split(), key=len) not in content.lower():
        return None
    heading = None
    index = -1
    in_heading = False
    for token in _markdown.parse(content):
        if token.type == "heading_open":
            index += 1
            in_heading = True
            continue
        if token.type == "heading_close":
            in_heading = False
            continue
        if token.type == "inline":
            children = token.children or []
            has_html = any(child.type == "html_inline" for child in children)
            parts = []
            for child in children:
                value = " " if child.type in ("softbreak", "hardbreak") else child.content
                # 仅解析真实 HTML 标记，行内代码中的 List<T> 等保留原文。
                if has_html and child.type != "html_inline":
                    value = escape(value, quote=False)
                parts.append(value)
            text = "".join(parts)
            if has_html:
                text = _text_only(text)
            if in_heading:
                # 保留原始标题里的 Markdown 标记，与前端生成章节锚点的输入一致。
                heading = text if has_html else token.content
        elif token.type in ("fence", "code_block"):
            # 代码中的 # 只是正文字符，代码按原始文本交给前端文本节点。
            text = token.content
        elif token.type == "html_block":
            text = _text_only(token.content)
        else:
            continue
        if excerpt := _excerpt(text, needle):
            return SearchMatch(excerpt, heading, index if index >= 0 else None)
    return None
