"""所有图片、正文、索引和修订都在本次测试的临时目录中创建。"""
import pytest

from app.services import file_repository as repo, image_cleanup


@pytest.fixture
async def owner(tmp_path, monkeypatch):
    for key, name in (("DATA_DIR", "."), ("POSTS_DIR", "posts"),
                      ("INDEX_FILE", "index.json"), ("LIKES_FILE", "likes.json"),
                      ("VIEWS_FILE", "views.json")):
        monkeypatch.setattr(repo, key, tmp_path / name)
    monkeypatch.setattr(image_cleanup, "UPLOAD_DIR", tmp_path / "uploads")
    post = await repo.create_article({"title": "原文", "status": "published", "content": "正文"})
    directory = image_cleanup.UPLOAD_DIR / post["id"]
    directory.mkdir(parents=True)
    for name in ("used.png", "unused.jpg"):
        (directory / name).write_bytes(b"image")
    return post, directory


@pytest.mark.parametrize("operation", ["save", "delete"])
@pytest.mark.parametrize("source", ["post", "revision"])
async def test_shared_images_survive_but_unused_images_are_cleaned(owner, operation, source):
    post, directory = owner
    link = f"/public/uploads/{post['id']}/used.png"
    if source == "post":
        await repo.create_article({"title": "另一篇草稿", "content": f"![图]({link})"})
    else:
        other = await repo.create_article({"title": "另一篇文章", "status": "published"})
        await repo.save_revision(other["id"], {
            "title": "修订", "base_updated_at": other["updated_at"],
            "content": f'<img src="https://www.siabao.top{link}?v=1">',
        })

    if operation == "save":
        await repo.update_article(post["id"], {
            "status": "published", "base_updated_at": post["updated_at"], "content": "新正文",
        })
    else:
        assert await repo.delete_article(post["id"])

    assert (directory / "used.png").read_bytes() == b"image"
    assert not (directory / "unused.jpg").exists()


async def test_current_absolute_image_and_own_revision_are_preserved(owner):
    post, directory = owner
    prefix = f"/public/uploads/{post['id']}"
    await repo.save_revision(post["id"], {
        "title": "修订", "base_updated_at": post["updated_at"],
        "content": f"![新增]({prefix}/unused.jpg)",
    })
    image_cleanup.cleanup_article_images(
        post["id"], f"![原图](https://www.siabao.top{prefix}/used.png)"
    )
    assert (directory / "used.png").exists()
    assert (directory / "unused.jpg").exists()


async def test_missing_original_during_save_skips_cleanup(owner):
    post, directory = owner
    (repo.POSTS_DIR / f"{post['id']}.md").unlink()
    assert image_cleanup.cleanup_article_images(post["id"], "正文")["deleted_count"] == 0
    assert (directory / "used.png").exists()


@pytest.mark.parametrize("operation", ["save", "delete"])
@pytest.mark.parametrize("broken", ["index", "post", "revision"])
async def test_incomplete_scan_never_deletes_files(owner, operation, broken):
    post, directory = owner
    other = await repo.create_article({"title": "另一篇文章", "content": "正文"})
    if broken == "index":
        repo.INDEX_FILE.write_bytes(b"{")
    elif broken == "post":
        (repo.POSTS_DIR / f"{other['id']}.md").write_bytes(b"\xff")
    else:
        revisions = repo.DATA_DIR / "revisions"
        revisions.mkdir()
        (revisions / f"{other['id']}.json").write_bytes(b"{")

    if operation == "save":
        assert image_cleanup.cleanup_article_images(post["id"], "正文")["deleted_count"] == 0
    else:
        assert image_cleanup.delete_images_by_article(post["id"]) == 0
    assert (directory / "unused.jpg").exists()

async def test_version_keeps_images_after_revision_is_discarded(owner):
    post, directory = owner
    saved = await repo.save_revision(post["id"], {
        "title": "带图片的存档", "base_updated_at": post["updated_at"],
        "content": f"![图](/public/uploads/{post['id']}/used.png)",
    })
    await repo.discard_revision(post["id"], saved["revision_id"])
    image_cleanup.cleanup_article_images(post["id"], "正文")
    assert (directory / "used.png").exists()
