# @xian-yu-zhao/dsh-stop-all

**左键停整树，右键选范围。** 一键停掉主对话、任意深度的运行中子代理和成员名下的后台任务；也能只停子代理、只停任务，或只收当前分支。根轮保持原生停止语义，排队输入照常留下。

装好后，输入区右侧工具栏（`conversation.input.right`，原生停止同组）多一个按钮：角标是在跑的子代理与后台任务数，左键停整树，右键先预览再选范围。

- 包名 `@xian-yu-zhao/dsh-stop-all` · Version: `0.2.0` · MIT · 作者 xian-yu-zhao
- 当前开发环境：DSH 0.3.0-rc.5 桌面端；**0.2.0 尚未实机验证**

*[English README](https://github.com/xian-yu-zhao/dsh-stop-all/blob/main/README.en.md)*

| 工具 | 能做到 | 做不到 |
|---|---|---|
| 原生停止按钮 | 停当前会话的当前一轮 | 停其它子代理或成员任务；分范围停 |
| dsh-stop-all | 整树 / 只子代理 / 只任务 / 当前分支；先预览，失败可重试 | 回滚已经发生的工具副作用；删除定时任务或清空排队输入 |

## 为什么需要它

原生停止只管当前会话的当前一轮。主对话派过活之后，停掉它，子代理还在写，后台任务还在跑；有时候你只想拦住子代理，或者只收当前这一支，而不是把整棵树一起停掉，也没有一个开关能表达这些意图。

`dsh-stop-all` 先从宿主实时的代理注册表解析整棵树，再按你选的范围算清目标：根轮用原生取消，子代理用子代理运行时的用户中断，后台任务用 `job kill`。它只是把“停止”从一层扩展到整棵树，并把范围、预览、反馈和重试补成一套完整操作，别的什么都没改。

## 安装

在 DSH 里让插件管理器安装并启用即可，**不需要手改 profile**——依赖与 bundle 登记由管理器写入。

| 来源 | 怎么装 |
|---|---|
| npm（主渠道） | `plugin_manager install_bundle @xian-yu-zhao/dsh-stop-all` |
| 本地 checkout（开发） | `plugin_manager install_bundle link:D:\dsh-stop-all` |

装好启用后，输入区工具栏出现带数字的停止按钮；右键它就能看到四个范围与目标预览。桌面端验收步骤见 [CONTRIBUTING.md](CONTRIBUTING.md)。

**迁移：** 旧的无作用域 `dsh-stop-all`（最后 `0.1.1`）已弃用，改用作用域包。0.1.x 的旧说明曾要求手工登记 profile；现在不必了。若你当年往 profile 的 `cordis.patch.yml` 手工加过 `stop-all` 行，升级时删掉那一行——本包自带的 patch 已有同 id 行，重复会被加载器拒绝。

## 环境要求

- 当前开发环境是 DSH 0.3.0-rc.5 桌面端；0.2.0 尚未实机验证。0.1.x 的实机基线是 DSH 44.7.0，不能当成 0.2.0 的兼容结论。
- Host 半是 Cordis feature plugin（`name = 'stop-all'`，`inject = ['agents']`）；`subagents`、`jobs`、`agentTeams` 都是可选服务，用 `ctx.get()` 读，缺哪个就降级对应能力，不会整体报错。
- Host 半不 import 任何 `@deepseek-ai/*` 包；浏览器半只用种子模块 `react`、`zod`、`@deepseek-ai/dsh-client-ui-primitives`。只声明了 `engines.node >= 20`，**不要加 `engines.dsh`**（它比较的是 DSH 包版本，写旧产品号会让 profile 拒绝加载）。
- Remote 契约是手写的：`typertRemote` 和原型方法标记由 Host 自己写。启动时拿内置 `agentTeams` 做形状自检，失配只打警告（`stop-all: 当前 dsh 版本的远程服务契约与插件预期不一致，按钮可能无法工作`），形状一致也不代表已实机验证；升级 dsh 后先复核契约再依赖按钮。

## 它到底好在哪

| 能力 | 实际给了你什么 |
|---|---|
| 一次动作，任选范围 | 左键或快捷键停整树；右键先看计数和成员预览，再选 `tree` / `agents` / `jobs` / `branch` |
| 原生停止语义 | 根原样调用 `cancel({ kind: 'user' }, { keepInbox: true })`；任务用 `stop-all` 原因终止，不是归档路径那句“会话已归档” |
| 共享锁与统一反馈 | 按钮、菜单、快捷键共用同一个按会话的状态仓库：进行中不重入；成功 ✓、部分失败 `!`、未能确认 `?` 都写在按钮上 |
| 可核对，也可重试 | 失败项和核验说明不藏；重试保持同范围，Host 只重发原计划里仍同轮/同 owner 的目标；过期、跨会话、跨范围引用直接拒绝，不会偷偷变成一次新的整树停止 |
| 硬约束与并发 | `includeJobs: false` 永不 kill；同 `requestId` 并发共享一次执行；活动查询最多 4 并发、每次 2 秒超时并降级 |
| 不多销毁 | 不清空排队输入、不删定时任务、不 dispose 子代理、不释放槽位、不封树、不归档 |
| 覆盖面与恢复 | 尽力而为的目录兜底 + 只读活动核验，补发漏网目标并标出缺口；纯增量，禁用或卸载即还原原生停止和双击 Esc |

## 什么时候用

- 主对话还在想，几个子代理还在写 —— 左键或快捷键，整棵树一次停干净；排队消息照旧继续。
- 只想拦住失控的子代理，让主对话继续想 —— 右键 → **仅子代理**。
- 子代理的长跑任务占着资源，轮次可以留着 —— 右键 → **仅后台任务**。
- 你正站在某个子代理页，只想收这一支 —— 右键 → **当前分支**（当前及其后代及其任务）；要收整棵树仍用左键或选整棵树。
- 一个目标没停掉，或核验不全 —— 按钮显示 `!` / `?`，左键按原范围重试，或右键换一个范围。

## 入口与范围

没有面向模型的工具，也没有斜杠命令：**停不停由人决定**。

| 操作 | 行为 |
|---|---|
| 左键 | 常态停整棵树；按钮处于“未完全停止/未能确认”时，改为按上次范围重试 |
| 右键 / `Shift+F10` / `ContextMenu` 键 | 打开范围菜单，预览计数与成员后选择范围；选择即执行，没有二次确认框 |
| 快捷键 `stop-all` | 可选，**无默认键位**，自行到快捷键设置里绑；始终停整棵树，与按钮共用锁和反馈，按钮隐藏时也能触发；注册失败只打日志 |

范围菜单只在 Host 返回 `scopes: true` 时出现（防止旧 Host 把非整树范围误当整树执行）。每项显示目标数和预览（最多列 5 个标签，其余 `+N`）；无目标的范围禁用，`includeJobs: false` 时“仅后台任务”标为“后台任务已关闭”。键盘 `↑`/`↓`/`Home`/`End` 移动、`Enter` 确认、`Esc` 取消；点击菜单外、窗口失焦或缩放也会关闭。

| scope | 会停什么 | 不会停什么 |
|---|---|---|
| `tree`（默认） | 根当前轮 + 所有运行中子代理（任意深度）+ 根与这些成员名下的运行中/正在停止的任务 | 范围外的树、无主任务、定时任务、排队输入 |
| `agents` | 只停运行中子代理，含目录可见的外部后端子代理 | 根轮；所有任务 |
| `jobs` | 只停树成员名下的运行中/正在停止任务 | 根与子代理 |
| `branch` | 当前页面会话及其所有后代 + 这些会话名下的任务；从根页面发起时等同 `tree` | 祖先、兄弟分支及它们的任务 |

- `scope` 省略或传 `null` 等同 `tree`；传其它值会在发出任何取消前被 `gateway/bad-request` 拒绝。
- **`includeJobs: false` 是硬闸**：所有范围、自动重发、显式重试与核验补发都不会 kill。`jobs` 范围此时返回成功空计划，按钮禁用任务项。
- 只有实际在跑的目标进计划；空闲的根单独在跑时 `active` 仍为 false，因为原生停止就够用。

## Remote API

命名空间 `stopAll`（浏览器侧 `ctx.remote.stopAll`），完整字段、错误细节、状态机见 [深度说明](docs/DETAIL.zh.md)（[English](docs/DETAIL.md)）。

| 方法 | 返回 / 说明 |
|---|---|
| `status({ sessionId })` | 只读：`{ sessionId, rootId, isRootPage, parents, root, descendants, jobs, active, teamMode, scopes: true, visible, partialTree, config }`。`parents[]` 每项 `{ id, parentId }`，含所有活成员（空闲的也在，不含根），供分支预览回溯；`descendants[]` 每项 `{ id, label, turn, parentId }`；`jobs[]` 每项 `{ id, owner, label, status }`；`config` 带 `settleTimeoutMs`、`autoReissue`、`includeJobs`、`displayMode` |
| `stop({ sessionId, requestId, scope?, retryOf? })` | 返回 `{ ok, rootId, requested, failed, plan, killedJobs, partialTree, coverageGaps, reissued, degraded }`；`ok` 只表示没有显式失败，`coverageGaps`/`degraded` 可以同时非空，界面仍会继续核验 |

`plan` 只列本次真正下发成功的计划行：`turn` / `subagent` 为 `{ id, kind, turn }`（轮次可能为 `null`），`job` 为 `{ id, kind, owner }`；重试的 `plan` 只含这次重发的行。

`requestId` 格式为 `^[A-Za-z0-9][A-Za-z0-9_-]{7,80}$`；同一 id 并发到达共享同一个 Promise 和一次执行，完成后结果缓存 200 条 / 60 秒，同身份重放直接返回缓存。同一 id 换会话或换 scope 都是 `gateway/bad-request`。`retryOf` 必须指向缓存中同会话、同 scope 且带 `plan` 的原请求；过期/不存在/仍在进行中/格式非法/跨会话/跨范围/无计划都拒绝为 `gateway/bad-request`，**绝不回退成新的整树停止**。Host 缓存里供重试的计划除公开成功计划外，还保留首次派发失败但已确定身份的目标（`turn`/`subagent` 带整数轮次，`job` 带 owner），因此首次没打出去的目标也能按原范围重试；公开结果里的 `plan` 仍只列成功下发的行。有效的重试只处理原计划行：轮次/子代理必须仍是同轮且仍在跑，任务必须同 id、同 owner 且仍为 `running`/`stopping`；失效的行静默跳过，新轮、新任务不碰，也不再跑目录或活动核验。错误码：`stop-all/not-found`、`gateway/bad-request`、`gateway/cancelled`。

## 边界与限制

- **中断不可逆**：已经发生的工具副作用（写文件、跑命令）不会回滚；与原生停止一致。
- **显示模式**：默认 `displayMode: 'smart'`，有子代理或任务活动就显示，不再要求团队模式；`team` 是 0.1.x 的旧默认（还要求根会话团队模式开着）；`always` 始终显示，无子代理/任务活动（`active === false`，包括根单独在跑）时灰显禁用。`smart`/`team` 下根单独在跑不显示按钮；已归档/已移除或树外会话不出按钮。`stop` 本身从不看团队模式。显式 `requireTeamMode: true/false` 仅在没给有效 `displayMode` 时兼容为 `team`/`smart`，同时写了以 `displayMode` 为准。
- **`ok` 不等于全停干净**：活动查询有 4 并发上限、每次 2 秒硬超时；只要有一个查询超时就记 `activity-timeout`，只要尝试的查询没有全部核验成功（`verified < attempted`）就再记 `coverage-unverified`；目录失败记 `catalog-unverified`，缺服务记 `*-unavailable`，根解析降级记 `partialTree`。界面把核验缺口、降级或轮次无法比较的目标显示为“未能确认已停止 / 未完全停止”，保留重试，不谎报成功；`failed` 或同轮/同 owner 仍在跑则是 `!` 部分失败。重试只认原计划；自动重发最多 2 次，手动重试保持同范围。
- **根可能在停止后又开口，这是 DSH 运行时行为**：被停的子代理结算时，运行时会向父会话投递 `subagent-settled` 收件箱通知；若父会话空闲，这条非空消息会起新一轮（实测日志 `turn/end` → `agent/inbox/spliced {source.kind:"subagent-settled"}` → `turn/start`）。插件只取消/中断/终止，不投消息也没有拦截通道；它不违反“空队列不自启”，因为收件箱确实非空。详见深度说明。
- 这个按钮只停当前可见范围：父会话已消失、`subagents` 缺失、目录或活动服务不可达时可能不完整，`partialTree`/`degraded` 会如实标出，不会假装完整。

## 内部机制

Host 用 `ctx.agents.get(sessionId)` 取根（取不到就 `stop-all/not-found`，绝不恢复会话）；不是子代理的会话自己就是根，否则问 `subagents.rootOf`，抛错时沿活着的 `parentSession` 链退到最高祖先并置 `partialTree`。范围一次算清，首轮在一个同步 tick 内按根 → 子代理 → 任务下发，每个目标独立 `try/catch`；随后只对范围内对象做可选目录兜底、并发上限 4 的活动查询和只读核验补发。没有使用会清队列、删计划、改任务终止记录的 `workspace/session-stop`。浏览器侧按钮、菜单和快捷键共用每会话状态仓库；结果按 Host 返回的计划同轮/同 owner 核对，新轮新任务视为别人的工作，不追。更多细节见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)。

