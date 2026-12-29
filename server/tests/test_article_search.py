"""在临时文章目录通过真实路由验证全文命中、章节定位和读盘范围。"""
import builtins
import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api import articles
from app.services import file_repository as repo, image_cleanup


@pytest.fixture
async def client(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"),
                      ("INDEX_FILE", "index.json"), ("LIKES_FILE", "likes.json"),
                      ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")
    app = FastAPI()
    app.include_router(articles.router, prefix="/api")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as session:
        yield session


async def _publish(content, **fields):
    return await repo.create_article({
        "title": "数据笔记", "status": "published", "content": content, **fields,
    })


async def _search(client, q, **params):
    response = await client.get("/api/articles/search", params={"q": q, **params})
    assert response.status_code == 200
    return response.json()["data"]


async def test_body_only_match_returns_bounded_context_and_correct_duplicate_heading(client):
    await _publish(
        "# 总览\n## 中文章节\n首段\n"
        "````python\n# 伪标题\n```\n## 仍是代码\n````\n"
        "### 实验\n#### 参数\n##### 性能\n###### 中文章节\n"
        + "前文" * 130 + "使用 **Parquet** 存储列式数据。" + "后文" * 130,
        excerpt=None,
    )
    result = await _search(client, "parquet")
    assert result["total"] == 1
    row = result["articles"][0]
    assert "使用 Parquet 存储列式数据" in row["match_excerpt"]
    assert len(row["match_excerpt"]) <= 180
    assert row["match_heading"] == "中文章节"
    assert row["match_heading_index"] == 5
    assert "content" not in row
    assert row["excerpt"] is None


async def test_code_is_searchable_but_fenced_headings_do_not_change_the_section(client):
    await _publish(
        "开篇\n====\n\n## 示例 `Python`\n~~~python\n# 注释\n"
        "df = read_parquet('records')\n~~~\n\n## 后续\n结束"
    )
    row = (await _search(client, "read_parquet("))["articles"][0]
    assert "df = read_parquet('records')" in row["match_excerpt"]
    assert "~~~" not in row["match_excerpt"]
    assert row["match_heading"] == "示例 `Python`"
    assert row["match_heading_index"] == 1
    after = (await _search(client, "后续"))["articles"][0]
    assert after["match_heading"] == "后续"
    assert after["match_heading_index"] == 2


@pytest.mark.parametrize(("field", "value", "query"), [
    ("title", "理解 C++", "C++"),
    ("excerpt", "检索表达式 [a+b](foo)", "[a+b]"),
    ("tags", ["文件", "列存储"], "列存储"),
    ("content", "标题前的导语\n# 标题\n正文", "导语"),
])
async def test_literal_match_without_section(client, field, value, query):
    await _publish(**{"content": "正文", field: value})
    row = (await _search(client, query))["articles"][0]
    assert query in row["match_excerpt"]
    assert row["match_heading"] is None
    assert row["match_heading_index"] is None


async def test_markup_is_not_returned_as_highlight_html(client):
    await _publish(
        "## 示例\n<img src=x onerror=alert(1)>\n\n"
        "正文含 <b>关键词</b> 和 [链接](https://example.org) <script>bad()</script>。"
    )
    row = (await _search(client, "关键词"))["articles"][0]
    snippet = row["match_excerpt"]
    assert "关键词" in snippet and "链接" in snippet
    assert "<" not in snippet and "onerror" not in snippet
    assert "https://" not in snippet
    assert (await _search(client, ".*"))["total"] == 0


async def test_inline_generics_and_multiline_phrases_preserve_visible_text(client):
    await _publish(
        "## 泛型 `List<T>`\n使用 <b>容器</b> `Map<K,V>`。\n\n"
        "以下是   **查询**\n示例\n\n```sql\nSELECT    *\n   FROM parquet_table\n```"
    )
    item = (await _search(client, "map<k,v>"))["articles"][0]
    assert item["match_heading"] == "泛型 `List<T>`"
    assert item["match_excerpt"] == "使用 容器 Map<K,V>。"
    assert (await _search(client, "List<T>"))["total"] == 1
    assert (await _search(client, "以下是 查询 示例"))["total"] == 1
    assert (await _search(client, "SELECT * FROM"))["total"] == 1


async def test_broken_markup_cannot_break_other_results(client, monkeypatch):
    from html.parser import HTMLParser

    # 较早的 Python 版本遇到不合法的标记声明会在解析器内部触发断言。
    original = HTMLParser.feed

    def parse_or_fail(parser, source):
        if "<![broken" in source:
            raise AssertionError("未知声明")
        return original(parser, source)

    monkeypatch.setattr(HTMLParser, "feed", parse_or_fail)
    await _publish("未收录内容", excerpt="<![broken]>")
    await _publish("正常文章的正文")
    result = await _search(client, "正常文章")
    assert result["total"] == 1
    assert result["articles"][0]["match_excerpt"] == "正常文章的正文"


async def test_public_search_never_exposes_draft_or_revision_even_after_warmup(client):
    draft = await _publish("私密草稿", status="draft")
    live = await _publish("公开内容")
    await repo.save_revision(live["id"], {
        "title": "修订标题", "content": "私密修订", "base_updated_at": live["updated_at"],
    })
    assert (await repo.search_articles("私密", status="draft"))[0][0]["id"] == draft["id"]
    assert (await _search(client, "私密", status="draft"))["total"] == 0
    assert (await _search(client, "私密", status="all"))["articles"] == []
    assert (await client.get("/api/articles/search?admin=1&q=私密")).status_code == 401
    assert (await _search(client, "公开"))["total"] == 1


@pytest.fixture
def article_reads(monkeypatch):
    opened = []
    original_open = builtins.open

    def track_open(path, *args, **kwargs):
        if isinstance(path, Path) and path.parent == repo.POSTS_DIR and path.suffix == ".md":
            opened.append(path.name)
        return original_open(path, *args, **kwargs)

    monkeypatch.setattr(builtins, "open", track_open)
    return opened


async def test_filters_and_metadata_match_before_disk_and_repeat_search_reuses_hits(client, article_reads):
    await _publish("目标词", category="其他", tags=["C++"])
    await _publish("目标词", category="编程", tags=["别的标签"])
    await _publish("目标词", category="编程", tags=["C++"], status="draft")
    await _publish("无关正文", title="目标词", category="编程", tags=["C++"])
    article = await _publish("目标词", category="编程", tags=["C++"])
    index = json.loads(repo.INDEX_FILE.read_bytes())
    index[article["id"]]["updated_at"] = "2099-01-01T00:00:00"
    repo.INDEX_FILE.write_text(json.dumps(index), encoding="utf-8")
    params = {"category": "编程", "tags": "C++,Python", "page_size": 1}
    first = await _search(client, "目标词", **params)
    second = await _search(client, "目标词", page=2, **params)
    assert first["total"] == second["total"] == 2
    assert second["page"] == 2 and second["page_size"] == 1
    assert first["articles"][0]["id"] == article["id"]
    assert second["articles"][0]["title"] == "目标词"
    assert article_reads == [f"{article['id']}.md"]


@pytest.mark.parametrize(("heading", "query"), [("标题" * 1000, "命中"), ("标题", "命中" * 500)],
                         ids=["long_heading", "long_query"])
async def test_oversize_matches_stay_searchable_without_retaining_them(client, article_reads, heading, query):
    await _publish(f"## {heading}\n{query}")
    for _ in range(2):
        row = (await _search(client, query))["articles"][0]
        assert row["match_heading"] == heading
        assert len(row["match_excerpt"]) <= 180
    assert len(article_reads) == 2


async def test_search_refreshes_after_edit_and_never_returns_removed_article(client):
    article = await _publish("## 原章节\n原文标记")
    assert (await _search(client, "原文标记"))["total"] == 1
    assert (await _search(client, "新文标记"))["total"] == 0
    await repo.update_article(article["id"], {
        "content": "## 新章节\n新文标记", "base_updated_at": article["updated_at"],
    })
    assert (await _search(client, "原文标记"))["total"] == 0
    assert (await _search(client, "新文标记"))["articles"][0]["match_heading"] == "新章节"
    await repo.update_article(article["id"], {"status": "draft"})
    assert (await _search(client, "新文标记"))["total"] == 0
    await repo.delete_article(article["id"])
    assert (await _search(client, "新文标记"))["total"] == 0


async def test_null_legacy_metadata_and_empty_query_keep_list_compatibility(client):
    article = await _publish("正文匹配", excerpt=None)
    plain = (await client.get("/api/articles")).json()["data"]["articles"][0]
    assert "match_excerpt" not in plain
    index = json.loads(repo.INDEX_FILE.read_bytes())
    index[article["id"]]["tags"] = None
    repo.INDEX_FILE.write_text(json.dumps(index), encoding="utf-8")
    assert (await _search(client, "正文"))["total"] == 1
    assert (await _search(client, "正文", tags="不存在"))["total"] == 0
    result = await _search(client, "")
    assert result["total"] == 1
    assert result["articles"][0]["tags"] == []

async def test_public_aggregates_only_count_readable_articles_and_deduplicate_tags(client):
    await _publish("x", category="公开", tags=["RAG", "RAG", "C++"])
    await _publish("y", category="公开", tags=["RAG"])
    await _publish("z", category="私有", tags=["私有"], status="draft")
    missing = await _publish("gone", category="缺失", tags=["失效"])
    (repo.POSTS_DIR / f"{missing['id']}.md").unlink()

    data = (await client.get("/api/articles/facets")).json()["data"]
    assert data["total"] == 2
    assert data["categories"] == [{"name": "公开", "count": 2}]
    assert data["tags"] == [{"name": "C++", "count": 1}, {"name": "RAG", "count": 2}]
    assert (await client.get("/api/articles/categories")).json()["data"]["categories"] == ["公开"]
    assert (await client.get("/api/articles/tags")).json()["data"]["tags"] == data["tags"]
    assert (await client.get("/api/articles/facets?admin=1")).status_code == 401


async def test_tag_and_category_filtering_precede_server_pagination(client):
    one = await _publish("one", category="知识", tags=["C++"])
    two = await _publish("two", category="知识", tags=["C++", "特殊"])
    await _publish("other", category="知识", tags=["C"])
    await _publish("miss", category="其他", tags=["C++"])
    ids = set()
    for page in (1, 2):
        query = {"category": "知识", "tag": "C++", "page": page, "page_size": 1}
        data = (await client.get("/api/articles", params=query)).json()["data"]
        assert data["total"] == 2
        ids.add(data["articles"][0]["id"])
    assert ids == {one["id"], two["id"]}
