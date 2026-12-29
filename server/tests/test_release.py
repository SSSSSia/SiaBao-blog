"""隔离发布演练。本地替换 Docker 命令，Actions 在同一用例中使用真实容器。"""
import os
import shutil
import subprocess
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "ops" / "activate.sh"
REAL_DOCKER = os.getenv("SIABAO_CONTAINER_DRILL") == "1" and os.getenv("GITHUB_ACTIONS") == "true"


def write(file, text):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text + "\n", encoding="utf-8", newline="\n")


def build_dist(path, name):
    write(path / "index.html", f'<script src="/assets/index-{name}.js"></script>')
    write(path / "assets" / f"index-{name}.js", f'console.log("{name}")')
    write(path / "_server/markdown.js", "export default {}")


@pytest.fixture
def release(tmp_path):
    root = tmp_path / "demo"
    root.mkdir()
    env = dict(os.environ, COMPOSE_PROJECT_NAME="siabao-drill-" + str(os.getpid()),
               RELEASE_HEALTH_TRIES="4", MSYS2_ARG_CONV_EXCL="*")
    git = shutil.which("git")
    bash = str(Path(git).parents[1] / "bin/bash.exe") if os.name == "nt" else "bash"

    def run(*args, success=True):
        result = subprocess.run(args, cwd=root, env=env, capture_output=True, check=False, text=True,
                                encoding="utf-8", errors="replace", timeout=180)
        assert (result.returncode == 0) == success, (args, result.stdout[-800:], result.stderr[-900:])
        return result.stdout.strip()

    def commit(name):
        run(git, "add", "compose-test", "docker-compose.prod.yml")
        run(git, "commit", "-qm", name)
        return run(git, "rev-parse", "HEAD")

    run(git, "init", "-q", "-b", "main")
    run(git, "config", "user.name", "Release test")
    run(git, "config", "user.email", "test@example.invalid")
    write(root / "docker-compose.prod.yml", """services:
  frontend:
    build: {context: ., dockerfile: compose-test/Frontend}
  backend:
    build: {context: ., dockerfile: compose-test/Backend}
  nginx:
    image: nginx:alpine
    ports: ["127.0.0.1:80:80"]
    volumes: ["./compose-test/health:/usr/share/nginx/html/health:ro"]""")
    write(root / "compose-test/Frontend", "FROM nginx:alpine\nCOPY react-ui/dist/ /usr/share/nginx/html/")
    write(root / "compose-test/Backend", """FROM python:3.11-slim
WORKDIR /test
COPY compose-test/api/ ./
CMD ["python", "-m", "http.server", "5000"]""")
    write(root / "compose-test/health", "healthy")
    write(root / "compose-test/api/health", '{"data":{"status":"ok"}}')
    sitemap = root / "compose-test/api/sitemap.xml"
    write(sitemap, "<urlset/>")
    write(root / "server/.env", "SENTINEL=preserved")
    write(root / "server/data/protected", "unchanged")
    dist = root / "react-ui/dist"
    build_dist(dist, "old")
    before = commit("old")
    write(sitemap, "corrupt")
    bad = commit("broken sitemap")
    write(sitemap, "<urlset><url/></urlset>")
    good = commit("repaired")
    run(git, "reset", "--keep", before)
    compose = ("docker", "compose", "--env-file", "server/.env", "-f", "docker-compose.prod.yml")
    if REAL_DOCKER:
        run(*compose, "up", "-d", "--build")
    else:
        fake = root / "fake"
        env["PATH"] = str(fake) + os.pathsep + env["PATH"]
        write(fake / "docker", """#!/usr/bin/env bash
set -eu
echo "$*" >> actions
case " $* " in
  *" ps "*) echo container;;
  *" inspect "*) echo sha256:demo;;
  *" build "*) test -s react-ui/dist/assets/index-old.js; test ! -e fail-build;;
  *" exec "*) cat >/dev/null; grep -q urlset compose-test/api/sitemap.xml;;
esac""")
        write(fake / "curl", "#!/usr/bin/env bash\necho healthy")
        write(fake / "sleep", "#!/usr/bin/env bash\nexit 0")
        for command in fake.iterdir():
            command.chmod(0o755)

    def activate(sha, name, attempt, success):
        stage = root / f".git/siabao-{attempt}-1"
        build_dist(stage / "dist", name)
        command = [bash]
        if not REAL_DOCKER:
            # Git Bash 启动时会把自带的 curl 和 sleep 放到 Windows PATH 前面。
            command.extend(["-c", 'export PATH="$PWD/fake:$PATH"; source "$0" "$@"'])
        return run(*command, SCRIPT.as_posix(), sha, f"{attempt}-1", success=success)

    try:
        yield root, before, bad, good, run, activate, compose
    finally:
        if REAL_DOCKER:
            run(*compose, "down", "--remove-orphans")


def test_bad_health_restores_running_images_commit_and_assets_then_can_redeploy(release):
    root, before, bad, good, run, activate, compose = release
    if REAL_DOCKER:
        images = run(*compose, "images", "-q").splitlines()
    start = time.monotonic()
    output = activate(bad, "broken", 1, False)
    assert "Rollback verified" in output
    elapsed = time.monotonic() - start
    assert run("git", "rev-parse", "HEAD") == before
    assert (root / "react-ui/dist/assets/index-old.js").is_file()
    assert not (root / "react-ui/dist/assets/index-broken.js").exists()
    if REAL_DOCKER:
        assert sorted(images) == sorted(run(*compose, "images", "-q").splitlines())
    else:
        assert "rollback.yml" in (root / "actions").read_text()
    print(f"Rollback drill passed, containers={REAL_DOCKER}, {elapsed:.2f}s")
    output = activate(good, "current", 2, True)
    assert "Deployment Complete" in output
    assert run("git", "rev-parse", "HEAD") == good
    assert (root / ".git/siabao-previous/dist/assets/index-old.js").is_file()
    assert (root / "react-ui/dist/assets/index-current.js").is_file()
    assert not (root / "react-ui/dist/assets/index-old.js").exists()
    if REAL_DOCKER:
        for name in ("old", "current"):
            run(*compose, "exec", "-T", "frontend", "test", "-s", f"/usr/share/nginx/html/assets/index-{name}.js")
    assert (root / "server/.env").read_text().strip() == "SENTINEL=preserved"
    assert (root / "server/data/protected").read_text().strip() == "unchanged"


@pytest.mark.skipif(REAL_DOCKER, reason="构建错误由本地替身模拟")
def test_failed_build_restores_workspace_without_restarting_old_containers(release):
    root, before, _, good, run, activate, _ = release
    (root / "fail-build").touch()
    activate(good, "current", 3, False)
    assert run("git", "rev-parse", "HEAD") == before
    assert (root / "react-ui/dist/assets/index-old.js").is_file()
    assert " up " not in (root / "actions").read_text()
