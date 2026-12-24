# 0.2.0 深度说明

这份文档写清 `@xian-yu-zhao/dsh-stop-all` 的范围定义、Remote 数据形状、执行顺序、降级和重试规则。安装和第一屏介绍看 [README](../README.md)；改代码、跑测试、发版看 [CONTRIBUTING](../CONTRIBUTING.md)。

版本基线：当前开发环境是 DSH 0.3.0-rc.5 桌面端，**0.2.0 尚未在这个环境实机验证**。0.1.x 的实机基线是 DSH 44.7.0，不能当作本版的验证结论。

## 1. 树、成员与范围

- **根**：`sessionId` 所在对话树的根会话。Host 先查活着的 Agent 注册表；页面会话说自己是子代理时问 `subagents.rootOf`。查询抛错就沿 `header.parentSession` 在活着的父会话里往上走，能到达的最高祖先当根，并把 `partialTree` 置为 `true`（这里不用会恢复会话的 `resolveAgent`）。
- **成员**：严格位于根之下、任意深度的活着的子代理。根自己不算成员。
- **任务**：`jobs.list(owner)` 返回的 `running` / `stopping` 条目，且 `owner` 必须属于本次范围的成员集合；无主任务、别的树的任务一律不算。

`stop` 的 `scope` 可以是下面四个值，省略或传 `null` 等同 `tree`。传其他值会在发出任何取消之前被 `gateway/bad-request` 拒绝，不会悄悄降级成整树。

| scope | 停什么 | 不停什么 |
|---|---|---|
| `tree`（默认） | 根当前轮 + 所有运行中子代理 + 根与这些成员名下的任务（受 `includeJobs` 约束） | 范围外的树、无主任务、定时任务、排队输入 |
| `agents` | 只停树里所有运行中子代理（含目录里可见的外部后端子代理） | 根的一轮；所有任务；范围外的活动 |
| `jobs` | 只停根与树成员的 `running` / `stopping` 任务（受 `includeJobs` 约束） | 根与子代理；范围外的任务 |
| `branch` | 当前页面会话本身 + 它的所有后代 + 这些会话名下的任务（受 `includeJobs` 约束） | 祖先、兄弟分支及它们的任务 |

几个容易误读的点：

- **`branch` 从根页面发起时就是 `tree`**。只有从某个子代理页面发起时才缩小：锚点是当前子代理，它按子代理中断路径停，不走根轮的 `cancel`；不会向上停父会话。例：树为 `root → child → leaf`、另有 `root → other`，在 `child` 页面选 `branch`，停的是 `child`、`leaf`、`child` 的任务和 `leaf` 的任务；`root`、`other`、`root` 与 `other` 的任务保持运行。
- **`agents` 不含根轮，也不含任务**。即使运行中的任务出现在活动查询里，也不在允许的类别内，不会补杀，也不会算成 `coverageGaps`。
- **`jobs` 不含任何代理**。活动查询即使报告某个子代理还在跑，也不会被重新中断或列为缺口。
- **`includeJobs: false` 是绝对约束**：任何一个 scope（包括 `jobs`、`branch`、自动重发和显式重试）都不会 kill 任务，`status.jobs` 也是空数组。`jobs` 范围在关闭任务时会成功返回一个空计划，而不是绕过开关。
- 只有真正在跑的目标才进入计划：空闲的根、空闲的子代理不请求；没有目标的重复点击返回 `ok: true` 与空 `requested` / `plan`。

## 2. Remote API

命名空间 `stopAll`（浏览器侧 `ctx.remote.stopAll`）。每次调用都经 Gateway 资源声明绑定到请求里的 `sessionId`。

### status

`status({ sessionId })` 只读：不加载或恢复 Session，不改变任何状态。

```text
{
  sessionId, rootId, isRootPage,
  parents: [{ id, parentId }],                     // 每个活成员（含空闲）；不列根
  root: { running, turn },                         // turn: number | null
  descendants: [{ id, label, turn, parentId }],    // 只在跑；parentId 是直接父会话或 null
  jobs: [{ id, owner, label, status }],            // running/stopping；includeJobs=false 时为 []
  active, teamMode, scopes: true, visible, partialTree,
  config: { settleTimeoutMs, autoReissue, includeJobs, displayMode }
}
```

