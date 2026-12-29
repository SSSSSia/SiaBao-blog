"""从实际写入路由到公开网页和站点地图，全部使用临时内容目录。"""
import asyncio
import json
import re
from html import unescape
from urllib.parse import quote
from xml.etree import ElementTree as ET

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.deps import get_admin_user
from app.core.config import get_settings
from app.main import app
from app.services import file_repository as repo, image_cleanup

BASE = "https://www.example.org"
API = "/api/articles"
SLUG = "图谱-1"
PATH = "/posts/" + quote(SLUG)


@pytest.fixture
async def client(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"),
                      ("INDEX_FILE", "index.json"), ("LIKES_FILE", "likes.json"),
                      ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(get_settings(), "domain", "example.org")
    monkeypatch.setattr(app, "dependency_overrides", {get_admin_user: lambda: {"sub": "admin"}})
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://untrusted.invalid") as session:
        yield session


async def create(client, **overrides):
    data = dict(title="图与检索", slug=SLUG, status="published", tags=["A&B", "模型"],
                content="# 图与检索\n\n## 原理\n\n正文 **加粗**\n\n## 原理\n\n> 连续\n> 引用",
                excerpt="第一版 & 摘要", published_at="2026-01-20T15:00:00+08:00")
    response = await client.post(API, json={**data, **overrides})
    assert response.status_code == 201, response.text
    return response.json()["data"]


async def update(client, key, **changes):
    response = await client.put(f"{API}/{key}", json=changes)
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def xml(client, path):
    response = await client.get(path)
    assert response.status_code == 200
    assert "xml" in response.headers["content-type"]
    return ET.fromstring(response.content)


async def urls(client):
    sitemap = await xml(client, "/sitemap.xml")
    return [item.text for item in sitemap.findall("{*}url/{*}loc")]


def structured(html):
    return json.loads(re.search(r'<script [^>]*type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S)[1])


async def test_canonical_preview_includes_sanitized_html_and_loadable_app(client):
    article = await create(client)
    key = article["id"]
    response = await client.get(PATH)
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert "no-store" in response.headers["cache-control"]
    html = response.text
    assert "<title>图与检索" in html
    assert html.count("<h1") == 1
    assert "<strong>加粗</strong>" in html and html.count("<blockquote>") == 1
    assert 'id="原理-1"' in html
    assert 'src="/assets/index-' in html
    assert '/rss.xml' not in html and 'application/rss+xml' not in html
    assert f'href="{BASE}{PATH}"' in html and "untrusted.invalid" not in html
    assert 'property="og:type" content="article"' in html
    assert 'property="og:image" content="https://www.example.org/' in html
    assert 'property="og:title" content="图与检索"' in html
    assert 'name="description" content="第一版 &amp; 摘要"' in html
    info = structured(html)
    assert info["@type"] == "BlogPosting" and info["headline"] == article["title"]
    assert info["url"] == BASE + PATH and info["datePublished"] == "2026-01-20T07:00:00Z"
    assert (await client.get(f"/articles/{key}?series=info")).text == html
    assert (await client.head(PATH)).status_code == 200
    assert (await client.get(API)).json()["data"]["articles"][0]["public_path"] == PATH
    assert (await client.get(f"{API}/{key}")).json()["data"]["public_path"] == PATH
    assert (await asyncio.wait_for(repo.get_article_by_slug(SLUG), timeout=1))["id"] == key


async def test_no_subscription_output_after_publication(client):
    from app.services.publication import read_publication

    await create(client)
    assert await read_publication("/rss.xml") is None
    assert (await client.get("/rss.xml")).status_code == 404
    assert (await client.head("/rss.xml")).status_code == 404
    assert BASE + "/rss.xml" not in await urls(client)


async def test_publish_edit_revision_withdraw_republish_delete(client):
    draft = await create(client, status="draft", title="非公开内容")
    key = draft["id"]
    old = "/articles/" + key

    async def absent():
        for route in (PATH, old):
            response = await client.get(route)
            assert response.status_code == 404 and "noindex" in response.text
            assert "非公开内容" not in response.text and "正文" not in response.text
        assert BASE + PATH not in await urls(client)

    await absent()
    published = await update(client, key, status="published", title="已公开")
    assert "已公开" in (await client.get(PATH)).text
    assert BASE + PATH in await urls(client) and BASE + old not in await urls(client)
    info = structured((await client.get(PATH)).text)
    assert info["headline"] == "已公开" and info["url"] == BASE + PATH
    assert info["description"] == "第一版 & 摘要"
    assert info["datePublished"] == "2026-01-20T07:00:00Z"

    revision = await client.put(f"{API}/{key}/revision", json={
        "title": "未发布修订", "content": "私有笔记", "base_updated_at": published["updated_at"],
    })
    assert revision.status_code == 200
    for path in (PATH, old, "/sitemap.xml"):
        body = (await client.get(path)).text
        assert "未发布修订" not in body and "私有笔记" not in body
    await update(client, key, base_updated_at=published["updated_at"], status="published",
                 revision_id=revision.json()["data"]["revision_id"],
                 title="已更新", content="### 版本二\n\n新正文", excerpt="新版摘要")
    assert "新正文" in (await client.get(old)).text
    updated = structured((await client.get(PATH)).text)
    assert updated["headline"] == "已更新" and updated["url"] == info["url"]
    assert updated["description"] == "新版摘要"
    assert BASE + PATH in await urls(client)
    await update(client, key, status="draft")
    await absent()
    await update(client, key, status="published")
    assert (await client.get(PATH)).status_code == 200
    assert (await client.delete(f"{API}/{key}")).status_code == 200
    await absent()


async def test_unsafe_markup_and_template_markers_remain_data(client):
    title = '标题 </script><script>alert(1)</script> " &'
    await create(client, title=title, excerpt='"><img src=x onerror=alert(1)> &\x01',
                 content="""<script>alert(2)</script>

<img src="/public/a.png" onerror="alert(3)">
<a href="javascript:alert(4)">不可信</a>
<iframe src="https://bad.invalid/"></iframe>

正文 <strong>安全</strong> $x + y$

~~~mermaid
graph TD
A-->B
~~~

~~~python
print("<script>代码</script>")
~~~""")
    html = (await client.get(PATH)).text
    assert structured(html)["headline"] == title
    assert "<script>alert(" not in html and 'onerror="alert(3)"' not in html
    assert "<iframe" not in html and 'href="javascript:' not in html
    assert "<strong>安全</strong>" in html and "$x + y$" in html
    assert "graph TD" in html and "&lt;script&gt;代码" in html
    assert unescape(re.search(r"<title>(.*?)</title>", html)[1]).startswith(title)
    assert BASE + PATH in await urls(client)


async def test_import_robots_fallback_and_out_of_band_changes(client):
    response = await client.post(API + "/import", files={"file": ("post.md",
        "---\ntitle: 导入标题\nslug: sample\nstatus: published\n---\n\n导入正文".encode())})
    key = response.json()["data"]["article"]["id"]
    assert "导入正文" in (await client.get("/posts/sample")).text
    assert BASE + "/posts/sample" in await urls(client)
    robots = await client.get("/robots.txt")
    assert robots.headers["content-type"].startswith("text/plain")
    assert f"Sitemap: {BASE}/sitemap.xml" in robots.text and "Disallow: /admin" in robots.text
    article = await create(client, slug="../bad", content="**只显示文本**", excerpt=None)
    assert BASE + "/articles/" + article["id"] in await urls(client)
    assert "只显示文本" in structured((await client.get("/articles/" + article["id"])).text)["description"]
    path = repo.POSTS_DIR / f"{key}.md"
    path.write_text("站外修复后的正文", encoding="utf-8")
    assert "站外修复后的正文" in (await client.get("/posts/sample")).text
    path.unlink()
    assert (await client.get("/posts/sample")).status_code == 404
    assert BASE + "/posts/sample" not in await urls(client)


async def test_both_link_formats_share_one_reference(client):
    target = await create(client)
    source = await create(client, slug="source", content=(
        f"[新链接]({PATH}#原理)\n\n[旧链接](/articles/{target['id']})"))
    links = (await client.get("/api/series/links/" + target["id"])).json()["data"]
    assert [row["id"] for row in links["incoming"]] == [source["id"]]
    await update(client, source["id"], content=f"[新链接]({PATH})", base_updated_at=source["updated_at"])
    links = (await client.get("/api/series/links/" + source["id"])).json()["data"]
    assert [row["id"] for row in links["outgoing"]] == [target["id"]]


async def test_event_generation_does_not_parse_pages_on_each_visit(client, monkeypatch):
    from app.services import publication

    rendered = []
    render = publication.render_page

    def track(row, *args):
        rendered.append(row["id"])
        return render(row, *args)

    monkeypatch.setattr(publication, "render_page", track)
    article = await create(client)
    key = article["id"]
    other = await create(client, slug="another")
    # 发布请求结束时已经生成。下一次公开访问无需再读全量索引或解析 Markdown。
    assert rendered == [key, other["id"]]
    with monkeypatch.context() as context:
        def unexpected():
            pytest.fail("未变更的静态页不应重新扫描整个目录")

        context.setattr(repo, "_load_index", unexpected)
        for url in (PATH, "/articles/" + key):
            assert (await client.get(url)).status_code == 200

    await update(client, key, title="更正", base_updated_at=article["updated_at"])
    assert rendered == [key, other["id"], key]
    assert "更正" in (await client.get(PATH)).text
    previous = publication._publication.pages[key].file
    await update(client, key, status="draft")
    assert not previous.exists()
    assert (await client.get(PATH)).status_code == 404
    assert rendered == [key, other["id"], key]


async def test_duplicate_slugs_never_publish_an_arbitrary_article(client):
    first = await create(client)
    second = await create(client, title="重名")
    assert (await client.get(PATH)).status_code == 404
    for row in (first, second):
        old = "/articles/" + row["id"]
        doc = structured((await client.get(old)).text)
        assert doc["url"] == BASE + old and doc["headline"] == row["title"]
    await update(client, second["id"], status="draft")
    assert structured((await client.get(PATH)).text)["headline"] == first["title"]
