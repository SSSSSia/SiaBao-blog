"""只在隔离的临时目录中验证文章索引与 Markdown 的一致性。"""
import json
from pathlib import Path

import frontmatter
import pytest

from app.services import file_repository as repo
from app.services import image_cleanup


@pytest.fixture(autouse=True)
def isolated_data(tmp_path, monkeypatch):
    monkeypatch.setattr(repo, "DATA_DIR", tmp_path)
    monkeypatch.setattr(repo, "POSTS_DIR", tmp_path / "posts")
    monkeypatch.setattr(repo, "INDEX_FILE", tmp_path / "index.json")
    monkeypatch.setattr(repo, "LIKES_FILE", tmp_path / "likes.json")
    monkeypatch.setattr(repo, "VIEWS_FILE", tmp_path / "views.json")
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")


@pytest.mark.parametrize("broken", [
    None, b"{}", b"{", b"\xff", b"[]", b'{"old": null}', b'{"old": {"id": "other"}}',
])
async def test_invalid_index_never_replaced_by_single_read_or_new_article(broken):
    repo.POSTS_DIR.mkdir()
    old = repo.POSTS_DIR / "old.md"
    old.write_text("---\ntitle: 旧文\nstatus: published\n---\n正文", encoding="utf-8")
    if broken is not None:
        repo.INDEX_FILE.write_bytes(broken)

    with pytest.raises(repo.ArticleIndexError):
        await repo.get_article_by_id("old")
    with pytest.raises(repo.ArticleIndexError):
        await repo.create_article({"title": "新文", "content": "正文"})

    assert list(repo.POSTS_DIR.iterdir()) == [old]
    if broken is None:
        assert not repo.INDEX_FILE.exists()
    else:
        assert repo.INDEX_FILE.read_bytes() == broken


async def test_unindexed_markdown_cannot_publish_itself_on_read():
    await repo.create_article({"title": "正常文章", "content": "已收录"})
    original = repo.INDEX_FILE.read_bytes()
    extra = repo.POSTS_DIR / "unknown.md"
    extra.write_text("---\ntitle: 未收录\nstatus: published\n---\n正文", encoding="utf-8")

    assert await repo.get_article_by_id("unknown") is None
    with pytest.raises(repo.ArticleIndexError):
        await repo.create_article({"title": "新文", "content": "正文"})
    assert repo.INDEX_FILE.read_bytes() == original


async def test_new_site_persists_excerpt_on_create_and_edit():
    assert await repo.get_articles() == ([], 0)
    article = await repo.create_article({"title": "新站", "content": "正文", "excerpt": "初稿"})
    post = repo.POSTS_DIR / f"{article['id']}.md"
    assert frontmatter.load(str(post))["excerpt"] == "初稿"

    await repo.update_article(article["id"], {"excerpt": "修订版\n第二行"})
    assert frontmatter.load(str(post))["excerpt"] == "修订版\n第二行"
    results, total = await repo.search_articles("第二行")
    assert total == 1
    assert results[0]["id"] == article["id"]


async def test_export_then_import_preserves_multiline_excerpt_and_draft_status():
    article = await repo.create_article({
        "title": "导出", "content": "正文", "excerpt": "带引号的'摘要'\n下一行",
    })
    markdown = await repo.export_article_markdown(article["id"])
    result = await repo.import_article_from_markdown(markdown)
    assert result["article"]["excerpt"] == "带引号的'摘要'\n下一行"
    assert result["article"]["status"] == "draft"
    assert check_index() == 0


async def test_bad_import_or_invalid_update_cannot_poison_index():
    article = await repo.create_article({"title": "正常文章", "content": "正文"})
    original = repo.INDEX_FILE.read_bytes()
    post = repo.POSTS_DIR / f"{article['id']}.md"
    markdown = post.read_bytes()
    result = await repo.import_article_from_markdown("---\ntitle: 错误文章\npublished_at: 无效\n---\n正文")
    assert "error" in result
    with pytest.raises(ValueError):
        await repo.update_article(article["id"], {"tags": None, "content": "替换"})
    assert list(repo.POSTS_DIR.iterdir()) == [post]
    assert repo.INDEX_FILE.read_bytes() == original
    assert post.read_bytes() == markdown