- `parents` 列出树里每个活着的成员（包括空闲、不只是运行中）的 `{ id, parentId }`，不列根；前端用它沿父链判断分支归属，即使中间父节点已经空闲，运行中的孙代或分支名下的任务仍能正确算进“当前分支”的预览与执行。旧 Host 没有 `parents` 时，前端退回用运行中后代自带的 `parentId`。`descendants` 只列运行中的子代理；每项也带直接父会话 `parentId`（`header.parentSession` 或 null）。`jobs[].owner` 是任务归属会话；前端用它判断任务是否属于当前分支。
- `active` 只看“除根之外是否还有工作”：`descendants.length > 0 || jobs.length > 0`。根单独在跑时 `active` 仍是 `false`，因为那是原生停止就够用的情形。
- `scopes: true` 是能力标记：这个 Host 理解 `request.scope` 的四个值。旧 Host 的状态不带它，浏览器应退回只做整树停止，不展示范围菜单。
- `visible` 由生效的 `displayMode` 决定：`smart` 为 `active`；`team` 为 `active && teamMode`；`always` 恒为 `true`。`active` 仍如实反映有没有工作，`always` 下由界面负责“无活动灰显”。
- `config.includeJobs` 让界面知道要不要显示/启用任务；`config.displayMode` 是归一化后的生效模式，不是原始配置。
- 找不到可接管的活会话：`stop-all/not-found`。

### stop

`stop({ sessionId, requestId, scope?, retryOf? })`；`scope` 见上，`retryOf` 见下文。返回：

```text
{
  ok, rootId, requested, failed, plan, killedJobs, partialTree,
  coverageGaps, reissued, degraded
}
```

| 字段 | 含义 |
|---|---|
| `ok` | 仅表示 `failed` 为空。`coverageGaps` 或 `degraded` 可以同时非空；界面还要继续看状态与计划，不能只凭 `ok` 宣称“全停干净了” |
| `requested` | 本次成功发出请求的行：`{ id, kind: 'turn'｜'subagent'｜'job', label }` |
| `failed` | 本次显式失败的行：`{ id, kind, label, error }`；`turn` / `subagent` 行在尝试前捕获到轮次时另带 `turn`，`job` 行另带 `owner` |
| `plan` | 本次实际发出请求的计划，供前端核对和后续重试；只含成功下发的行。形状见下（缓存里的重试计划还会保留部分失败行，见 retryOf） |
| `killedJobs` | 本次 `requested` 里 `kind: 'job'` 的数量 |
| `partialTree` | 根解析走过降级祖先链时为 `true` |
| `coverageGaps` | 只读核验发现仍未停、且这次没能补发的 `{ id, kind, label }` |
| `reissued` | 目录遍或核验遍把漏掉的目标补发成功的 `{ id, kind, label }`（正常现象） |
| `degraded` | 降级标记，见第 4 节 |

`plan` 行只有三种：

```text
{ id, kind: 'turn',     turn }    // 根轮；turn 为记录的轮次 number 或 null
{ id, kind: 'subagent', turn }    // 子代理；turn 为记录的轮次 number 或 null
{ id, kind: 'job',      owner }   // 任务；owner 是归属会话 id
```

计划行不带 `label`；`requested` 带。重试返回的 `plan` 只含这次重新下发的行，不是原计划的全量拷贝。

### 请求身份、并发与缓存

- `requestId` 由调用方生成，格式 `^[A-Za-z0-9][A-Za-z0-9_-]{7,80}$`（浏览器通常发 UUID）。缺失或不合格式是 `gateway/bad-request`。
- **同一个 `requestId` 并发到达时共享一次执行**：`stop` 直接返回同一个进行中的 Promise，取消、中断、任务终止与结果都只发生/计算一次。第二个调用方只是等待同一个结果。
- 一个 `requestId` 固定代表一个 `(sessionId, scope)` 意图。无论第一个请求还在进行还是已经完成，换会话或换 scope 都会 `gateway/bad-request`；进行中的冲突在 `details.inProgress` 标出。`retryOf` 的差异不参与这个身份判断；要重试请用新的 `requestId`。
- 完成后结果进入进程内缓存：最多 200 条、60 秒，按插入顺序淘汰。同身份重放返回缓存结果，不再执行。缓存只在内存里，Host 重启即失。
- 浏览器传输失败时用**同一个 `requestId`** 重试，所以 Host 能把重试折叠成一次执行或一次缓存返回。

### retryOf：只重试原计划

