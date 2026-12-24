# Changelog

All notable changes to `@xian-yu-zhao/dsh-stop-all` are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-12-24

- Left click or use the optional shortcut to stop the tree. Open the context
  menu to preview targets and choose the tree, agents, jobs or current branch.
- The shortcut and button share progress and results. Track the original
  root turn separately from button visibility; report incomplete stops.
- Default to `displayMode: smart` outside team mode too. Use `team` for
  the previous default or `always` to keep an idle control visible. Explicit
  `requireTeamMode` still works unless `displayMode` is set.
- Apply `includeJobs` and scope throughout the stop pipeline. Coalesce
  concurrent identical requests. Automatic retries use only the original
  plan and never turn a missing plan into a fresh tree-wide stop.
- Bound the concurrency and duration of activity lookups. Preserve queued
  input, schedules and resident agents as before.

## [0.1.2] — 2026-11-29

Scoped package release. The npm package moves from the unscoped `dsh-stop-all` to
`@xian-yu-zhao/dsh-stop-all`; the GitHub repository and the community entry do not
change. Nothing about the button, the slot, the shortcut, the Remote contract or
the stop pipeline changed in this release.

**中文摘要：** 0.1.2 只做发布规范：包名改为作用域包 `@xian-yu-zhao/dsh-stop-all`（已发布；
npm 的 unscoped 旧包 `dsh-stop-all` 已标记 deprecated 并指向新包）；GitHub 仓库与社区列表条目不变。
按钮、槽位、快捷键、远程契约与停止流程均未改动。

### Changed

- **Package name** is now `@xian-yu-zhao/dsh-stop-all` — the scoped form npm
  recommends for user-published packages, which also namespaces the package so it
  cannot collide with an unscoped squat. The bundle row in `cordis.patch.yml`,
  the client module id, the Remote descriptor ids (`@xian-yu-zhao/dsh-stop-all#…`),
  the contribution's `package` field, and the README install instructions all
  follow it.
- Version bumped to 0.1.2 because a new package name publishes as a new package;
  `dsh-stop-all@0.1.1` stays on the registry and has been deprecated with
  `renamed to @xian-yu-zhao/dsh-stop-all — install that instead`, so the old name
  still resolves but points users at the scoped one.

### Install

```powershell
plugin_manager install_bundle @xian-yu-zhao/dsh-stop-all
```

Scoped packages publish with `--access public` (`npm publish --access public`),
otherwise the first publish defaults to restricted visibility.

## [0.1.1] — 2026-11-26
Patch release: 0.1.0 is confirmed working in a real dsh 44.7.0 desktop session,
so this release only fixes the three issues below — no refactor, and the button
style, slot, shortcut and team-mode visibility rules are untouched.

**中文摘要：** 0.1.0 已在真实 dsh 44.7.0 上验证可用；0.1.1 为补丁版，只修三件事——
① `retryOf` 现在会真正补杀仍在运行的后台任务（任务 id 不在对话轮次表里，原先被“同一轮”检查全部跳过）；
② 已结束/已消失/换了归属的任务改为静默跳过，不再记进 `failed`；
③ 新增宿主启动自检，dsh 升级导致远程服务契约失配时打警告（只报警，不改变行为）。
按钮样式、槽位、快捷键与团队模式隐藏逻辑均未改动。

### Fixed

- `retryOf` never re-issued background jobs: the "same open turn" check ran
  before the `row.kind === 'job'` branch, and a job id never appears in the
  conversation turn table (`turnOf` returns `undefined`), so every job row was
  skipped. A job that survived the first stop stayed alive, the button kept
  reporting `partial` ("未完全停止"), and only a second manual click could kill
  it. Job rows now use their own test — the job must still exist, still belong
  to the plan's owner, and still be `running` or `stopping` — before one kill is
  re-issued. Turn rows and subagent rows keep the turn check unchanged.
- A job that settles or vanishes between listing and killing is no longer
  reported in `failed`: `jobs.kill` failures carrying `JOB_NOT_FOUND` /
  `JOB_FOREIGN_SESSION` (or the equivalent message) are treated as "the earlier
  intent already took effect" — neither requested nor failed, and no error row.

### Added

- Startup contract self-check. The Host half hand-writes the Remote contract
  (the `typertRemote` binding and the prototype method marker) instead of
  importing the protocol package, so a dsh upgrade could change it and leave the
  button silently inert. On startup the plugin compares its own shape with a
  builtin Remote service (`ctx.get('agentTeams')`, whose `setEnabled` is
  `@Remote`): prototype marker present with a matching `version`, every method
  row a named `direct` invocation, and a `typertRemote` binding carrying
  `service`/`serviceKey`/`namespace`. On a mismatch it logs one warning
  (`stop-all: 当前 dsh 版本的远程服务契约与插件预期不一致，按钮可能无法工作 …`)
  and changes nothing; a missing builtin, or one that is not a Remote service,
  skips the comparison. Verified against the live 44.7.0 host (`TeamService`,
  marker `{version: 1, methods: [{method: 'setEnabled', invocation: {kind:
  'direct'}}]}`), which passes with no warning.

### Tests

- Integration regressions: a still-running job is re-issued exactly once by
  `stop({ retryOf })`; a settled job produces no request, no kill and no
  failure; a job that vanishes at kill time (`JOB_NOT_FOUND`) is neither
  requested nor failed.

