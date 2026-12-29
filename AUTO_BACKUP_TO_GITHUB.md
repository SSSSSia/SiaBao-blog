# 私有内容备份与恢复

代码发布和数据备份分开执行。站点内容可能包含未发布的文章、评论邮箱和回收站图片。使用既有的私有 Git 仓库，先确认 `origin` 属于站点维护者并保持私有。脚本只使用该仓库已有的远端，不创建仓库，不改 SSH 配置。

## 首次核验

服务器需要 Git 和 Python 3.8 或以上版本。脚本只使用标准库。示例沿用生产 Compose 的目录和 `main` 分支，已有 `master` 分支的仓库可指定 `--branch master`。

```bash
cd /root/blog/SiaBao-blog
python3 ops/content_backup.py verify /root/blog/sia-blog-content
```

每次代码发布成功后，服务器会运行一次只读核验。它比较远端分支、当前提交和需备份的文件，不拉取、提交或推送文章。核验未通过会在日志中提示，已正常运行的站点保持在线。

- `verified` 表示核验时远端分支与本地提交一致，内容没有待备份变更。
- `pending` 表示存在待提交内容或未推送的提交。待提交内容包含暂存区里已删除的文件。查看最近一次完整核验时间，确认既有备份任务是否按计划运行。
- `failed` 表示远端不可达、分支分叉、文件损坏或检查未完成。先排查原因，避免强制推送。
- 没有回执时无法确定最近一次核验结果。仅运行 `verify` 不会生成一次成功备份的记录。

## 接入既有备份任务

维护者确认内容目录、分支、私有远端和原调度后，保留现有的运行时间与日志重定向，将原脚本的拉取、提交与推送部分换为下面一条命令。不要同时运行两个写入任务。

```bash
python3 /root/blog/SiaBao-blog/ops/content_backup.py backup /root/blog/sia-blog-content
```

1. 对照索引和正文，检查文章地址标识、时间、历史、修订和专栏的关键字段。拒绝符号链接、分叉分支、已有暂存内容和待推送的越界提交。
2. 只纳入 `server/data` 下的文章、索引、修订、历史、评论、专栏、站点设置、点赞、浏览和媒体回收站，以及 `server/public` 下的公开资源。临时文件、探索缓存、匿名统计和环境变量不纳入新提交。旧版已经提交的敏感内容需单独排查，密钥应独立保管。
3. 无新改动时仍检查上次未推送的提交。每轮推送后重新读取远端分支，远端异常最多尝试三次。以最后一次的实际结果为准，推送失败会标为 `failed`。禁止自动合并、覆盖远端或清理生产数据。
4. 结果原子写入 `/root/blog/.siabao-ops/backup.json`。生产后端仅以只读方式挂载该目录，未挂载 Git 或 SSH 密钥。状态文件只包含结果、时间、模式、次数和待备份文件的分类计数，不保留具体文件名或私人内容。自定义路径可传 `--state`，同时调整 Compose 只读挂载。

遇到 `ignored` 时核对私有仓库的忽略规则，尤其是新增的历史和修订目录。遇到 `staged` 或 `scope` 时先审阅暂存区和未推送的历史。遇到 `diverged` 时先另存完整工作目录，再人工核对两端提交。不要使用强制推送覆盖历史。

## 隔离恢复

恢复读取已配置的远端分支，先核对提交号，再在一个全新目录解出内容。目标目录必须在仓库之外且尚不存在。操作不会改动线上文件、备份回执和定时任务。

```bash
cd /root/blog/SiaBao-blog
python3 ops/content_backup.py restore /root/blog/sia-blog-content --target /root/blog/restore-review
cd server
python -m app.services.article_index --data-dir /root/blog/restore-review/server/data
```

最后一条使用后端 Python 3.11 环境，默认仅检查索引。逐项核对正文、公开与草稿数量、历史版本、图片、评论、专栏、配置和环境变量。正式切换前暂停写入、另外保留旧数据副本，再由维护者确认恢复点。演练期间不要把目标指向生产挂载目录。

## 开发环境复现

在 `server/` 运行 `python -m pytest -q -s tests/test_content_backup.py tests/test_release.py`。测试使用临时裸仓库和合成数据，验证远端拒绝、重试、未推送提交、恢复内容逐字节一致和失败回退。恢复演练会在隔离的 FastAPI 应用中核对文章列表、正文、公开链接、专栏、版本、图片、站点地图、评论和配置，再恢复一张回收站图片并继续编辑修订稿，确认公开正文不变。GitHub Actions 在连接生产服务器之前，另用临时 Docker 服务验证回滚。