`retryOf` 是一个新的停止请求，但它明确引用此前完成的原请求。原请求必须同时满足：仍在 Host 缓存里、属于同一个 `sessionId`、同一个归一化 `scope`、且缓存记录里有 `plan` 数组。不满足就 `gateway/bad-request`（`details.reason` 为 `invalid`、`unknown`、`session-mismatch`、`scope-mismatch` 或 `invalid-plan`），**不会退化成一次新的整树停止**，也不会产生任何取消。原请求仍在进行中时也不可用（先进缓存才会成为可重试的原计划）。

缓存里供重试用的 `plan` 由两部分组成：公开 `stop` 结果里的成功计划，加上本次显式失败、但在尝试前已捕获到可比较身份的行——`turn` / `subagent` 失败行带整数 `turn` 时保留 `{ id, kind, turn }`，`job` 失败行带字符串 `owner` 时保留 `{ id, kind, owner }`；身份无法确定（轮次为 `null`/缺失，或没有 owner）的失败行不保留。这样首次派发就失败、但轮次或 owner 可确定的目标仍可按原范围重试，不会被当成新工作；这些行只进缓存计划，不出现在公开返回的 `plan` 里，仍如实留在 `failed`。

通过校验后，只逐行检查原计划：

- `turn` 行：当前 scope 确实包含根轮，行 id 等于这次的根会话，计划记录的轮次是具体数字，且轮次表仍显示同一个未结束轮次，Agent 仍在跑。否则跳过——说明原轮已经结束或对方开了新轮，不能把新工作当旧工作停。
- `subagent` 行：当前 scope 包含该子代理，记录的轮次为具体数字且仍是同一未结束轮次，Agent 仍在跑。外部目录行通常没有可用轮次，因此不会自动重发。
- `job` 行：`includeJobs` 为真，`owner` 仍在当前 scope 的归属集合里，`jobs.list(owner)` 里同 id 的活任务 `owner` 未变，状态仍是 `running` / `stopping`。已结束、已消失或换了归属的任务静默跳过，不报成失败。

重试**不扫描新工作**、不跑目录遍、不跑活动核验，也不做自动补发；`coverageGaps`、`reissued`、`degraded` 在重试结果里都是空数组。它只返回这次真正重发的 `plan` / `requested`。因此“原计划里已失效的行”被跳过是正常结果，而“引用本身失效（过期、跨会话、跨 scope、无计划）”才是报错。

### 错误码

| code | 何时 |
|---|---|
| `gateway/bad-request` | `sessionId` 缺失/为空；`requestId` 或 `retryOf` 格式不合法；`scope` 非法；`requestId` 换了会话或 scope；`retryOf` 不可用、跨会话、跨 scope 或没有计划 |
| `stop-all/not-found` | `sessionId` 不是可接管的活会话（不会顺手恢复它） |
| `gateway/cancelled` | 调用方信号在后续阶段前已中止；已经下发的取消/中断/终止不会撤回 |

## 3. 执行流程

1. **解析根，划范围。** `scopeTargets` 一次性算出本轮允许的轮次目标、子代理集合、任务归属集合、活动查询对象和目录锚点。首轮、目录遍、活动查询、核验补发和重试全部读这同一组集合，范围外的目标不会因为“核验发现它还活着”被越界停掉。
2. **同步首轮。** 在同一个同步 tick 内按 根取消 → 子代理中断 → 任务终止 的顺序发出，每个目标独立 `try/catch`。根只对根会话调用原生 `cancel({ kind: 'user' }, { keepInbox: true })`；`branch` 锚定子代理时锚点走子代理路径。子代理优先 `subagents.interrupt(id, { kind: 'user' })`，官方调用抛错时退回同成员的 `cancel` 并记警告；两条都失败才进 `failed`。任务调用 `jobs.kill(id, owner, config.killReason)`；`JOB_NOT_FOUND` / `JOB_FOREIGN_SESSION`（或同义消息）表示意图已经生效或任务已不可达，不算失败也不进计划。
3. **活动快照。** 只有 scope 包含子代理或任务时才查询。查询对象也按范围收敛：`tree` / `agents` 为根加相关成员，`jobs` 为任务归属者，子代理分支为当前锚点及其后代。只读 `workspace/session-activity`。
4. **目录兜底（只对子代理）。** `catalogPass` 为真、scope 含子代理、且首轮确有请求或快照显示有活动时，调用 `subagents.listDescendants(锚点)`。用目录行的 `parentId` 链从锚点/范围内成员做严格祖先过滤：外部后端执行（`mode: 'external'`）或本地无 Session 但活动查询仍报运行中的条目才补发；已结算的历史子代理跳过；有本地 Session 但空闲的也跳过。目录遍自身有 2 秒预算，失败只记 `catalog-unverified`。
5. **只读核验。** 对允许的类别（子代理/任务）和被允许的任务归属汇总活动答案，去掉首轮与目录遍已处理的 id，剩下的是缺口。能给当前范围重新发出请求的记进 `reissued`；补不了的留在 `coverageGaps` 并打 `stop-all: coverage-gap` 日志。本地还活着的子代理只有属于本次范围的 `subagentIds` 快照才会被重新中断；活动答案里冒出的同级、祖先或停止开始后新出现的 Agent 一律忽略，既不补发也不算缺口。`schedule` 类条目永远忽略。