async def test_legacy_import_generates_slug_and_accepts_yaml_date():
    result = await repo.import_article_from_markdown(
        "---\ntitle: Older Post\npublished_at: 2024-03-01\ntags: [旧版, 文章]\n---\n旧文"
    )
    assert result["article"]["slug"] == "older-post"
    assert result["article"]["tags"] == ["旧版", "文章"]
    assert result["article"]["published_at"] == "2024-03-01"
    assert check_index() == 0


async def test_search_null_excerpt_still_matches_body():
    article = await repo.create_article({
        "title": "旧文章", "content": "兼容搜索", "excerpt": None, "status": "published",
    })
    results, total = await repo.search_articles("兼容", status="published")
    assert total == 1
    assert results[0]["id"] == article["id"]
    assert await repo.search_articles("完全不匹配") == ([], 0)


async def test_search_skips_unrelated_drafts_and_stats(caplog):
    hidden = await repo.create_article({"title": "草稿", "content": "关键词"})
    await repo.create_article({"title": "公开", "content": "关键词", "status": "published"})
    (repo.POSTS_DIR / f"{hidden['id']}.md").write_bytes(b"\xff")
    repo.VIEWS_FILE.write_bytes(b"{")

    results, total = await repo.search_articles("关键词", status="published")
    assert total == 1
    assert results[0]["title"] == "公开"
    assert not caplog.records


def check_index(*options):
    from app.services.article_index import main

    return main(["--data-dir", str(repo.DATA_DIR), *options])


async def test_rebuild_is_opt_in_backed_up_and_idempotent():
    live = await repo.create_article({
        "title": "已发布", "excerpt": "可恢复摘要", "content": "公开正文", "status": "published",
    })
    draft = await repo.create_article({"title": "草稿", "content": "未发布"})
    repo.INDEX_FILE.write_bytes(b"{broken")
    assert check_index() == 1
    assert repo.INDEX_FILE.read_bytes() == b"{broken"
    assert not list(repo.DATA_DIR.glob("index.json.*.bak"))

    assert check_index("--apply") == 0
    assert check_index("--apply") == 0
    assert check_index() == 0
    assert [p.read_bytes() for p in repo.DATA_DIR.glob("index.json.*.bak")] == [b"{broken"]
    assert (await repo.get_article_by_id(live["id"]))["excerpt"] == "可恢复摘要"
    assert (await repo.get_article_by_id(draft["id"]))["status"] == "draft"
    results, total = await repo.search_articles("可恢复", status="published")
    assert total == 1
    assert results[0]["id"] == live["id"]


async def test_rebuild_preserves_index_only_excerpt_and_never_promotes_draft():
    post = await repo.create_article({
        "title": "旧文", "excerpt": "旧版只有索引保存摘要", "content": "旧内容",
    })
    path = repo.POSTS_DIR / f"{post['id']}.md"
    edited = frontmatter.load(str(path))
    del edited.metadata["excerpt"]
    edited["status"] = "published"
    edited["title"] = "已修改"
    path.write_text(frontmatter.dumps(edited), encoding="utf-8")

    assert check_index("--apply") == 0
    updated = json.loads(repo.INDEX_FILE.read_bytes())[post["id"]]
    assert updated["title"] == "已修改"
    assert updated["excerpt"] == "旧版只有索引保存摘要"
    assert updated["status"] == "draft"


@pytest.mark.parametrize("bad_post", [None, "无元数据", "---\ntitle: [无效 YAML\n---\n正文"])
async def test_rebuild_refuses_missing_or_invalid_markdown(bad_post):
    post = await repo.create_article({"title": "不可丢", "content": "正文"})
    path = repo.POSTS_DIR / f"{post['id']}.md"
    original = repo.INDEX_FILE.read_bytes()
    if bad_post is None:
        path.unlink()
    else:
        path.write_text(bad_post, encoding="utf-8")
    assert check_index("--apply") == 2
    assert repo.INDEX_FILE.read_bytes() == original


