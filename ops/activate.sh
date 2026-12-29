#!/usr/bin/env bash
# 在已验证提交的工作树根目录执行。候选产物由 CI 上传到本次运行的独立目录。
set -euo pipefail
expected=$1
token=$2
[[ "$expected" =~ ^[a-f0-9]{40}$ && "$token" =~ ^[0-9]+-[0-9]+$ ]] || exit 2
stage=".git/siabao-$token"
snapshot="$stage/prior"
retained=".git/siabao-previous"
dist=react-ui/dist
root=$(pwd -P)
[[ -d .git && ! -L .git && ! -L "$stage" && "$(cd "$stage" && pwd -P)" == "$root/$stage" ]]
[[ ! -e "$snapshot" && ! -L "$retained" && ! -L "$dist" && ! -L react-ui ]]
[[ -f server/.env && -s "$stage/dist/index.html" && -s "$stage/dist/_server/markdown.js" ]]
before=$(git rev-parse --verify HEAD)
git merge-base --is-ancestor "$before" "$expected" || { echo "拒绝过期或分叉的发布"; exit 1; }
git diff --quiet && git diff --cached --quiet || { echo "工作树存在未提交修改"; exit 1; }

# 当脚本位于即将替换的目录内时也能完整读到回退逻辑。
compose() {
  docker compose --env-file "$root/server/.env" -f docker-compose.prod.yml "${override[@]}" "$@"
}

entry_for() {
  sed -n 's|.*src="\(/assets/index-[a-zA-Z0-9_-]*\.js\)".*|\1|p' "$1/index.html" | head -n 1
}

probe() {
  local entry
  entry=$(entry_for "$dist") || return 1
  [[ -n "$entry" && -s "$dist$entry" ]] || return 1
  curl -fsS --max-time 5 http://127.0.0.1/health | grep -q 'healthy' || return 1
  compose exec -T backend python - "$entry" <<'PY'
import json
import sys
import urllib.request
import xml.etree.ElementTree as xml

def get(url):
    with urllib.request.urlopen(url, timeout=8) as response:
        return response.read()

api = "http://127.0.0.1:5000/"
if json.loads(get(api + "health"))["data"]["status"] != "ok":
    raise RuntimeError("backend")
if xml.fromstring(get(api + "sitemap.xml")).tag.split("}")[-1] != "urlset":
    raise RuntimeError("sitemap")
entry = sys.argv[1]
if entry.encode() not in get("http://frontend/"):
    raise RuntimeError("entry mismatch")
js = get("http://frontend" + entry)
if not js.strip() or js.lstrip().startswith(b"<"):
    raise RuntimeError("missing script")
PY
}

wait_healthy() {
  local n
  for ((n=1; n<=${RELEASE_HEALTH_TRIES:-12}; n++)); do
    if probe >"$stage/probe.log" 2>&1; then
      echo "Nginx, backend, entry script and sitemap health check passed"
      return 0
    fi
    sleep 2
  done
  echo "Service health check failed"
  tail -n 5 "$stage/probe.log" >&2
  return 1
}

entry=$(entry_for "$stage/dist")
[[ -n "$entry" && -s "$stage/dist$entry" ]] || { echo "前端入口脚本缺失"; exit 1; }
mkdir "$snapshot"
printf '%s\n' "$before" > "$snapshot/commit"
override=()
services=(frontend backend nginx)
saved=0
printf 'services:\n' > "$snapshot/rollback.yml"
for service in "${services[@]}"; do
  cid=$(compose ps -aq "$service")
  [[ -n "$cid" ]] || continue
  image=$(docker inspect --type container --format '{{.Image}}' "$cid")
  ref="siabao-rollback-$service:$before"
  docker image tag "$image" "$ref"
  printf '  %s:\n    image: "%s"\n' "$service" "$ref" >> "$snapshot/rollback.yml"
  saved=$((saved + 1))
done
if ((saved != 0 && saved != 3)); then
  echo "现有服务不完整，停止切换"
  exit 1
fi
if ((saved)) && [[ ! -s "$dist/index.html" || ! -s "$dist/_server/markdown.js" ]]; then
  echo "缺少可用于回退的旧版静态资源"
  exit 1
fi

changed=0
started=0
rollback() {
  echo "Rollback to $before"
  if ((changed)); then
    if [[ -d "$dist" ]]; then mv "$dist" "$stage/rejected" || return 1; fi
    if [[ -d "$snapshot/dist" ]]; then mv "$snapshot/dist" "$dist" || return 1; fi
  fi
  git reset --keep "$before" || return 1
  if ((started)); then
    ((saved == 3)) || { echo "首次安装没有可恢复的旧容器"; return 1; }
    override=(-f "$snapshot/rollback.yml")
    compose up -d --no-build --pull never --force-recreate || return 1
    wait_healthy || return 1
  fi
  echo "Rollback verified"
}

finish() {
  local result=$?
  trap - EXIT HUP INT TERM
  if ((result != 0)); then
    if ! rollback; then
      echo "Rollback failed. Recovery files retained under $stage" >&2
      exit 2
    fi
  fi
  # 只清理本次临时目录，保留上个版本、内容仓库和 Docker 数据卷。
  if [[ -d "$stage" && "$(cd "$stage" && pwd -P)" == "$root/.git/siabao-$token" ]]; then
    rm -rf -- "$stage"
  fi
  exit "$result"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

git reset --keep "$expected"
git update-ref refs/remotes/origin/main "$expected"
echo "Using verified commit $expected"
mkdir -p react-ui
if [[ -d "$dist" ]]; then mv "$dist" "$snapshot/dist"; fi
changed=1
mkdir -p "$dist/assets"
# 镜像额外携带上一版哈希资源，解决发布时已打开标签页的异步加载。
if [[ -d "$snapshot/dist/assets" ]]; then cp -a "$snapshot/dist/assets/." "$dist/assets/"; fi
cp -a "$stage/dist/." "$dist/"
compose build frontend backend
# 工作树只留纯净新产物，防止每次构建都继续累积历史资源。
mv "$dist" "$stage/build"
mv "$stage/dist" "$dist"
started=1
compose up -d --no-build --force-recreate
wait_healthy

if [[ -d "$retained" ]]; then mv "$retained" "$stage/retired"; fi
mv "$snapshot" "$retained"
trap - HUP INT TERM
if [[ -s "$stage/retired/commit" ]]; then
  old=$(cat "$stage/retired/commit") || old=""
  if [[ "$old" =~ ^[a-f0-9]{40}$ && "$old" != "$before" ]]; then
    for service in "${services[@]}"; do
      docker image rm "siabao-rollback-$service:$old" >/dev/null 2>&1 || true
    done
  fi
fi
echo "=== Deployment Complete ==="