### 配置

写在插件注册行的 `config` 里，插件重载后生效；未知键和错误类型回退默认。

| 键 | 默认 | 含义 |
|---|---|---|
| `includeJobs` | `true` | 是否允许终止成员名下的运行中/正在停止任务；`false` 时全链路永不 kill |
| `displayMode` | `'smart'` | `'smart'` 有活动显示；`'team'` 还要求团队模式；`'always'` 始终显示、无活动灰显 |
| `requireTeamMode` | 旧键 | 仅在没给有效 `displayMode` 时兼容：显式 `true` → `team`，`false` → `smart` |
| `catalogPass` | `true` | 跑目录兜底 |
| `autoReissue` | `true` | 观察期间同一项工作仍在跑时按原计划自动重发，最多 2 次 |
| `settleTimeoutMs` | `8000` | 观察窗口；`0` 表示立即核验 |
| `killReason` | `'stop-all'` | 合并进被终止任务终态详情的原因文本 |

## 更新日志

- **0.2.0** — 左键/快捷键整树停止，右键预览并选择 `tree`/`agents`/`jobs`/`branch`；按钮、菜单、快捷键共享锁与成功/部分失败/未能确认反馈，部分失败可按同范围重试；`includeJobs` 贯穿全链路；同 `requestId` 并发共享；`retryOf` 只认原计划同轮同 owner；活动查询并发 4、超时降级；新增 `displayMode`、`status.scopes`、`status.parents`、`descendants[].parentId`、`jobs[].owner`、`plan`。详见 [`CHANGELOG.md`](CHANGELOG.md)。
- **0.1.2** — 只改发布规范：包名换成作用域包 `@xian-yu-zhao/dsh-stop-all`，按钮、槽位、快捷键、远程契约、停止流程都没动。详见 [`CHANGELOG.md`](CHANGELOG.md)。
- **0.1.1** — 补丁：`retryOf` 真正补杀仍在跑的后台任务；已消失/已结算任务静默跳过；启动新增远程契约自检告警。详见 [`CHANGELOG.md`](CHANGELOG.md)。
- **0.1.0** — 首个版本：整树停止按钮、`stopAll` 远程 API、覆盖面核验、可配置的团队模式闸门。详见 [`CHANGELOG.md`](CHANGELOG.md)。

## 许可

MIT © 2026 xian-yu-zhao，见 [`LICENSE`](LICENSE)。