async def test_rebuild_missing_index_leaves_unknown_publication_status_private():
    post = await repo.create_article({"title": "未标状态", "content": "正文"})
    path = repo.POSTS_DIR / f"{post['id']}.md"
    edited = frontmatter.load(str(path))
    del edited.metadata["status"]
    path.write_text(frontmatter.dumps(edited), encoding="utf-8")
    repo.INDEX_FILE.unlink()

    assert check_index() == 1
    assert not repo.INDEX_FILE.exists()
    assert check_index("--apply") == 0
    assert (await repo.get_article_by_id(post["id"]))["status"] == "draft"


async def test_minimal_legacy_metadata_survives_rebuild_and_next_save():
    repo.POSTS_DIR.mkdir()
    (repo.POSTS_DIR / "old.md").write_text(
        "---\ntitle: 旧文\ncreated_at: 2021-06-01\nupdated_at: 2021-06-02\n---\n正文",
        encoding="utf-8",
    )
    assert check_index("--apply") == 0
    updated = await repo.update_article("old", {"content": "新正文"})
    assert updated["status"] == "draft"
    assert updated["slug"] == "old"
    assert updated["content"] == "新正文"


@pytest.fixture
def fail_index_replace(monkeypatch):
    original_replace = Path.replace

    def block_replace(path, target):
        if target == repo.INDEX_FILE:
            raise OSError("模拟索引原子替换失败")
        return original_replace(path, target)

    return lambda: monkeypatch.setattr(Path, "replace", block_replace)


async def test_failed_index_replace_keeps_published_version_and_revision(fail_index_replace):
    live = await repo.create_article({
        "title": "原题", "content": "公开正文", "excerpt": "原摘要", "status": "published",
    })
    article_id = live["id"]
    draft = await repo.save_revision(article_id, {
        "title": "新题", "content": "未发布正文", "excerpt": "新摘要",
        "base_updated_at": live["updated_at"],
    })
    markdown = repo.POSTS_DIR / f"{article_id}.md"
    before = markdown.read_bytes()
    original_index = repo.INDEX_FILE.read_bytes()
    fail_index_replace()

    with pytest.raises(OSError):
        await repo.update_article(article_id, {**draft, "status": "published"})

    assert repo.INDEX_FILE.read_bytes() == original_index
    assert markdown.read_bytes() == before
    assert list(repo.POSTS_DIR.iterdir()) == [markdown]
    public = await repo.get_article_by_id(article_id)
    assert public["content"] == "公开正文"
    assert public["title"] == "原题"
    assert public["excerpt"] == "原摘要"
    assert await repo.get_revision(article_id) == draft


async def test_failed_first_index_write_leaves_site_initializable(fail_index_replace):
    fail_index_replace()
    with pytest.raises(OSError):
        await repo.create_article({"title": "写入失败", "content": "不应残留"})
    assert not list(repo.POSTS_DIR.iterdir())
    assert await repo.get_articles() == ([], 0)


async def test_failed_delete_keeps_article_revision_and_images(fail_index_replace):
    live = await repo.create_article({"title": "保留原文", "content": "正文", "status": "published"})
    key = live["id"]
    copy = await repo.save_revision(key, {
        "title": "修订", "content": "修订中的正文", "base_updated_at": live["updated_at"],
    })
    image = image_cleanup.UPLOAD_DIR / key / "cover.png"
    image.parent.mkdir(parents=True)
    image.write_bytes(b"image")
    fail_index_replace()
    with pytest.raises(OSError):
        await repo.delete_article(key)
    assert (await repo.get_article_by_id(key))["content"] == "正文"
    assert await repo.get_revision(key) == copy
    assert image.read_bytes() == b"image"


def test_interrupted_markdown_write_keeps_original_bytes(monkeypatch):
    repo.POSTS_DIR.mkdir()
    markdown = repo.POSTS_DIR / "old.md"
    markdown.write_bytes(b"original\r\n")

    def interrupted_write(path, *args, **kwargs):
        path.write_bytes(b"partial")
        raise OSError("模拟写入中断")

    monkeypatch.setattr(Path, "write_text", interrupted_write)
    with pytest.raises(OSError):
        repo._frontmatter_dump_file(markdown, "新正文", {"title": "新文章"})
    assert markdown.read_bytes() == b"original\r\n"
    assert list(repo.POSTS_DIR.iterdir()) == [markdown]