## [0.1.0] — 2026-11-26

First release.

### Added

- Toolbar button in `conversation.input.right` (the native stop's group) that
  stops the whole conversation tree in one click, with a count badge and a
  tooltip portalled to `document.body`. No confirmation dialog; a 600 ms click
  lock guards against double taps.
- Host plugin `stop-all` (`lib/index.js`, Cordis feature plugin, `inject =
  ['agents']`) and browser half `client.js` (`window.__ModuleLoader__.load`).
  Pure increment: no built-in package and no other plugin is modified.
- Remote namespace `stopAll`:
  - `status({ sessionId })` — read-only tree snapshot (root, running
    descendants, tree members' running/stopping jobs, `active`, `teamMode`,
    `visible`, `partialTree`, plus the `config` slice the browser's watching
    loop needs: `settleTimeoutMs`, `autoReissue`).
  - `stop({ sessionId, requestId, retryOf? })` — stops the root turn, every
    running subagent at any depth, and tree members' running/stopping jobs.
    Partial failure is returned as data (`requested` / `failed` /
    `coverageGaps` / `reissued` / `degraded`), never thrown. A target the
    verification pass catches and re-issues is reported as `reissued` (normal,
    because an interrupt is fire-and-return); only unrecoverable leftovers stay
    in `coverageGaps`.
- Optional shortcut command `stop-all`, registered with no default key binding;
  registration failure is only logged.
- Stop pipeline: one synchronous tick for root → subagents → jobs (per-target
  `try/catch`, running targets only, so a quiet re-click requests nothing), a
  best-effort catalog pass over `subagents.listDescendants` (≤2 s, gated on the
  tree actually having activity), and a read-only `workspace/session-activity`
  verification that re-issues missed `subagent`/`job` targets and warns
  `stop-all: coverage-gap`. `schedule` items are always ignored.
- `requestId` idempotency cache (in memory, 200 entries, 60 s): replay returns
  the cached result; `retryOf` re-issues only planned targets whose turn id is
  unchanged.
- Root resolution with a header-chain fallback: `ctx.agents.get()` miss →
  `stop-all/not-found` (never resumed); a live parent walk produces the highest
  reachable ancestor and sets `partialTree`.
- Tests: `test/smoke.mjs` covers root resolution, tree membership, the request
  cache, job target selection, coverage gaps, the turn table, and config
  normalisation without a GUI or Host; `test/integration.mjs` loads the Host
  half against a fake Cordis context and asserts the published service, the
  exact native root cancel, the user interrupt, job ownership filtering, the
  catalog fallback, coverage re-issue, the idempotency cache, the error codes,
  and the quiet-tree "request nothing" rule. `npm run verify` runs both.

### Behavior

- The root turn uses the native stop's exact call,
  `cancel({kind:'user'}, {keepInbox:true})`; queued input is kept and resumes by
  the native rules.
- Subagents are interrupted via `subagents.interrupt(id, {kind:'user'})`;
  resident subagents are not disposed and their slots are not released.
- Jobs are killed with `jobs.kill(id, owner, 'stop-all')`; owner-less jobs are
  never touched, targets are deduplicated by id.
- Scheduled tasks, queued input, resident subagents, and team-janitor state are
  unchanged. No `workspace/session-stop` event is dispatched, no
  `drainDescendants` call is made, and no plugin-specific session events are
  written. Each stopped member records exactly one `turn/end` with
  `aborted/user`.
- Interruption is irreversible: tool side effects already performed are not
  undone (same as the native stop).
- The root conversation can speak again right after a stop, and that is DSH's
  behaviour rather than this plugin's: when a stopped subagent settles, the
  subagent runtime splices a `subagent-settled` notice into the parent session
  as an inbox message (`role: "user"`, `form: "notice"`,
  `stopReason: "aborted"`), and a non-empty inbox starts a new turn in the idle
  parent. Observed in a real click as `turn/end completed` →
  `agent/inbox/spliced {target: "next-turn", source.kind: "subagent-settled"}`
  → `turn/start`. The plugin cancels, interrupts and kills only: it posts no
  message and has no channel to withhold runtime notices, so this wake-up is
  neither caused nor suppressible here. It also does not break the "no
  auto-start on an empty queue" rule — the inbox genuinely had that notice.

### Notes

- Display precondition: with the default `requireTeamMode: true`, the button
  appears only in trees whose team mode is on (per root session, off by
  default). Known tradeoff: a plain `subagent` does not need team mode, so
  "never enabled but children spawned" and "team mode switched off mid-run"
  leave the button hidden and fall back to the native stop (main turn only).
  This is intentional; set `requireTeamMode: false` to widen the display
  without changing code.
- `stop` is not gated by team mode: a request that reaches the Host (e.g. via a
  user-bound shortcut) executes whenever the tree has activity.
- Configuration (patch row `config`, applied on plugin reload):
  `includeJobs` (`true`), `catalogPass` (`true`), `autoReissue` (`true`),
  `settleTimeoutMs` (`8000`), `killReason` (`'stop-all'`),
  `requireTeamMode` (`true`).
- Installation is two registrations in `~/.dsh/profiles/desktop/package.json`:
  a `link:` dependency and the package name in `dsh.profile.bundles`. The
  `insert` row stays in this package's own `cordis.patch.yml`; a duplicate id
  in the profile patch is rejected. Do not add `engines.dsh`.
