# @xian-yu-zhao/dsh-stop-all

**Left click stops the whole tree; right-click picks a scope.** One action stops the main conversation, every running subagent at any depth, and the background jobs owned by tree members — or only the subagents, only the jobs, or just the current branch. The root turn keeps the native stop semantics, and queued input stays put.

After install, a button joins the right side of the composer toolbar (`conversation.input.right`, the native stop's group): its badge is the number of running subagents and background jobs, left click stops the whole tree, and right-click previews targets before choosing a scope.

- Package `@xian-yu-zhao/dsh-stop-all` · Version: `0.2.0` · MIT · author xian-yu-zhao
- Current development environment: DSH 0.3.0-rc.5 desktop; **0.2.0 has not been verified live**

*[中文 README](https://github.com/xian-yu-zhao/dsh-stop-all/blob/main/README.md)*

| Tool | Can do | Cannot do |
|---|---|---|
| Native stop button | Stop the current turn of the current conversation | Stop other subagents or member jobs; stop by scope |
| dsh-stop-all | Whole tree / subagents only / jobs only / current branch; preview first, retry failures | Roll back tool side effects already performed; delete schedules or flush queued input |

## Why

Native stop only handles the current turn of one conversation. Once the main conversation has delegated work, stopping it leaves subagents writing and background jobs running. Sometimes you only want to block the subagents, or only reel in the current branch, rather than stop the whole tree — and no control expresses those intentions.

`dsh-stop-all` resolves the whole tree from the Host's live agent registry, then works out targets for the scope you chose: the root turn through native cancel, subagents through the subagent runtime's user interrupt, background jobs through `job kill`. It just widens "stop" from one layer to a whole tree and completes the operation with scopes, preview, feedback and retry; nothing else is changed.

## Install

Install and enable it through the plugin manager in DSH. **You do not need to edit the profile by hand** — the manager writes the dependency and bundle registration.

| Source | How |
|---|---|
| npm (primary) | `plugin_manager install_bundle @xian-yu-zhao/dsh-stop-all` |
| Local checkout (development) | `plugin_manager install_bundle link:D:\dsh-stop-all` |

Once installed and enabled, a numbered stop button appears in the composer toolbar; right-click it to see the four scopes and a target preview. See [CONTRIBUTING.md](CONTRIBUTING.md) for the desktop walkthrough.

**Migration:** the old unscoped `dsh-stop-all` (last `0.1.1`) is deprecated; use the scoped package. The 0.1.x instructions asked for manual profile registration; that is no longer needed. If you manually added a `stop-all` row to the profile's `cordis.patch.yml` back then, remove that row when upgrading — this package's own patch already carries the same id, and the loader rejects a duplicate.

## Requirements

- The current development environment is the DSH 0.3.0-rc.5 desktop app; 0.2.0 has not been verified live. The live baseline for 0.1.x was DSH 44.7.0, which is not a compatibility conclusion for 0.2.0.
- The Host half is a Cordis feature plugin (`name = 'stop-all'`, `inject = ['agents']`). `subagents`, `jobs` and `agentTeams` are optional services read with `ctx.get()`; a missing one degrades its capability instead of failing the plugin.
- The Host half imports no `@deepseek-ai/*` package; the browser half uses only the seed modules `react`, `zod` and `@deepseek-ai/dsh-client-ui-primitives`. Only `engines.node >= 20` is declared. **Do not add `engines.dsh`** — it compares DSH package versions, and an old product number would make the profile refuse to load.
- The Remote contract is hand-written: the Host writes `typertRemote` and the prototype method marker itself. At startup it compares shapes with builtin `agentTeams`; a mismatch only logs a warning (`stop-all: 当前 dsh 版本的远程服务契约与插件预期不一致，按钮可能无法工作`), and a matching shape is not live verification. After upgrading dsh, re-check the contract before relying on the button.

## Advantages

| Capability | What it gives you |
|---|---|
| One action, any scope | Left click or shortcut stops the whole tree; right-click previews counts and members, then picks `tree` / `agents` / `jobs` / `branch` |
| Native stop semantics | The root gets the exact `cancel({ kind: 'user' }, { keepInbox: true })`; jobs are killed with reason `stop-all`, not the archive path's "session archived" |
| Shared lock, one feedback | Button, menu and shortcut share one per-session store: no re-entry while in progress; success ✓, partial failure `!` and unconfirmed `?` all show on the button |
| Verifiable and retryable | Failed items and verification notes stay visible; retry keeps the scope and the Host re-issues only original-plan rows still on the same turn/owner; expired, cross-session or cross-scope references are rejected rather than silently becoming a fresh tree-wide stop |
| Hard limits and concurrency | `includeJobs: false` never kills; concurrent calls with the same `requestId` share one execution; activity lookups cap at 4 concurrent with a 2 s timeout and degrade |
| Nothing extra destroyed | No queue flush, no schedule deletion, no subagent disposal, no slot release, no tree sealing, no archive |
| Coverage and rollback | Best-effort catalog fallback + read-only activity verification re-issue missed targets and report gaps; pure increment, disabling or uninstalling restores native stop and double-Esc |

## When to use

- The main conversation is still thinking while several subagents write — left click or the shortcut stops the whole tree once; queued messages resume as usual.
- You only want to block runaway subagents and let the main conversation keep thinking — right-click → **Subagents only**.
- A subagent's long-running job holds resources while its turn can stay — right-click → **Background jobs only**.
- You are on a subagent's page and only want to end that branch — right-click → **Current branch** (current and its descendants plus their jobs); for the whole tree still use left click or choose Whole tree.
- A target did not stop, or verification was incomplete — the button shows `!` / `?`; left click retries the same scope, or right-click another scope.

## Entry points and scopes

There is no model-facing tool and no slash command: **stopping is the user's decision**.

| Action | Behaviour |
|---|---|
| Left click | Normally stops the whole tree; when the button is already "not fully stopped / stop not confirmed", retries the last scope instead |
| Right-click / `Shift+F10` / `ContextMenu` key | Opens the scope menu with counts and a target preview; choosing runs it immediately, with no second confirmation dialog |
| Shortcut `stop-all` | Optional, **no default key binding** — bind it in shortcut settings; always stops the whole tree, shares the button's lock and feedback, and works even when the button is hidden; registration failure is only logged |

The scope menu appears only when the Host reports `scopes: true` (so an older Host cannot mistake a non-tree scope for a tree stop). Each entry shows its target count and preview (at most 5 labels, then `+N`); empty scopes are disabled, and with `includeJobs: false` "Background jobs only" reads "Background jobs are disabled". Keyboard `↑`/`↓`/`Home`/`End` moves, `Enter` confirms, `Esc` cancels; an outside click, window blur or resize also closes it.

| scope | Stops | Leaves alone |
|---|---|---|
| `tree` (default) | Root turn + every running subagent at any depth + running/stopping jobs owned by the root or those members | Other trees, unowned jobs, schedules, queued input |
| `agents` | Only running subagents, including external-backend children visible in the catalog | Root turn; all jobs |
| `jobs` | Only running/stopping jobs owned by tree members | Root and subagents |
| `branch` | Current page session and all its descendants + jobs owned by those sessions; issued from the root page it equals `tree` | Ancestors, sibling branches and their jobs |

- Omitting `scope` or passing `null` means `tree`; any other value is rejected with `gateway/bad-request` before a single cancellation is issued.
- **`includeJobs: false` is a hard gate**: no scope, automatic re-issue, explicit retry or verification re-issue ever kills a job. A `jobs`-scoped stop then returns a successful empty plan, and the menu disables the jobs entry.
- Only running targets enter the plan; a root running alone still has `active: false`, because native stop is enough there.

## Remote API

Namespace `stopAll` (browser side `ctx.remote.stopAll`). Full fields, error details and the state machine are in the [deep mechanics](docs/DETAIL.md) ([中文](docs/DETAIL.zh.md)).

| Method | Result / notes |
|---|---|
| `status({ sessionId })` | Read-only: `{ sessionId, rootId, isRootPage, parents, root, descendants, jobs, active, teamMode, scopes: true, visible, partialTree, config }`. `parents[]` rows are `{ id, parentId }` for every live member (idle included, root excluded), used for branch-preview lineage; `descendants[]` rows are `{ id, label, turn, parentId }`; `jobs[]` rows are `{ id, owner, label, status }`; `config` carries `settleTimeoutMs`, `autoReissue`, `includeJobs`, `displayMode` |
| `stop({ sessionId, requestId, scope?, retryOf? })` | Returns `{ ok, rootId, requested, failed, plan, killedJobs, partialTree, coverageGaps, reissued, degraded }`; `ok` only means no explicit failure — `coverageGaps`/`degraded` may coexist, and the UI keeps verifying |

`plan` contains only the rows successfully requested in this call: `turn` / `subagent` are `{ id, kind, turn }` (turn may be `null`), `job` is `{ id, kind, owner }`; a retry's `plan` holds only what that retry re-issued.

`requestId` matches `^[A-Za-z0-9][A-Za-z0-9_-]{7,80}$`. Concurrent calls with the same id share the same Promise and one execution; completed results are cached (200 entries / 60 s) and a same-origin replay returns the cached result. Reusing an id with another session or scope is `gateway/bad-request`. `retryOf` must point to a cached original with the same session, same scope and a `plan`; missing/expired/still-in-progress originals, malformed ids, other sessions/scopes or a missing plan are all rejected as `gateway/bad-request` and **never fall back to a fresh tree-wide stop**. The Host's cached retry plan keeps, besides the successful public plan, targets whose first dispatch failed but whose identity was already known (`turn`/`subagent` with an integer turn, `job` with its owner), so a target that was never dispatched can still be retried in the same scope; the public `plan` still lists successful rows only. A valid retry considers original-plan rows only: turn/subagent rows must still be the same numeric turn and running; jobs must have the same id, same owner and still be `running`/`stopping`. Stale rows are skipped silently, new turns and new jobs are untouched, and no catalog or activity pass runs. Error codes: `stop-all/not-found`, `gateway/bad-request`, `gateway/cancelled`.

## Boundaries and limitations

- **Interruption is irreversible**: tool side effects already performed (files written, commands run) are not rolled back, same as native stop.
- **Display modes**: the default `displayMode: 'smart'` shows the button when subagents or jobs are active and no longer requires team mode; `team` is the 0.1.x default (it also requires the root's team mode); `always` always shows it, greyed and disabled when there is no subagent/job activity (`active === false`, including a root running alone). In `smart`/`team`, a root running alone shows no button; archived/removed or out-of-tree sessions show none. `stop` itself never looks at team mode. An explicit `requireTeamMode: true/false` is mapped to `team`/`smart` only when no valid `displayMode` is supplied; `displayMode` wins when both are present.
- **`ok` does not mean everything stopped cleanly**: activity lookups cap at 4 concurrent with a hard 2 s timeout per call; any timed-out lookup records `activity-timeout`, and any attempted set that was not fully verified (`verified < attempted`) also records `coverage-unverified`; a failed catalog records `catalog-unverified`, missing services record `*-unavailable`, and degraded root resolution sets `partialTree`. The UI labels verification gaps, degradation or an incomparable turn as "Not fully stopped / Stop not confirmed" and keeps retry available instead of claiming success; `failed` rows or the same turn/owner still running show as `!` partial. Retry honours only the original plan; auto re-issue runs at most twice and manual retry keeps the scope.
- **The root may speak again after a stop — DSH runtime behaviour**: when a stopped subagent settles, the runtime splices a `subagent-settled` inbox notice into the parent; if the parent is idle, that non-empty message starts a new turn (observed log `turn/end` → `agent/inbox/spliced {source.kind:"subagent-settled"}` → `turn/start`). The plugin only cancels, interrupts and kills; it posts no message and has no channel to intercept runtime notices. It does not violate "no auto-start on an empty queue" — the inbox genuinely had that notice. See the deep mechanics.
- The button only stops the scope the Host can see: when a parent is gone, `subagents` is missing, or the catalog/activity service is unreachable, coverage may be incomplete; `partialTree`/`degraded` say so instead of pretending it is complete.

## Deep mechanics

The Host resolves the root with `ctx.agents.get(sessionId)` (a miss is `stop-all/not-found`; it never resumes the session). A non-subagent session is its own root; otherwise it asks `subagents.rootOf`, and when that throws it walks live `parentSession` links to the highest reachable ancestor and sets `partialTree`. Scopes are computed once; the first pass runs in one synchronous tick as root → subagents → jobs, each target in its own `try/catch`. Optional catalog fallback, activity lookups capped at 4 concurrent, and read-only verification re-issues then apply only to in-scope objects. It does not use `workspace/session-stop`, which would flush queues, delete schedules and rewrite job termination reasons. The browser shares one per-session store across button, menu and shortcut; outcomes are reconciled against Host-returned plans by same turn / same owner, and new turns or new jobs count as someone else's work and are not chased. More detail: [docs/DETAIL.md](docs/DETAIL.md).

### Configuration

Set in the plugin row's `config`; applied when the plugin reloads. Unknown keys or wrong types fall back to defaults.

| Key | Default | Meaning |
|---|---|---|
| `includeJobs` | `true` | Whether jobs owned by members may be killed; `false` never kills through the whole pipeline |
| `displayMode` | `'smart'` | `'smart'` shows with activity; `'team'` also requires team mode; `'always'` always shows, greyed when idle |
| `requireTeamMode` | legacy | Only honoured without a valid `displayMode`: explicit `true` → `team`, `false` → `smart` |
| `catalogPass` | `true` | Run the catalog fallback |
| `autoReissue` | `true` | During the watch, auto re-issue the original plan while the same work is still running, at most twice |
| `settleTimeoutMs` | `8000` | Watch window; `0` verifies immediately |
| `killReason` | `'stop-all'` | Reason merged into a killed job's terminal detail |

## Changelog

- **0.2.0** — Left click / shortcut whole-tree stop, right-click preview and choice of `tree`/`agents`/`jobs`/`branch`; button, menu and shortcut share the lock and success/partial/unconfirmed feedback, partial failures retry within the same scope; `includeJobs` enforced through the whole pipeline; concurrent same-`requestId` sharing; `retryOf` restricted to the original plan's same turn and owner; activity lookups capped at 4 with timeout degradation; adds `displayMode`, `status.scopes`, `status.parents`, `descendants[].parentId`, `jobs[].owner`, `plan`. Details in [`CHANGELOG.md`](CHANGELOG.md).
- **0.1.2** — Release-hygiene only: the package moves to the scoped name `@xian-yu-zhao/dsh-stop-all`; button, slot, shortcut, Remote contract and stop pipeline unchanged. Details in [`CHANGELOG.md`](CHANGELOG.md).
- **0.1.1** — Patch: `retryOf` really re-issues still-running background jobs; vanished/settled jobs are skipped silently; startup adds a Remote-contract self-check warning. Details in [`CHANGELOG.md`](CHANGELOG.md).
- **0.1.0** — First release: whole-tree stop button, `stopAll` Remote API, coverage verification, configurable team-mode gate. Details in [`CHANGELOG.md`](CHANGELOG.md).

## License

MIT © 2026 xian-yu-zhao. See [`LICENSE`](LICENSE).
