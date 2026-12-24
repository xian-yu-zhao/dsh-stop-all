# 开发与维护

面向要改代码、跑回归、发版或审阅文档的人。安装和使用看 [README.md](README.md)（[English](README.en.md)）；深度机制、范围定义和 Remote 数据形状看 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（[English](docs/DETAIL.md)）。

## 代码结构

| 路径 | 职责 |
|---|---|
| `lib/index.js` | Host 半：Cordis 插件 `stop-all`，发布 `stopAll` Remote 服务；解析树、规划范围、三遍停树、请求缓存与活动查询 |
| `lib/logic.js` | 无依赖纯函数：配置归一化、树根与成员判定、任务过滤、请求缓存、轮次表、同轮判断 |
| `client.js` | 浏览器半：远程贡献、工具栏按钮、右键范围菜单、快捷键、共享进行中状态、观察/重试状态机、双语词典 |
| `locale/*.json` | 插件详情的本地化文本；界面词典在 `client.js` 内 |
| `cordis.patch.yml` | bundle 自带的 Host 注册行；默认 `config: {}`，可选配置写在注释示例里 |
| `test/` | 不需要 DSH 桌面端或浏览器的回归：纯函数、假 Host、宿主场景、浏览器协议 VM |
| `docs/DETAIL*.md` | 双语深度说明：范围、Remote 契约、执行流程、降级、重试与配置 |
| `CHANGELOG.md` | 版本记录；README 只保留一行摘要 |
| `MARKETPLACE.md` | 社区条目与投稿状态，发版时不随 README 自动更新 |

## 本地检查

需要 Node.js 20+。测试不启动 DSH，也不连接真实 Gateway。

```powershell
npm run check      # 三个入口的语法检查
npm test           # smoke + integration + regression + client
npm run verify     # check + 全部测试
```

- `test/smoke.mjs`：纯函数，树归属、任务选择、缓存、轮次表、同轮判断。
- `test/integration.mjs`：用假 Cordis Context 装载 Host 半，断言 Remote 服务、原生根取消、子代理中断、任务归属与核验。
- `test/regression.mjs`：新增宿主场景，范围筛选、`includeJobs`、并发去重、`retryOf` 拒绝条件、活动查询并发上限与部分失败降级。
- `test/client.mjs`：在 `vm` 里执行 `client.js` 的协议段，覆盖范围、观察与重试判定、中英词典键和占位符一致。

这些测试只能证明代码在假对象上成立。**0.2.0 还没有在当前 DSH 0.3.0-rc.5 桌面端实机走查过**；发布前在真实桌面端逐项手测，并记录版本与结果。0.1.x 的实机基线是 DSH 44.7.0（当时内部包 0.2.x），不能当作 0.2.0 已验证的证据。

## 本地装载

用 `plugin_manager install_bundle` 安装，由它写 profile 的依赖与 bundle 登记，**不要手改 profile 的 `package.json` 或 `cordis.patch.yml`**。

```text
plugin_manager install_bundle link:D:\dsh-stop-all
```

- 改了 `cordis.patch.yml` 或在长会话里改版本，先 `remove_bundle` 再 `install_bundle`；只 `set_plugin` 不会重读 patch。
- profile 里不要出现第二条 `stop-all`：本包自己的 patch 已经带了一行，重复 id 会被加载器以 `entry <id> already exists in the target tree` 拒绝。
- 热重载会打断在跑的子代理并触发缓存重建，不在长会话中随手 toggle，优先开新会话前处理。

## 契约与版本红线

- 只声明 `engines.node`。**不要加 `engines.dsh`**：它比较的是 DSH 包版本而不是旧产品号，写错会让 profile 拒绝加载。
- Host 半不 import 任何 `@deepseek-ai/*` 包；浏览器半只从种子模块取 `react`、`zod`、`@deepseek-ai/dsh-client-ui-primitives`。
- Remote 契约是手写的：`StopAllService` 的 `typertRemote`、原型上的 `@deepseek-ai/dsh-typert-protocol/remote-methods` 标记与 `client.js` 的贡献必须同形。启动时拿内置 `agentTeams` 自检，失配只打警告；升级 DSH 后先核对标记、`typertRemote`、资源声明和重试/取消参数，再更新告警里的目标版本。没有实机验证不要替它宣称适配某个 0.3.0 版本。
- 浏览器侧带点的服务只能经 `ctx.inject(['remote.stopAll'], …)` 读取；从入口 context 直接读会让按钮静默消失。
- `stop` 的 `scope`、`includeJobs` 的“永不 kill”、`retryOf` 只沿原计划同轮同 owner、同 `requestId` 并发共享、活动并发 4 与超时降级都是对外契约。改任何一条同步修订 `docs/DETAIL.zh.md`、`docs/DETAIL.md`、`README.md`、`README.en.md` 与回归。

## 改文档

- 中文 `README.md` 是第一屏；`README.en.md` 是等价的完整英文版，不是摘要。两份都保留 `Version: \`x.y.z\`` 行，并与 `package.json`、当前 `CHANGELOG.md` 小节一致。
- 使用说明只给 `plugin_manager` 命令，不让读者手工编辑 profile。历史安装方式只在迁移提示里说明。
- 深度机制放 `docs/DETAIL*.md`，维护流程放本文件；README 只留概述与链接。`docs/` 与本文件在 `package.json` 的 `files` 中随 npm 包发布。
- 版本表述以证据为限：写当前开发环境和“尚未实机验证”，不把 0.1.x 的验证结论平移到 0.2.0。

## 发版

1. 更新 `package.json` 版本与 `CHANGELOG.md`（把 `Unreleased` 写成日期），核对 README 版本行。
2. `npm run verify`，再做真实桌面端走查；二者缺一不可。
3. `npm pack --dry-run` 确认 tarball 含 `lib/`、`client.js`、`locale/`、`icon.svg`、`README.md`、`README.en.md`、`CHANGELOG.md`、`LICENSE`、`cordis.patch.yml`、`docs/`、`CONTRIBUTING.md`。
4. 由维护者本人在自己的交互终端执行发布（作用域包必须公开）：

   ```powershell
   npm publish --access public
   ```

5. 发布后核对 npm 页面 README/版本、GitHub tag/release 与 `MARKETPLACE.md`；社区条目是独立字段，改 README 不会同步它。
