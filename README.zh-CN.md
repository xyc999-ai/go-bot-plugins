# Go Bot 插件

[English](README.md) · [简体中文](README.zh-CN.md)

[Go Bot](https://github.com/xyc999-ai/go-bot) 的经审核业务插件仓库。
插件安装包、图标、教程和市场清单独立发布，不再与 Controller、Host 镜像绑定。

| 插件 | 能力 |
| --- | --- |
| agent-browser | 浏览器自动化与原始上游 Skill |
| officecli | Word、PPT、Excel 处理及上游 Skills |
| x | 通过官方 CLI / MCP 使用 X |
| google-workspace | 通过 gws 使用邮件、云盘、日历与办公文档 |
| gemini-api | Google 原生 API CLI 与其原始 Agent 指令 |
| github | GitHub 官方 gh CLI、浏览器授权与原始 gh Skill |

## 使用

在 Go Bot 的插件市场中安装并启用插件，按需完成各插件提供的授权流程。
安装这些公开发布包不要求用户提供 GitHub 或 npm Token；用户账号凭证仍由自己的
Host 保存，不放入本仓库。

X、Google Workspace、Gemini API CLI 与 GitHub 的 CLI 原生凭证目录保存在账号
数据卷中。更换 Host 后，插件安装或启用会重建原生路径的软链接；凭证格式、刷新和
登出仍由各自 CLI 管理，停用保留文件。

Go Bot 读取 [最新 Release 目录](https://github.com/xyc999-ai/go-bot-plugins/releases/latest/download/catalog.json)，通过 pnpm 安装当前版本，交给 Host 的
共享 Cordis 运行环境加载。新发布版本只提示可更新，不会自动替换已安装版本。

## 可选的后台事件通知

本轮仅 GitHub PR 与 Gmail 使用上游原生接收能力，要求新版 Host 支持
`ctx.host.proactive.notify`。其他插件不变。插件提交结构化事实，由后台研究
决定是否触达用户，不需要插件生成 AI 摘要。

- **GitHub**：在聊天中要求关注具体 github.com PR，`pull_request_events` 工具
  支持 watch/unwatch/list，内部运行 `gh event listen --follow`。每次启用期间最多
  二十个监听，停用或断开账号后停止。不支持命令或事件访问只影响监听，不阻塞
  普通 GitHub 任务，也不改用自建业务轮询。
- **Gmail**：在普通 Google 账号入口选择「读写」，统一申请 Gmail modify 和
  Pub/Sub 权限，不再展示独立的 Gmail 通知授权入口，也无需单独进行 OAuth 授权。
  「只读」保持原有权限，不开启通知。缺少 Pub/Sub 权限的旧账号需重新选择「读写」
  授权一次。符合权限要求的账号连接后，插件自动启动原生监听。先在桌面 OAuth
  客户端所属项目启用 Gmail API 和 Cloud Pub/Sub API；插件从原始客户端 JSON
  读取项目，自动创建并命名专用 topic 和 Pull subscription，通过上游原生初始化
  授予 Gmail 发布权限。账号还需要创建/管理这些资源及消费订阅的 IAM 权限。
  API 或权限不足仅影响通知，不阻塞普通连接或查询。只上报 INBOX 新邮件的元数据
  及有界 snippet，不监听 Calendar/Drive 或已读/标签变更。停用插件或断开 Google
  账号后停止本地事件接收及 watch 续期；唯一的插件定时器用于 watch 续期，邮件
  接收交给原生 `+watch`。

配置依据：[Gmail 推送](https://developers.google.com/workspace/gmail/api/guides/push)、
[Pub/Sub IAM](https://docs.cloud.google.com/pubsub/docs/access-control)。
不新增通用 webhook 或重启事件补偿。

## 开发与发布

需要 Node.js 24.9+。发布准备直接在 GitHub Actions 临时 Linux 运行器执行，使用 Bash、Git 和 Python，不需要 Docker：

```bash
npm --prefix plugins/x ci --ignore-scripts
npm --prefix plugins/gemini-api ci --ignore-scripts
npm test
npm run check
```

每个 `plugins/<id>/` 是独立标准包。业务安装逻辑放在 package.json 的生命周期
脚本中；Cordis apply 仅检查并注册能力，停用不卸载 CLI。插件使用 Host 已提供的
框架实例，Cordis / SDK 类型放在开发依赖或可选 peer 中，不放入生产依赖。

插件代码或功能元数据变更时，同时递增 package.json 与 plugin.json 版本。
运行 **Publish plugins**，选择单个插件或 `all`。只为选中的插件准备上游 Skills 和安装包，
其他插件的包与展示资源直接复用上次发布。已发布过的相同版本按字节复制原始 tgz，
避免上游 Skills 的变化悄悄改变旧版本。首次完整发布需选择 `all`。

一次发布只生成一个 `plugins-<源码提交>-<运行编号>` Release，包含全部插件 tgz、一个 `assets.zip`
和完整的当前 `catalog.json`，不再回写源码仓库的目录文件。附件全部上传前保持草稿，
成功后才公开并设为 latest；失败草稿可续传，已发布附件不能覆盖。

Host 从 `releases/latest/download/catalog.json` 读取最新目录。市场文案、图标、教程
始终显示最新内容，不查询本地安装版本对应的展示信息。展示资源集中在 ZIP 的
`<插件 ID>/<文件名>` 中，Host 按需解压缓存到 `/tmp/go-bot/assets/plugins/`，不进入
账号数据卷；缓存清空可重新下载。客户端经 Controller 转发从自己的 Host 读取，
视频仍支持 HEAD、Range 和条件请求。健康安装保持不变，更新和损坏恢复都安装最新版。

Linux 本地打包预览（准备官方 CLI / Skill，不发布）：

```bash
bash scripts/prepare-upstream.sh x
node scripts/catalog.mjs pack x
```

生成物在 `out/<插件>/`，包含 tgz、展示资源和 release.json。发布脚本将它们合并为一份
完整发布。生成物、上游 Skill 副本和私人配置不进入 Git。

插件接口见主仓库 [SDK 文档](https://github.com/xyc999-ai/go-bot/tree/main/extensions/sdk)。
仓库采用 MIT，各插件保留上游许可和第三方声明。

维护者也可以推送显式的批次发布标签来发布全部包，例如 `git tag plugins-release-20261126 && git push origin plugins-release-20261126`。普通代码提交不会发布安装包。
