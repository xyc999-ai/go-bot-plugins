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

Go Bot 读取 [catalog.json](catalog.json)，通过 pnpm 安装选定版本，交给 Host 的
共享 Cordis 运行环境加载。新发布版本只提示可更新，不会自动替换已安装版本。

## 可选的后台事件通知

本轮仅 GitHub PR 与 Gmail 使用上游原生接收能力，要求新版 Host 支持
`ctx.host.proactive.notify`。其他插件不变。插件提交结构化事实，由后台研究
决定是否触达用户，不需要插件生成 AI 摘要。

- **GitHub**：在聊天中要求关注具体 github.com PR，`pull_request_events` 工具
  支持 watch/unwatch/list，内部运行 `gh event listen --follow`。每次启用期间最多
  二十个监听，停用或断开账号后停止。不支持命令或事件访问只影响监听，不阻塞
  普通 GitHub 任务，也不改用自建业务轮询。
- **Gmail**：在 Google Workspace 的「账号与授权」中选择独立的
  **Gmail notifications**。先在桌面 OAuth 客户端所属项目启用 Gmail API 和
  Cloud Pub/Sub API。插件从原始客户端 JSON 读取项目，自动创建并命名专用 topic
  和 Pull subscription，通过上游原生初始化授予 Gmail 发布权限，无需填写
  资源名称。原生 gws 接收命令需要额外的 Gmail modify、Pub/Sub OAuth scopes，
  账号还需要创建/管理这些资源及消费订阅的 IAM 权限。权限不足只使这个可选流程
  失败，不阻塞普通连接或查询。只上报 INBOX 新邮件的元数据及有界 snippet，
  不监听 Calendar/Drive 或已读/标签变更。断开通知保留账号并停止邮箱 watch；
  唯一的插件定时器用于 watch 续期，邮件接收交给原生 `+watch`。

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

发布时同时递增 package.json 与 plugin.json 的版本，在 GitHub Actions 中手动
运行 **Publish plugins**，选择单个插件或全部插件。工作流直接在临时 Linux 运行器中通过官方
方式准备原始 Skills，再执行 `npm pack`，上传 `<插件>-v<版本>` Release；完整上传
成功后才更新市场清单，保留历史版本。展示文案、图标和教程取自 plugin.json。

也可在 Linux 本地预览安装包。此步骤会全局安装官方 CLI 并准备 Skills，但不会发布或修改市场；正常发布使用 Actions 临时运行器，无需本地准备：

```bash
bash scripts/prepare-upstream.sh
node scripts/catalog.mjs pack all out
```

结果位于 `out/<插件>/`，包括 tgz、展示资源及自动生成的 release.json。
生成物和打包阶段复制的上游 Skills 不进入 Git。已发布包与资源不能覆盖；需要修改
时发布新版本。若包已上传但清单未提交，可以重试工作流，工具会核对已完成的发布。

插件接口见主仓库 [SDK 文档](https://github.com/xyc999-ai/go-bot/tree/main/extensions/sdk)。
仓库采用 MIT，各插件保留上游许可和第三方声明。

维护者也可以推送显式的批次发布标签来发布全部包，例如 `git tag plugins-release-20261126 && git push origin plugins-release-20261126`。普通代码提交不会发布安装包。
