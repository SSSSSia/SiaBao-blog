#!/usr/bin/env bash
# 只安装按连接启动的本机入口，不创建定时任务、不执行上传。
set -euo pipefail
root=$(pwd -P)
[[ "$root" =~ ^/[a-zA-Z0-9_./-]+$ && -f ops/backup_request.py && -d /run/systemd/system ]]
install -d -m 0700 /root/blog/.siabao-ops
unit=/etc/systemd/system/siabao-backup
install -m 0644 ops/siabao-backup.socket "$unit.socket"
sed "s|@APP_ROOT@|$root|g" ops/siabao-backup@.service > "$unit@.service"
systemctl daemon-reload
systemctl enable --now siabao-backup.socket

# 从容器的只读挂载验证套接字可达、服务代码可加载和仓库分支配置正确。
docker compose --env-file server/.env -f docker-compose.prod.yml exec -T backend python - <<'PY'
import socket

with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(10)
    client.connect("/run/siabao/backup.sock")
    client.sendall(b"ping\n")
    if client.makefile("rb").readline(32) != b"ready\n":
        raise RuntimeError("Backup socket not ready")
print("Backup socket read-only check passed")
PY
