# @xian-yu-zhao/dsh-stop-all

**一键停掉整棵对话树。** 主对话、它派出去的所有子代理（不管嵌套多深）、以及这些成员名下的后台任务，全部停掉，语义跟原生停止按钮完全一致。

装好之后，原生停止按钮旁边多一个按钮，上面带数字角标——那个数字是「除了根之外还有几个在跑」。

- 包名 `@xian-yu-zhao/dsh-stop-all` · 版本 `0.1.2` · MIT · 作者 xian-yu-zhao
- 适配 DSH 44.11.5（内部包 `0.3.0-rc.2`）

*[English README](https://github.com/xian-yu-zhao/dsh-stop-all/blob/main/README.en.md)*

## 为什么需要它

原生停止按钮只停当前会话的当前一轮。可一旦主对话派出过活，停掉它之后子代理还在写，后台任务还在跑，而且没有一个开关能表达「把这棵树整体停掉」。

`dsh-stop-all` 补的就是这个开关。它先从宿主权威的实时代理注册表解析出整棵树（不是从浏览器恰好加载到的那份列表），然后分别下发三种指令：根用原生按钮那套原语，子代理用子代理运行时的用户中断，后台任务用 job kill。

一句话：**只是把原生的「停止」从一层扩展到一整棵树，别的什么都没改。**

## 安装

需要登记两处，缺一不可。两处都在桌面 profile 的 manifest 里；`insert` 那行只来自本包自带的 `cordis.patch.yml`。

在 `~/.dsh/profiles/desktop/package.json` 里：

```json
{
  "dependencies": {
    "@xian-yu-zhao/dsh-stop-all": "link:D:/dsh-stop-all"
  },
  "dsh": {
    "profile": {
      "bundles": ["...原有条目...", "@xian-yu-zhao/dsh-stop-all"]
    }
  }
}
```

| 来源 | 状态 | 怎么装 |
|---|---|---|
| 本地目录（`link:`） | 推荐 | 登记 link 依赖 + 追加 bundle 名（见上） |
| npm（作用域包） | 已发布 | `plugin_manager install_bundle @xian-yu-zhao/dsh-stop-all`；发布时作用域包需要 `--access public` |

几个坑：

- **不要**往 profile 的 `cordis.patch.yml` 里加 `stop-all` 行。那一行已经在本包的 `cordis.patch.yml` 里了，重复的 id 会被加载器直接拒掉：`entry <id> already exists in the target tree`。
- 两处改完，profile 下次加载就生效。
- npm 上不带作用域的 `dsh-stop-all`（最后是 `0.1.1`）已弃用，弃用说明写着 `renamed to @xian-yu-zhao/dsh-stop-all — install that instead`，装带作用域的那个。社区列表是从本仓库的 `package.json` 解析出来的，照上面写就够。

## 环境要求

- DSH 44.11.5 桌面 profile（内部包 `0.3.0-rc.2`）。Host 半是一个 Cordis feature plugin（`name = 'stop-all'`，`inject = ['agents']`）。
- `subagents`、`jobs`、`agentTeams` 都是可选 Host 服务，用 `ctx.get()` 读；缺哪个就降级对应能力，不会整体报错。
- Host 半不 import 任何 `@deepseek-ai/*` 包（profile 本来也不把那些暴露给插件运行时）。浏览器半只用种子模块：`react`、`zod`、`@deepseek-ai/dsh-client-ui-primitives`。
- 只声明了 `engines.node`。**不要加 `engines.dsh`**：DSH 的版本闸门拿它跟自己的包版本（`0.3.0-rc.2`）比，写成 `>=44.11.5` 这种范围会让 profile 直接拒绝加载。
- **按 DSH 44.11.5 的契约手工适配。** Remote 契约是手写的，dsh 一升级就可能悄悄变掉，按钮变成死键。所以启动时 Host 半会拿自己的 `typertRemote` 绑定和原型方法标记，跟一个内置 Remote 服务（`agentTeams`）对比，形状不一致就打日志：`stop-all: 当前 dsh 版本的远程服务契约与插件预期不一致，按钮可能无法工作`。升级 dsh 后看到这条警告，先把契约重新核对一遍（Remote 方法标记的键名、标记的 `version`/`methods` 形状、`typertRemote` 的字段）再依赖这个按钮。

## 它到底好在哪

| 能力 | 实际给了你什么 |
|---|---|
| 一次动作，整棵树 | 根的一轮 + 任意深度的所有运行中子代理 + 树成员的后台任务，同一个同步 tick 内全部发出请求 |
| 原生停止语义 | 根拿到的是原封不动的 `cancel({kind:'user'}, {keepInbox:true})`；排队输入跟按原生按钮一样能接着跑 |
| 不多销毁任何东西 | 不清队列、不删定时任务、不 dispose 子代理、不释放槽位、不封树、不归档 |
| 如实报告任务终止 | 任务用 `stop-all` 作为原因终止，而不是归档路径那句「会话已归档」 |
| 覆盖面核验 | 一轮尽力而为的目录扫描 + 一次只读活动查询，把漏掉的重新下发，有缺口就警告 |
| 幂等的远程 API | `requestId` 重放直接返回缓存结果，网络重试是安全的 |
| 纯增量 | 不改任何内置包、不改别的插件；禁用或卸载即完全回滚 |

## 什么时候用

- 根还在想，两个子代理还在写 —— 一键三个一起停；排队在后面的消息照常继续。
- 原生停止已经把根停掉了，子代理还在跑 —— 角标显示剩余数量，一键收尾。
- 某个树成员留着长跑的后台任务 —— 用 `stop-all` 原因杀掉；别的会话的任务一个不碰。
- 你正站在某个子代理的页面上，想整棵树都停 —— 同一个按钮，tooltip 会说明它停的是整棵树。
- 定时任务和排队输入必须活着 —— 它们确实活着，停的只有轮次和任务。

按钮出现这件事本身就说明：原生停止已经不够用了。

## 入口与命令

没有面向模型的工具，也没有斜杠命令：**停不停是人的决定**。

实际入口只有两个：

1. `conversation.input.right` 上的工具栏按钮（跟原生停止同一组，图标 + 数量角标，600 ms 点击锁，不弹确认框，tooltip 挂到 `document.body`）。
2. 一个可选的快捷键命令。

| 命令 | 说明 |
|---|---|
| `stop-all` | 注册时**不带默认键位**，自己去快捷键设置里绑。注册失败只打日志，绝不阻塞按钮。 |

远程命名空间 `stopAll`（浏览器侧是 `ctx.remote.stopAll`）：

| 方法 | 返回 |
|---|---|
| `status({ sessionId })` | 只读：`{ sessionId, rootId, isRootPage, root, descendants, jobs, active, teamMode, visible, partialTree, config }`（`config` 里带 `settleTimeoutMs` 和 `autoReissue`，给浏览器的观察循环用） |
| `stop({ sessionId, requestId, retryOf? })` | `{ ok, rootId, requested, failed, killedJobs, partialTree, coverageGaps, reissued, degraded }`；部分失败是正常返回值，不抛异常。`reissued` 列的是只读核验发现还没停、于是重新下发的目标（正常现象——中断是发出即返回）；只有宿主也没法补发的缺口才留在 `coverageGaps`。 |

`requestId` 在内存里缓存 200 条、60 秒。同一个 id 重放返回缓存结果；`retryOf` 只对「轮次 id 没变」的已规划目标重新下发。错误码：`stop-all/not-found`、`gateway/bad-request`（`requestId` 为空或不合法，或同一个 id 配了不同的 `sessionId`）、`gateway/cancelled`。宿主缺某个能力时跳过那一类，并在 `degraded` 里点名。

`stop` 不受团队模式限制——只要请求到达宿主、树上还有活动，就执行。

## 边界与限制

| 会做 | 刻意不做 |
|---|---|
| 用 `cancel({kind:'user'}, {keepInbox:true})` 停根的一轮 | 丢弃排队输入 |
| 中断所有运行中的子代理，任意深度 | dispose 子代理或释放它们的槽位 |
| 杀掉树成员拥有的运行中 / 正在停止的任务 | 碰不属于任何人的任务、别的树、或操作系统进程 |
| 每个被停成员恰好留一条 `turn/end → aborted/user` | 写任何插件私有的会话事件 |
| 定时任务、排队输入、常驻子代理、team-janitor 状态全部不动 | 删定时任务、归档会话、封树、派发 `workspace/session-stop`、调 `drainDescendants` |

几条必须提前知道的：

- **不可逆。** 中断没法撤销。已经产生的工具副作用（写过的文件、跑过的命令）不会回滚——跟原生停止一样。
- **团队模式闸门（已知取舍）：** 默认 `requireTeamMode: true` 时，只有树的团队模式开着（`agentTeams.isEnabled(root)`，按根会话存，默认关）按钮才渲染。团队模式关着的时候**完全不渲染，连占位都没有**，原生停止跟装之前一模一样。但普通 `subagent` 调用并不需要团队模式，于是有两种情况按钮会藏起来、子代理却在跑：(a) 从没开过团队模式但派过子代理；(b) 跑到一半把团队模式关了。这时原生停止只停主对话。这是按需求有意设计的，不是缺陷；把 `requireTeamMode` 设成 `false` 就能放宽，不用改代码。
- **第二个条件：** 树上除了根还得有别的活动（一个在跑的子代理，或一个运行中 / 正在停止的任务）。只有根在单独跑的时候不出按钮——原生停止够用。
- 已归档 / 已移除的会话不出按钮，树外的会话也不出。
- **停止之后主对话可能自己又开口——这是 DSH 的行为，不是本插件。** 被停的子代理结算时，子代理运行时会往父会话的收件箱投一条 `subagent-settled` 通知（`role: "user"`、`source.kind: "subagent-settled"`、`form: "notice"`、`stopReason: "aborted"`）。如果父会话此刻空闲，这条非空收件箱就会在父会话里起一轮新的，看起来像主对话自己恢复了。一次真实点击的日志证据：`turn/end turn=7 completed` → `agent/inbox/spliced {target: "next-turn", source.kind: "subagent-settled"}` → `turn/start turn=8`。插件只做取消、中断、终止，不发消息，也没有拦截运行时通知的通道，所以这次唤醒不是插件造成的（也没法从插件里压掉）。它也不违反「空队列不自启」的规则：收件箱确实非空。看转录时记住这点——多出来的那一轮，是运行时在报告「被停的子代理已结算」。

## 内部机制

**解析树根。** Host 用 `ctx.agents.get(sessionId)` 取根；取不到就是 `stop-all/not-found`，**绝不**再往下走。不是子代理的会话自己就是根；否则问 `subagents.rootOf`。那个调用如果抛错，就沿 header 里的 `parentSession` 链在活着的父会话里往上走，能到达的最高祖先当根，并把 `partialTree` 置位（这里刻意不用会恢复会话的 `resolveAgent`）。

**三遍执行。**

1. 一个同步 tick 内：根 → 子代理 → 任务，每个目标各自 `try/catch`。只对真正在跑的目标发请求，所以在安静的树上再点一次会返回 `ok` 和一个空的 `requested`。
2. 尽力而为的目录扫描（`subagents.listDescendants(rootId)`，≤2 秒），补上实时注册表看不见的：外部后端执行（`mode: 'external'`，没有本地 Session），以及只读活动查询仍报在跑的子代理。已结算的历史子代理跳过；这一遍只在树上有活动时跑，所以空闲的树永远不会凭空造出目标。
3. 同一个活动查询再核验结果，把还没处理完的重新下发记进 `reissued`，只把补不回来的留在 `coverageGaps`（同时打 `stop-all: coverage-gap` 警告）。`schedule` 类条目永远忽略。

**任务归属**按 `jobs.list(member)`，它会把有主的和无主的一起返回；无主的一律不碰，目标按 job id 去重，`includeJobs: false` 直接关掉整类。

**为什么不用 `workspace/session-stop` 总线。** 那条路径会丢弃根的排队输入、删除定时任务、把任务终止记为「会话已归档」，跟停止语义全都冲突。只借用了它的只读活动查询。

验收标准：每个被停成员恰好一条 `turn/end aborted/user`；队列为空时根不会自起新一轮；禁用或卸载插件后，原生停止和双击 Esc 完全恢复。

**浏览器侧有个坑。** 命名空间是名为 `remote.stopAll` 的 Cordis 服务，而带点的服务只有注入过它的 Context 才能读：浏览器半在 `apply` 里挂贡献，然后在 `ctx.inject(['remote.stopAll'], scope => …)` 里绑 `scope.remote.stopAll`。如果从入口 context 直接伸手，会抛 `cannot get property "remote.stopAll" without inject`，而结果是**按钮静默不出现**。以后扩展这个插件记得这条。

### 配置

写在补丁行的 `config` 里，插件重载即生效（不用重启 DSH）。

| 键 | 默认 | 含义 |
|---|---|---|
| `includeJobs` | `true` | 同时杀掉树成员拥有的运行中 / 正在停止的任务 |
| `catalogPass` | `true` | 跑那遍尽力而为的目录扫描 |
| `autoReissue` | `true` | 同一轮还在跑时重新下发，最多两次 |
| `settleTimeoutMs` | `8000` | 按钮持续观察静默多久 |
| `killReason` | `'stop-all'` | 合并进被终止任务终态详情的原因文本 |
| `requireTeamMode` | `true` | 只在开了团队模式的树里渲染；设 `false` 放宽 |

## 更新日志

- **0.1.2** — 只改发布规范：包名换成作用域包 `@xian-yu-zhao/dsh-stop-all`，GitHub 仓库与社区条目不变；按钮、槽位、快捷键、远程契约、停止流程都没动。详见 [`CHANGELOG.md`](CHANGELOG.md)。
- **0.1.1** — 补丁：`retryOf` 现在真的会重新下发仍在跑的后台任务（job id 从来不进轮次表）；已结算或已消失的任务改为静默跳过，不再报成失败；启动时新增远程契约自检告警，dsh 升级改了契约会提示。详见 [`CHANGELOG.md`](CHANGELOG.md)。
- **0.1.0** — 首个版本：整树停止按钮、`stopAll` 远程 API、覆盖面核验、可配置的团队模式闸门。详见 [`CHANGELOG.md`](CHANGELOG.md)。

## 许可

MIT © 2026 xian-yu-zhao，见 [`LICENSE`](LICENSE)。
