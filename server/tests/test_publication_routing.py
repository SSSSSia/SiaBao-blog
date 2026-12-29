"""开发和生产都通过同一组网关规则访问公开 HTML、API 及静态资源。"""
import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize("compose,config", [
    ("docker-compose.yml", "nginx.http-only.conf"),
    ("docker-compose.prod.yml", "nginx.http-only.conf"),
    ("docker-compose.prod.yml", "nginx.https.conf"),
])
def test_gateway_routes(compose, config):
    services = yaml.safe_load((ROOT / compose).read_text(encoding="utf-8"))["services"]
    gateway = services["nginx"]
    assert any(item.startswith(f"./docker/nginx/{config}:") for item in gateway["volumes"])
    port = next(item.split("=")[1] for item in services["backend"]["environment"] if item.startswith("PORT="))
    if compose == "docker-compose.yml":
        assert "5173:80" in gateway["ports"]
        assert f"9090:{port}" in services["backend"]["ports"]

    text = (ROOT / "docker/nginx" / config).read_text(encoding="utf-8")
    assert f"server backend:{port};" in text
    routes = re.findall(r"location ~ (\S+) \{[^}]*proxy_pass http://backend;", text)
    for path in ("/articles/key", "/posts/中文", "/sitemap.xml", "/robots.txt"):
        assert any(re.match(pattern, path) for pattern in routes)
    for path in ("/articles", "/articles/", "/admin/articles/key/edit", "/assets/index.js", "/rss.xml", "/sitemapXxml"):
        assert not any(re.match(pattern, path) for pattern in routes)
    assert re.search(r"location = /rss\.xml\s*\{\s*return 410;", text)