### 活动查询的并发与超时

每个 `workspace/session-activity` 查询有 2 秒硬超时，最多 4 个并发（工作池，按范围 id 逐个取任务）。每次查询只会得到 `ok` / `unavailable` / `error` / `invalid` / `timeout` 之一，从不把整个停止抛失败。某个查询超时后，它所在的 worker 立即退出、不再领取剩余 id；底层查询虽仍挂着，实际并发的查询数不会超过 4，挂起的 provider 也不会把快照拖成无限多批。

- 只要至少一个查询超时，`degraded` 就加入 `activity-timeout`；其余成功答案仍继续用于核验。
- 只要有尝试的查询没有全部成功核验（`verified < attempted`，无论全部还是部分失败/超时/不可用），就再加入 `coverage-unverified`；两者可以并存，全部失败/超时时为 `activity-timeout` + `coverage-unverified`。仍有成功答案时只按这些答案补发或报缺口；一个成功答案都没有时不凭不完整的信息补发或报缺口。
- `subagents` 缺失且 scope 包含子代理：`subagents-unavailable`；`jobs` 缺失且 scope 包含任务：`jobs-unavailable`；目录遍失败：`catalog-unverified`。
- `agents`、`jobs` 范围只把本范围类别算进缺口；范围外还在跑的子代理或任务不会制造假警报。

**为什么不用 `workspace/session-stop` 总线。** 那条路径会丢弃根的排队输入、删除定时任务、把任务终止记为“会话已归档”，和停止语义冲突。这里只借用了它的只读活动查询。

## 4. 配置

配置写在插件注册行（bundle patch）的 `config` 里，插件重载后生效。未知键丢弃；布尔值类型错误回退默认；`settleTimeoutMs` 接受 `>= 0` 的有限数字；`killReason` 去首尾空白，空串回退 `'stop-all'`。

| 键 | 默认 | 含义 |
|---|---|---|
| `includeJobs` | `true` | 是否允许终止树成员名下的运行中/正在停止的任务。`false` 时所有 scope、重试和核验都不 kill |
| `displayMode` | `'smart'` | `smart`：有子代理或任务活动时显示；`team`：还要求根会话的团队模式开着；`always`：始终显示，无活动由界面灰显 |
| `requireTeamMode` | 旧键 | 仅在没有有效 `displayMode` 且显式传入布尔值时兼容：`true` → `team`，`false` → `smart`。显式有效的 `displayMode` 优先；旧键的默认值不再强制团队模式 |
| `catalogPass` | `true` | 是否跑目录兜底 |
| `autoReissue` | `true` | 浏览器观察期间，同一轮仍在跑时自动按原计划重发，最多 2 次 |
| `settleTimeoutMs` | `8000` | 浏览器观察静默的最长时间 |
| `killReason` | `'stop-all'` | 合并进被终止任务终态详情的原因文本 |

0.1.x 的默认显示是“团队模式开着才渲染”（当时的 `requireTeamMode: true`）。0.2.0 默认 `smart` 不再要求团队模式；要保留旧默认用 `displayMode: 'team'`，要始终可见用 `always`。`stop` 本身从不看团队模式：请求到达 Host 且范围里有活动就执行。

## 5. 浏览器侧

