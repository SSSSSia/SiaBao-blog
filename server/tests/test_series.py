"""专栏配置、公开可见性和文章引用使用隔离的真实文件和路由。"""
import asyncio
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.deps import get_admin_user, get_current_user_optional
from app.core.config import get_settings
from app.main import app
from app.services import file_repository as repo, image_cleanup

PUBLIC = "/api/series"
ADMIN = PUBLIC + "/admin"
LINKS = PUBLIC + "/links/"


@pytest.fixture
async def client(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"),
                      ("INDEX_FILE", "index.json"), ("LIKES_FILE", "likes.json"),
                      ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(app, "dependency_overrides", {get_admin_user: lambda: {"sub": "admin"}})
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as session:
        yield session


async def post(title, content="", **fields):
    article = await repo.create_article({
        "title": title, "status": "published", "content": content, **fields,
    })
    return article["id"]


async def read(client, url=ADMIN):
    response = await client.get(url)
    assert response.status_code == 200, response.text
    if url == ADMIN:
        assert "no-store" in response.headers["cache-control"]
        # 候选文章由后台提供，不能跟随配置写回。
        config = response.json()["data"]
        config.pop("available_articles", None)
        return config
    return response.json()["data"]


def column(slug="demo", **fields):
    return {
        "slug": slug, "title": "入门", "description": "专栏简介", "cover": "",
        "article_ids": [], "published": False, **fields,
    }


async def save(client, *columns):
    old = await read(client)
    result = await client.put(ADMIN, json={"version": old["version"], "series": list(columns)})
    assert result.status_code == 200, result.text
    assert "no-store" in result.headers["cache-control"]
    saved = result.json()["data"]
    assert saved["version"] != old["version"]
    assert saved == await read(client)
    return saved


def ids(rows):
    assert all(row["status"] == "published" and "content" not in row for row in rows)
    return [row["id"] for row in rows]


async def test_unauthenticated_users_cannot_list_suggestions_or_save(client):
    app.dependency_overrides.clear()
    assert (await client.get(ADMIN)).status_code == 401
    assert (await client.put(ADMIN, json={"version": "initial", "series": []})).status_code == 401
    assert await read(client, PUBLIC) == []


async def test_unconfigured_series_are_ordered_admin_suggestions_only(client):
    titles = [
        "深入理解 GraphRAG 索引构建全过程", "深入理解 GraphRAG 查询全流程",
        "深入理解 HippoRAG 索引构建全过程", "深入理解 HippoRAG 检索与问答全过程",
        "LightRAG 详解", "RAPTOR：用树结构解决长文档检索问题", "Think-on-Graph (ToG)",
    ]
    ordered = [await post(title, category="GraphRAG" if "ToG" in title else "RAG") for title in reversed(titles)]
    await post("GraphRAG 草稿", status="draft")
    agent = await post("解析 LLM 响应", category="Agent")
    rust = await post("Rust 结构体", category="Rust")
    sql = await post("MySQL 多表查询", category="MySQL")
    blog = await post("博客排障", category="运维记录")
    drafts = (await read(client))["series"]
    assert [row["slug"] for row in drafts] == ["rag", "agent", "rust", "programming", "blog"]
    assert [row["article_ids"] for row in drafts] == [ordered[::-1], [agent], [rust], [sql], [blog]]
    assert not any(row["published"] for row in drafts)
    assert await read(client, PUBLIC) == []
    assert not (repo.DATA_DIR / "series.json").exists()
    assert (await save(client))["series"] == []


async def test_admin_candidates_only_include_public_files(client):
    article = await post("有效", category="笔记")
    missing = await post("文件缺失")
    await post("私密", status="draft")
    (repo.POSTS_DIR / f"{missing}.md").unlink()
    data = (await client.get(ADMIN)).json()["data"]
    assert data["available_articles"] == [{"id": article, "title": "有效", "category": "笔记"}]


async def test_public_list_excludes_missing_files_before_count_and_pagination(client):
    valid = {await post("文章 A"), await post("文章 B")}
    missing = await post("文件缺失")
    directory = await post("同名目录")
    (repo.POSTS_DIR / f"{missing}.md").unlink()
    path = repo.POSTS_DIR / f"{directory}.md"
    path.unlink()
    path.mkdir()

    public_url = "/api/articles?status=published"
    pages = [await read(client, f"{public_url}&page_size=1&page={n}") for n in (1, 2, 3)]
    assert [page["total"] for page in pages] == [2, 2, 2]
    assert [len(page["articles"]) for page in pages] == [1, 1, 0]
    assert set(ids([row for page in pages for row in page["articles"]])) == valid

    app.dependency_overrides[get_current_user_optional] = lambda: {"sub": get_settings().admin_username}
    assert set(ids((await read(client, public_url))["articles"])) == valid
    for status in ("all", "published"):
        admin = await read(client, f"/api/articles?admin=1&status={status}")
        assert set(ids(admin["articles"])) == valid | {missing, directory}


async def test_custom_order_cross_listing_and_visibility_after_unpublish_and_delete(client):
    a = await post("文章 A", "正文不应返回")
    b = await post("文章 B")
    c = await post("文章 C")
    listed = column("first", article_ids=[b, a, c], published=True, cover="/public/uploads/cover.png")
    second = column("second", article_ids=[a], published=True, cover="https://img.example/one.jpg")
    await save(client, listed, column("private", title="私密专栏", article_ids=[b]), second, column())
    public = await read(client, PUBLIC)
    assert [row["slug"] for row in public] == ["first", "second"]
    assert public[0]["cover"] == listed["cover"]
    assert ids(public[0]["articles"]) == [b, a, c]
    assert ids(public[1]["articles"]) == [a]
    assert "article_ids" not in public[0]
    await repo.update_article(a, {"status": "draft"})
    await repo.delete_article(b)
    remaining = await read(client, PUBLIC)
    assert len(remaining) == 1
    assert ids(remaining[0]["articles"]) == [c]
    (repo.POSTS_DIR / f"{c}.md").unlink()
    assert await read(client, PUBLIC) == []
    assert all(not item["article_ids"] and not item["published"] for item in (await read(client))["series"])


@pytest.mark.parametrize("fields", [
    {"slug": "../demo"}, {"slug": "demo--test"}, {"slug": "A"}, {"slug": "b" * 65},
    {"title": "   "}, {"title": "a" * 81}, {"description": "x" * 501},
    {"cover": "javascript:alert(1)"}, {"cover": "//cdn.example/image.png"},
    {"cover": "/public/%2e%2e/private.png"}, {"cover": "https://user@cdn.example/x"},
    {"cover": "https://broken\\example/x"}, {"cover": "/public/../secret"},
    {"published": True}, {"published": "false"}, {"article_ids": ["unknown"]},
])
async def test_invalid_series_do_not_replace_settings(client, fields):
    old = await save(client, column())
    response = await client.put(ADMIN, json={**old, "series": [column(**fields)]})
    assert response.status_code == 422, response.text
    assert await read(client) == old


async def test_reject_duplicate_and_private_ids_and_duplicate_slugs(client):
    a = await post("文章")
    draft = await post("未发表", status="draft")
    old = await read(client)
    for invalid in ([column(), column()], [column(article_ids=[a, a])], [column(article_ids=[draft])]):
        result = await client.put(ADMIN, json={**old, "series": invalid})
        assert result.status_code == 422, result.text
    assert await read(client) == old


async def test_stale_write_conflict_and_atomic_failure_preserve_existing_config(client, monkeypatch):
    old = await read(client)
    responses = await asyncio.gather(*[
        client.put(ADMIN, json={**old, "series": [column(name)]}) for name in ["a", "b"]
    ])
    assert sorted(response.status_code for response in responses) == [200, 409]
    saved = await read(client)
    path = repo.DATA_DIR / "series.json"
    before = path.read_bytes()
    replace = Path.replace

    def fail(self, dest):
        if dest == path:
            raise OSError("模拟写入失败")
        return replace(self, dest)

    monkeypatch.setattr(Path, "replace", fail)
    assert (await client.put(ADMIN, json={**saved, "series": []})).status_code == 503
    assert path.read_bytes() == before
    assert not list(repo.DATA_DIR.glob("*.tmp"))


async def test_corrupt_config_is_not_reset_or_overwritten(client):
    old = await read(client)
    path = repo.DATA_DIR / "series.json"
    path.write_bytes(b"{corrupt")
    assert (await client.get(ADMIN)).status_code == 503
    assert (await client.get(PUBLIC)).status_code == 503
    assert (await client.put(ADMIN, json=old)).status_code == 503
    assert path.read_bytes() == b"{corrupt"


async def test_links_match_markdown_order_and_skip_external_code_drafts_and_self(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "domain", "siabao.top")
    a = await post("正文一")
    b = await post("正文二")
    other = await post("不应出现")
    hidden = await post("未发表", status="draft")
    src = await post("引用文章", (
        f"[二](/articles/{b}?key=value#part)\n[二重复](https://siabao.top/articles/{b})\n"
        f"[网站外](https://www.siabao.top.other.invalid/articles/{other})\n"
        f"[草稿](/articles/{hidden})\n[残缺](/articles/missing)\n"
        f"![图片](/articles/{other})\n`[行内](/articles/{other})`\n\n"
        f"~~~markdown\n[代码](/articles/{other})\n~~~\n\n"
        f"[参考][doc]\n\n[doc]: https://www.siabao.top/articles/{a}/#标题"
    ))
    await repo.update_article(a, {
        "base_updated_at": repo._load_index()[a]["updated_at"],
        "content": f"[自己](/articles/{a})\n[引用](/articles/{src})",
    })
    result = await read(client, LINKS + src)
    assert ids(result["outgoing"]) == [b, a]
    assert ids(result["incoming"]) == [a]
    assert ids((await read(client, LINKS + a))["outgoing"]) == [src]
    assert (await client.get(LINKS + hidden)).status_code == 404
    assert (await client.get(LINKS + "missing")).status_code == 404


async def test_raw_html_links_and_plain_urls_follow_the_configured_site(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "domain", "www.blog.example")
    a, b, c, other = [await post(name) for name in ("甲", "乙", "丙", "外站")]
    src = await post("主文", (
        f'<div><a href="/articles/{a}#part">站内</a></div>\n\n'
        f'<p>相关 <a href="//blog.example/articles/{b}">专栏</a></p>\n\n'
        f'https://www.blog.example/articles/{c}.\n\n'
        f'`https://blog.example/articles/{other}`\n'
        f'[https://blog.example/articles/{other}](https://external.example/)\n'
        f'<pre><code><a href="/articles/{other}">示例</a></code></pre>\n'
        f'https://www.siabao.top/articles/{other}'
    ))
    assert ids((await read(client, LINKS + src))["outgoing"]) == [a, b, c]
    assert ids((await read(client, LINKS + a))["incoming"]) == [src]


async def test_link_cache_reuses_unchanged_files_and_obeys_current_visibility(client, monkeypatch):
    dst = await post("目标")
    src = await post("引用", f"[文章](/articles/{dst})")
    seen = []
    load = repo._frontmatter_load_file

    def track(path):
        seen.append(path.stem)
        return load(path)

    monkeypatch.setattr(repo, "_frontmatter_load_file", track)
    assert ids((await read(client, LINKS + dst))["incoming"]) == [src]
    assert ids((await read(client, LINKS + src))["outgoing"]) == [dst]
    assert sorted(seen) == sorted([dst, src])
    await repo.update_article(src, {
        "base_updated_at": repo._load_index()[src]["updated_at"],
        "content": "已删除链接",
    })
    seen.clear()
    assert (await read(client, LINKS + dst))["incoming"] == []
    assert seen == [src]
    await repo.update_article(src, {
        "base_updated_at": repo._load_index()[src]["updated_at"],
        "content": f"[文章](/articles/{dst})",
    })
    await repo.update_article(dst, {"status": "draft"})
    assert (await read(client, LINKS + src))["outgoing"] == []
    await repo.update_article(dst, {"status": "published"})
    assert ids((await read(client, LINKS + src))["outgoing"]) == [dst]
    await repo.delete_article(dst)
    assert (await read(client, LINKS + src))["outgoing"] == []


async def test_article_and_avatar_cleanup_preserve_series_covers_including_drafts(client):
    src = await post("原文")
    target = await post("专栏文章")
    image = image_cleanup.UPLOAD_DIR / src / "shared.png"
    general = image_cleanup.UPLOAD_DIR / "general" / "draft.png"
    for file in (image, general):
        file.parent.mkdir(parents=True)
        file.write_bytes(b"test")
    await save(client,
               column("published", cover=f"/public/uploads/{src}/shared.png?v=1", article_ids=[target], published=True),
               column("draft", cover="https://www.siabao.top/public/uploads/general/draft.png"))
    await repo.delete_article(src)
    image_cleanup.cleanup_old_avatar()
    assert image.exists()
    assert general.exists()


async def test_unknown_series_references_disable_cleanup(client):
    src = await post("原文")
    image = image_cleanup.UPLOAD_DIR / src / "shared.png"
    general = image_cleanup.UPLOAD_DIR / "general" / "draft.png"
    for file in (image, general):
        file.parent.mkdir(parents=True)
        file.write_bytes(b"test")
    (repo.DATA_DIR / "series.json").write_bytes(b'{"series": [{}]}')
    assert image_cleanup.cleanup_article_images(src, "")["deleted_count"] == 0
    assert image_cleanup.cleanup_old_avatar()["deleted_count"] == 0
    assert image.exists()
    assert general.exists()

async def test_admin_facets_require_explicit_scope_even_in_authenticated_tab(client):
    await post("公开文章", category="公开")
    await post("还没写完", status="draft", category="工作笔记", tags=["私人"])
    app.dependency_overrides[get_current_user_optional] = lambda: {"sub": get_settings().admin_username}
    visible = await read(client, "/api/articles/facets")
    admin = await read(client, "/api/articles/facets?admin=1")
    assert visible["total"] == 1 and "私人" not in str(visible)
    assert admin["total"] == 2
    assert {"name": "工作笔记", "count": 1} in admin["categories"]
    assert {"name": "私人", "count": 1} in admin["tags"]
