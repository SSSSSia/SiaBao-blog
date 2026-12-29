# 云服务器部署指南

本文档基于当前仓库实际配置（React + FastAPI + Docker + Nginx），用于在 Linux 云服务器部署生产环境。

## 1. 部署前提

- 系统: Ubuntu 22.04+（其他 Linux 发行版同理）
- 资源建议: 2 vCPU / 2 GB RAM / 20 GB 磁盘
- 已开放端口: `22`, `80`, `443`
- 已创建自己的代码仓库
- 域名（可选，支持通过 IP 直接访问）

## 2. 安装 Docker 与 Compose

```bash
curl -fsSL https://get.docker.com | bash
sudo systemctl enable docker
sudo systemctl start docker

docker --version
docker compose version
```

## 3. 准备目录与代码

示例目录（可按需修改）:

```bash
sudo mkdir -p /root/blog
cd /root/blog

git clone <你的公开仓库地址> my-blog
cd my-blog
```

## 4. 准备生产环境变量

创建 `server/.env`（不要提交到 Git）:

```bash
cp server/.env.example server/.env
vim server/.env
```

关键项必须修改:

- `SECRET_KEY`
- `ADMIN_PASSWORD`
- `CORS_ORIGINS`
- `DEBUG=false`

推荐生成 `SECRET_KEY`:

```bash
openssl rand -hex 32
```

## 5. 数据目录策略

当前生产编排文件 `docker-compose.prod.yml` 采用宿主机挂载：
（示例目录）

- `/root/blog/sia-blog-content/server/data -> /app/data`
- `/root/blog/sia-blog-content/server/public -> /app/public`


你有两种选择:

1. 保持默认路径，创建对应目录并放置数据/配置。
2. 修改 `docker-compose.prod.yml` 中的绝对路径为你的实际路径。

建议将 `server/data` 与 `server/public` 放在私有内容仓库或独立备份目录，不放公开代码仓库。

**建议阅读：**
| 文档 | 说明 |
|-----|------|
| [数据迁移](./MIGRATION_GUIDE.md) | 双仓库迁移指南 |
| [数据备份](./AUTO_BACKUP_TO_GITHUB.md) | 设置定时任务自动备份用户数据 |

## 6. 启动生产服务

[GitHub Actions](GITHUB_ACTIONS_SETUP.md) 已包含构建和同步。手动部署时，先在开发机检出与服务器一致的提交，进入 `react-ui/` 运行 `npm ci` 和 `npm run build`，再将整个 `dist/` 同步到服务器的 `react-ui/dist/`。前端镜像和后端预渲染使用同一次构建的入口、资源文件和 Markdown 编译器。

```bash
cd /root/blog/my-blog
test -s react-ui/dist/index.html && test -s react-ui/dist/_server/markdown.js || exit 1
docker compose -f docker-compose.prod.yml --env-file server/.env up -d --build
```

查看状态与日志:

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f --tail=200
```

## 7. 健康检查

生产容器只在内部网络开放 5000 端口。进入后端容器检查服务与公开订阅。

```bash
docker compose -f docker-compose.prod.yml --env-file server/.env exec -T backend python -c "import urllib.request as http, xml.etree.ElementTree as xml; print(http.urlopen('http://127.0.0.1:5000/health').status); print(xml.parse(http.urlopen('http://127.0.0.1:5000/rss.xml')).getroot().tag)"
```

宿主机上检查 Nginx。

```bash
curl -f http://127.0.0.1/health
```

## 8. 域名与 HTTPS（可选）

项目支持两种访问模式：

| 模式 | 访问方式 | 说明 |
|------|----------|------|
| 无域名 | `http://服务器IP` | 仅 HTTP，适合快速部署或测试 |
| 有域名 | `https://your-domain.com` | HTTPS 加密，更安全，推荐生产使用 |

### 无域名模式

不设置 `DOMAIN` 环境变量，部署后直接通过 `http://服务器IP` 访问。

### 有域名模式

1. **配置 DNS 解析**

   为根域名与 `www` 子域名配置解析。文章规范链接、RSS 和站点地图默认使用 `https://www.<DOMAIN>`。

2. **设置 DOMAIN 环境变量**

   在 Compose 使用的 `server/.env` 和后端容器读取的私有环境文件中设置同一域名，填写根域名即可。
   ```
   DOMAIN=your-domain.com
   ```

3. **申请 SSL 证书**

   ```bash
   # 安装 certbot
   sudo apt install certbot

   # 申请证书（先停止服务）
   cd /root/blog/my-blog
   docker compose -f docker-compose.prod.yml down

   # 申请证书
   sudo certbot certonly --standalone -d your-domain.com -d www.your-domain.com

   # 重新启动服务
   docker compose -f docker-compose.prod.yml --env-file server/.env up -d --build
   ```

4. **自动续期**

   ```bash
   # 添加定时任务
   sudo crontab -e
   # 添加以下行
   0 3 * * * certbot renew --quiet && cd /root/blog/my-blog && docker compose -f docker-compose.prod.yml restart nginx
   ```

> **提示：** 后续想切换到有域名模式，只需在 `.env` 中设置 `DOMAIN` 并重新部署即可。

## 9. 更新发布流程

推送到 `main` 后，在 [Actions](https://github.com/SSSSSia/SiaBao-blog/actions) 检查部署结果。仅文档和工作流变更默认跳过部署。手动更新时应先确认工作区没有未保存的改动，获取目标提交并按第 6 节重新同步对应的构建产物。

上线后检查 `/rss.xml` 和 `/sitemap.xml` 返回 XML，抽查一条可读文章链接和原 ID 地址。文章应显示同一标题和正文，未发布的地址应返回 HTTP 404。私有内容目录与派生静态页分开存放，正常发文无需重新部署。
