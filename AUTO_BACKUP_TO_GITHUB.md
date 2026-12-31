# 私有内容备份与恢复

代码发布和数据备份分开执行。站点内容可能包含未发布的文章、评论邮箱和回收站图片。使用既有的私有 Git 仓库，先确认 `origin` 属于站点维护者并保持私有。脚本只使用该仓库已有的远端，不创建仓库，不改 SSH 配置。

## 首次核验

服务器需要支持 `git commit --pathspec-from-file` 的 Git 和 Python 3.8 或以上版本。脚本只使用标准库。示例沿用生产 Compose 的目录和 `main` 分支，已有 `master` 分支的仓库可指定 `--branch master`。

```bash
cd /root/blog/SiaBao-blog
python3 ops/content_backup.py verify /root/blog/sia-blog-content
```

每次代码发布成功后，服务器会运行一次只读核验。它比较远端分支、当前提交和需备份的文件，不拉取、提交或推送文章。核验未通过会在日志中提示，已正常运行的站点保持在线。

- `verified` 表示核验时远端分支与本地提交一致，内容没有待备份变更。
- `pending` 表示存在待提交内容或未推送的提交。待提交内容包含暂存区里已删除的文件。查看最近一次完整核验时间，确认既有备份任务是否按计划运行。
- `failed` 表示远端不可达、分支分叉、文件损坏或检查未完成。先排查原因，避免强制推送。
- 没有回执时无法确定最近一次核验结果。仅运行 `verify` 不会生成一次成功备份的记录。

## 从仪表盘手动备份

登录管理后台，在仪表盘展开「站点运行正常」或「需关注」，找到「内容备份」。两项操作都需要管理员登录和单独确认。

- **立即备份** 将服务器上的内容同步到既有内容仓库的 `origin/main`。使用前请在 GitHub 确认目标仓库属于自己且为私有。页面显示任务进度，收到服务器确认后可离开。成功表示当次备份已核对远端提交和工作区，Git 协议无法核验仓库可见性。如果提交时断网，请先刷新仪表盘核对手动任务时间和结果。
- **下载备份** 在服务器临时生成 `siabao-content-年月日-时分秒.zip`（北京时间），通过浏览器接收后保存到本机。ZIP 未加密，包含草稿、历史、评论及媒体等私有数据，请妥善保管。下载不会推送仓库或更新远端备份时间。若打包时文件发生变化，请稍后重试。
- **重新检查** 读取备份回执并检查站点，不发起同步。同步、原有备份任务和部署核验共用一把锁。

两种备份使用同一份范围清单，归档根目录是 `server/data` 和 `server/public`，排除密钥、环境文件、缓存和匿名访问统计。浏览器里未提交的草稿不在服务器上。恢复 ZIP 时，先解压到新的私有目录并核对文章和图片，沿用下方恢复演练的检查步骤，不要直接覆盖生产目录。

### 暂存区与提交失败排查

仪表盘中的“上次手动备份”保留当次失败的具体阶段。旧版回执仅记录成败，可参考上方最近一次核验。暂存区提示中的“删除”“暂存后又修改”“冲突”是前面文件分类的子集，不能加到文件总数中。核验报告仅含分类及数量，文件名和正文应留在受信任的服务器终端。

在生产服务器的私有内容仓库中做只读排查，先看暂存区相对最近提交的差异，再看工作目录相对暂存区的差异。

```bash
cd /root/blog/sia-blog-content
git --no-optional-locks status --short --branch
git diff --cached --name-status --no-renames
git diff --name-status --no-renames
git ls-files --unmerged
git -c user.useConfigOnly=true var GIT_AUTHOR_IDENT >/dev/null
git -c user.useConfigOnly=true var GIT_COMMITTER_IDENT >/dev/null
```

打算发布的版本与原暂存版本可能不同。检查删除项和暂存后又改动的文件，确认处理方式前不要批量清空暂存区、覆盖工作目录或强制推送。需要单独留存当前站点时可以下载 ZIP，它只包含当前文件，无法代替旧暂存区副本。

若服务器没有可用的提交身份，备份只为本次提交指定 `SiaBao Backup`，不写入全局或仓库配置。新文件先用 `git add -N` 登记路径，再由 `git commit --only` 一次提交校验过的清单。失败后可能留下新增文件的登记标记，文件内容不会因此进入暂存区。若仍显示“本地提交失败”，检查提交钩子、签名要求、目录写权限和空间。若显示“推送未成功”，检查远端写权限和连接，已有本地提交可以直接重试。

### 生产接入

Actions 在容器通过健康检查后执行 `bash ops/install_backup_socket.sh`。Linux 服务器需支持 systemd，部署用户需具备安装项目服务的权限，内容仓库和 SSH 配置沿用原设置。脚本配置本机 `siabao-backup.socket`，仅通过容器现有的只读挂载访问，连接时启动一次 `siabao-backup@.service`。服务只接受探测或固定的备份请求，容器拿不到宿主机的 SSH 密钥和 Git 目录。发布探测仅检查入口和仓库配置，不上传内容。任务回执单独写入 `/root/blog/.siabao-ops/manual.json`，不会被日常核验覆盖。

若入口不可用，检查 `systemctl status siabao-backup.socket`、`journalctl -u 'siabao-backup@*'` 及只读挂载。可通过 `systemctl disable --now siabao-backup.socket` 停用入口，下次生产部署会重新启用。本地开发无需配置该服务，可以独立进行 ZIP 下载。在其他位置运行命令行脚本时，请保留仓库相对路径下的 `server/app/services/backup_scope.py`。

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