- 工具栏按钮挂在 `conversation.input.right`，与原生停止同组；常态角标是“运行中子代理 + 在列任务”的数量。按钮、右键菜单和可选的 `stop-all` 快捷键共用同一个**按会话**的状态仓库与进行中锁：锁是同步拿的，所以按钮点击和快捷键在同一 tick 里也只有一个流程能开跑；进行中、成功、部分失败、未能确认的结果都显示在这一个按钮上。没有二次确认对话框。
- 左键在常态下停整棵树；按钮已经是“未完全停止”或“未能确认已停止”时，左键改为重试**上一次的范围**。可选快捷键始终停整棵树（先取一次状态也行），不要求按钮当前可见。快捷键注册不带默认键位，注册失败只打日志。
- 右键按钮、`Shift+F10` 或 `ContextMenu` 键打开范围菜单。菜单只在该 Host 返回 `scopes: true` 时出现；旧 Host 不发送非 `tree` scope，也不显示菜单，避免把“只停子代理”误执行成整树。菜单列出 `tree` / `agents` / `jobs` / `branch` 四个范围，每项显示目标数，下方实时预览当前高亮范围将停止的成员：主对话/当前对话、子代理标签（最多列 5 个，其余 `+N`）、后台任务标签；计数是范围内的根轮或当前分支锚点（若在跑）、运行中子代理与在列任务之和。分支归属沿 `status.parents` 的全量活成员链（含空闲中间成员）计算，所以空闲父节点之下的运行中孙代与分支任务仍会进入预览；旧 Host 缺 `parents` 时退回运行中后代的 `parentId`。没有目标的范围禁用；`includeJobs: false` 时 `jobs` 范围显示“后台任务已关闭”并禁用。选择一项立即执行该范围；菜单打开期间状态变化会更新计数并把高亮移到仍可用的范围。键盘 `↑`/`↓`/`Home`/`End` 在可用项间移动，`Enter` 激活，`Esc` 关闭并还焦到按钮；`Tab` 或点击外部、窗口失焦/缩放会关闭菜单。整个进行中锁被占用时不能开菜单或再选范围。没有模型工具，也没有斜杠命令：停不停由人决定。
- 结果反馈有四个阶段：`stopping`（至少显示 600 ms）、`success`（角标 ✓，显示 1800 ms 后回 idle）、`partial`（未完全停止，角标 `!` + 目标清单 + 重试提示）、`unconfirmed`（未能确认已停止，角标 `?` + 目标/核验说明 + 重试提示）。`partial` 与 `unconfirmed` 会留在按钮上，不跟随 `status.visible` 隐藏，避免在需要重试时按钮消失：`partial` 在计划目标都消失或换成新轮时自动回 idle；`unconfirmed` 若带着可核对的非空计划，会在后续刷新确认目标都已结束且整棵树 `active === false` 时回 idle，否则保留到用户重试或另一次操作。
- 流程拿到 `stop` 结果的 `plan` 后，逐个按“同一项工作”核对后续状态，而不是简单等 `active === false`：轮次/子代理要求记录的数字轮次与当前轮次相同才算“仍在跑”；当前换成了另一轮说明旧目标结束，属于新工作，不再追；任务同 id 且 owner 没变才算仍在跑，换了 owner 也当新工作。`tree` 停完后根轮仍可能在收尾（`active` 已为 false 但根仍 `running`），所以根轮单独核对；`agents`/`jobs`/`branch` 本来就不以整树清空为目标，兄弟分支或根继续跑不会误报成失败。记录轮次是 `null`、当前轮次也读不到时既不能证明停了也不能证明还在，归为 `unconfirmed`，不猜测。
- 状态分类：显式 `failed` 行或已证实同轮/同 owner 仍在跑 → `partial`；传输失败但能从状态证实仍在跑 → `partial`；`coverageGaps`、`degraded`、`partialTree`、传输失败且无法确认、目标仍在跑但轮次不可比、观察超时仍无可读状态 → `unconfirmed`；所有计划目标都不在或已是新工作（或计划为空且树已无活动）→ `quiet`（界面显示成功）。`ok: true` 但带 `coverageGaps`/`degraded` 不会显示成功。
- 自动重发只在 `autoReissue` 为真、仍有被判定为同一项工作的目标、且次数少于 2 时发生：用新的 `requestId` + `retryOf` 上一次请求的 id，带同一个 scope，只重发原计划；没有失败但尚未核验的 `unconfirmed` 不触发自动重发。观察窗口由 `settleTimeoutMs` 决定（`0` 表示立即核验）。手动重试（左键在 partial/unconfirmed 时）同样用最近一次请求的 id 作 `retryOf`、保持上次范围，Host 只处理原计划里仍同轮/同 owner 的行；新轮新任务不会被当作旧目标停掉。
- 浏览器每次 Remote 调用自带超时（stop 8 秒、status 5 秒、整个流程 30 秒上限），传输失败用同一个 `requestId` 间隔 500 ms / 1500 ms 重试（Host 侧因此只有一次执行或一次缓存结果）。取消/超时不会把 `stopping` 永远卡住。
- 带点的服务只能从注入它的 Context 读：浏览器半在 `apply` 里 `ctx.remote.$mount` 挂贡献，再在 `ctx.inject(['remote.stopAll'], scope => …)` 里绑 `scope.remote.stopAll`。从入口 context 直接伸手会抛 `cannot get property "remote.stopAll" without inject`，表现为按钮静默不出现。

