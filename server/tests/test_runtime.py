"""生产镜像、CI、项目元数据和本地解释器使用同一最低版本与依赖。"""
import tomllib
from pathlib import Path

SERVER = Path(__file__).resolve().parents[1]


def test_ci_image_project_and_lock_have_one_python_baseline():
    version = (SERVER / ".python-version").read_text().strip()
    project = tomllib.loads((SERVER / "pyproject.toml").read_text("utf-8"))
    lock = tomllib.loads((SERVER / "uv.lock").read_text("utf-8"))
    assert version == "3.11"
    assert project["project"]["requires-python"] == lock["requires-python"] == ">=" + version
    assert f"FROM python:{version}-slim" in (SERVER.parent / "Dockerfile.backend").read_text("utf-8")
    workflow = (SERVER.parent / ".github/workflows/deploy.yml").read_text("utf-8")
    assert "python-version-file: server/.python-version" in workflow
    requirements = {r.strip() for r in (SERVER / "requirements.txt").read_text().splitlines()
                    if r.strip() and not r.startswith("#")}
    assert requirements == set(project["project"]["dependencies"] + project["dependency-groups"]["dev"])
    assert "httpx>=0.28.0" in project["project"]["dependencies"]