## 6. 已知边界与 DSH 行为

- **中断不可逆**：已经产生的工具副作用（写文件、跑命令）不回滚，与原生停止一致。这里只停轮次与任务，不清空队列、不删定时任务、不 dispose 子代理、不释放槽位、不封树、不归档，也不写任何插件私有会话事件。
- **只停当前可见的范围**：范围由 Host 的实时注册表和可选目录/活动服务算出来。父会话已消失、`subagents` 缺失或目录不可达时，`partialTree`/`degraded` 如实标记，界面可能无法保证完整性；服务缺失不会让插件整体加载失败。
- **根可能自己又开口，是 DSH 的运行时行为**：被停的子代理结算时，子代理运行时会向父会话收件箱投递 `subagent-settled` 通知（`role: "user"`、`source.kind: "subagent-settled"`、`form: "notice"`、`stopReason: "aborted"`）。若父会话彼时空闲，这条非空收件箱会起一轮新的，看起来像主对话自行恢复。真实点击日志：`turn/end turn=7 completed` → `agent/inbox/spliced {target:"next-turn", source.kind:"subagent-settled"}` → `turn/start turn=8`。插件只发取消/中断/终止，不投消息，也没有拦截运行时通知的通道；它不违反“空队列不自启”——收件箱确实非空。
- **显示条件**：`smart` 与 `team` 下，根单独在跑（没有子代理或任务活动）时不显示按钮，原生停止足够；`always` 显示但 `active === false` 时灰显禁用（根单独在跑也算，此时如需停根可用原生停止或已绑定的快捷键）。已归档/已移除的会话、范围外的会话不出按钮。`stop` 不受显示模式或团队模式门控。
- **远程契约是手写的**：Host 不 import `@deepseek-ai/*`，而是自己写 `typertRemote` 与原型上的 `@deepseek-ai/dsh-typert-protocol/remote-methods` 标记。启动时拿内置 `agentTeams` 比较形状，失配只打警告、不改变行为；形状一致也不等于行为已在当前 DSH 版本实机验证。浏览器半只用 `react`、`zod`、`@deepseek-ai/dsh-client-ui-primitives` 种子模块。Host 半只声明 `engines.node`，**不要加 `engines.dsh`**。
- 0.1.0 的验收标准仍是底线：每个被停成员恰好一条 `turn/end aborted/user`；队列为空时根不会自起新一轮（运行时的结算通知除外，见上）；禁用或卸载插件后原生停止和双击 Esc 完全恢复。

## 7. 版本记录与验证状态

- 0.2.0 的新增：可见范围选择、左键/快捷键共享锁与反馈、右键菜单预览、部分失败可重试、`includeJobs` 全链路约束、同 `requestId` 并发共享、`retryOf` 只认原计划、活动查询并发 4 与超时降级、`displayMode`。
- 0.1.2：包名换成作用域包；0.1.1：`retryOf` 补杀任务、已消失任务不报错、启动契约自检；0.1.0：首个整树停止版本。完整历史见 [CHANGELOG](../CHANGELOG.md)。
- **尚未实机验证**：0.2.0 的回归全部在假 Host 与浏览器协议 VM 中运行；当前桌面端 0.3.0-rc.5 上的真实按钮、菜单、快捷键、Remote Gateway 往返、以及各 DSH 版本的服务响应都还没有手工走查。发布前按 [CONTRIBUTING](../CONTRIBUTING.md) 的真机清单核对，不要把这句“开发环境”当成“已验证兼容”。
