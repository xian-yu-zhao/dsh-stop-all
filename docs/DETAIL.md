# 0.2.0 Deep mechanics

This document defines the scopes, Remote data shapes, execution order, degradation and retry rules of `@xian-yu-zhao/dsh-stop-all`. For installation and the first-screen overview see [README.en.md](../README.en.md); for building, testing and releasing see [CONTRIBUTING.md](../CONTRIBUTING.md) (Chinese).

Version baseline: the current development environment is the DSH 0.3.0-rc.5 desktop app, and **0.2.0 has not been verified live on it**. The live baseline for 0.1.x was DSH 44.7.0; that is not evidence for this release.

## 1. Tree, members and scopes

- **Root**: the root session of the tree containing `sessionId`. The Host first checks the live Agent registry; when the page session says it is a subagent, it asks `subagents.rootOf`. If that throws, it walks `header.parentSession` through live parents only, makes the highest reachable ancestor the root, and sets `partialTree: true` (the resuming `resolveAgent` is deliberately not used).
- **Member**: a live subagent strictly below the root at any depth. The root itself is not a member.
- **Job**: a `running` / `stopping` row returned by `jobs.list(owner)` whose `owner` belongs to this scope's member set; unowned jobs and jobs from other trees are never targets.

`stop` accepts four values for `scope`; omitted or `null` means `tree`. Any other value is rejected with `gateway/bad-request` before anything is issued — it never silently falls back to the whole tree.

| scope | Stops | Leaves alone |
|---|---|---|
| `tree` (default) | the root's open turn + every running subagent + jobs owned by the root or those members (subject to `includeJobs`) | other trees, unowned jobs, schedules, queued input |
| `agents` | only running subagents in the tree (including external-backend children found through the catalog) | the root turn; all jobs; out-of-scope activity |
| `jobs` | only `running` / `stopping` jobs owned by the root or tree members (subject to `includeJobs`) | root and subagents; out-of-scope jobs |
| `branch` | the current page session itself + all its descendants + jobs owned by those sessions (subject to `includeJobs`) | ancestors, siblings and their jobs |

Easy things to misread:

- **`branch` from the root page is `tree`.** It narrows only when issued from a subagent page: the anchor is that subagent, stopped through the subagent interrupt path rather than the root's `cancel`; it never climbs to stop the parent. Example: `root → child → leaf` plus `root → other`; `branch` from the `child` page stops `child`, `leaf`, `child`'s job and `leaf`'s job. `root`, `other`, and the root's and `other`'s jobs keep running.
- **`agents` excludes the root turn and all jobs.** Even if a running job shows up in the activity answer it is not an allowed category, so it is neither killed nor reported as a coverage gap.
- **`jobs` excludes every agent.** An activity answer that still lists a running child never causes a re-interrupt or a coverage gap.
- **`includeJobs: false` is absolute**: no scope (including `jobs` and `branch`), automatic re-issue or explicit retry may kill a job, and `status.jobs` is empty. A `jobs`-scoped stop with the switch off returns a successful empty plan instead of bypassing the switch.
- Only work that is actually running enters the plan: an idle root or idle child is not requested, and a re-click on a quiet tree returns `ok: true` with empty `requested` / `plan`.

## 2. Remote API

Namespace `stopAll` (browser side `ctx.remote.stopAll`). Every call binds its Gateway resource declaration to `sessionId` from the request.

### status

`status({ sessionId })` is read-only: it loads or resumes no Session and mutates nothing.

```text
{
  sessionId, rootId, isRootPage,
  parents: [{ id, parentId }],                     // every live member (idle included); root not listed
  root: { running, turn },                         // turn: number | null
  descendants: [{ id, label, turn, parentId }],    // running only; parentId is the direct parent or null
  jobs: [{ id, owner, label, status }],            // running/stopping; [] when includeJobs=false
  active, teamMode, scopes: true, visible, partialTree,
  config: { settleTimeoutMs, autoReissue, includeJobs, displayMode }
}
```

- `parents` lists `{ id, parentId }` for every live member of the tree (idle included, not just running), excluding the root; the browser walks it to decide branch membership, so a running grandchild or branch-owned job remains attributed to "current branch" even when an intermediate parent has gone idle. An older Host without `parents` falls back to the `parentId` on running descendants. `descendants` lists running subagents only; each also carries its direct `parentId` (`header.parentSession` or null). `jobs[].owner` identifies the owning session; the browser uses it to decide whether a job belongs to the current branch.
- `active` only asks whether there is work **besides the root**: `descendants.length > 0 || jobs.length > 0`. A root running alone keeps `active: false`, because native stop is enough there.
- `scopes: true` is a capability marker: this Host understands all four `request.scope` values. An older Host omits it; the browser must fall back to whole-tree stop only and not show the scope menu.
- `visible` follows the effective `displayMode`: `smart` = `active`; `team` = `active && teamMode`; `always` = `true`. `active` still reports whether there is work, and in `always` the UI owns the "visible but greyed when idle" treatment.
- `config.includeJobs` tells the UI whether jobs exist for it; `config.displayMode` is the normalized effective mode, not the raw input.
- No attachable live session: `stop-all/not-found`.

### stop

`stop({ sessionId, requestId, scope?, retryOf? })`; `scope` is above, `retryOf` is below. Returns:

```text
{
  ok, rootId, requested, failed, plan, killedJobs, partialTree,
  coverageGaps, reissued, degraded
}
```

| Field | Meaning |
|---|---|
| `ok` | Only means `failed` is empty. `coverageGaps` or `degraded` may be non-empty at the same time; the UI still watches status and the plan and must not treat `ok` alone as "everything stopped cleanly" |
| `requested` | Rows successfully requested in this call: `{ id, kind: 'turn'｜'subagent'｜'job', label }` |
| `failed` | Explicit failures in this call: `{ id, kind, label, error }`; `turn` / `subagent` rows also carry `turn` when it was captured before the attempt, and `job` rows carry `owner` |
| `plan` | The plan actually issued in this call, for browser reconciliation and later retries; successful rows only. Shape below (the cached retry plan additionally keeps some failed rows, see retryOf) |
| `killedJobs` | Number of `kind: 'job'` rows in this call's `requested` |
| `partialTree` | `true` when root resolution used the degraded ancestor walk |
| `coverageGaps` | `{ id, kind, label }` left running by read-only verification that this call could not re-issue |
| `reissued` | `{ id, kind, label }` caught by the catalog or verification pass and successfully re-issued (normal) |
| `degraded` | Degradation markers, see section 4 |

`plan` rows come in exactly three shapes:

```text
{ id, kind: 'turn',     turn }    // root turn; turn is the recorded number or null
{ id, kind: 'subagent', turn }    // subagent; turn is the recorded number or null
{ id, kind: 'job',      owner }   // job; owner is the owning session id
```

Plan rows carry no `label`; `requested` rows do. On a retry, `plan` contains only the rows re-issued this time, not a full copy of the original plan.

### Request identity, concurrency and cache

- `requestId` is generated by the caller and must match `^[A-Za-z0-9][A-Za-z0-9_-]{7,80}$` (the browser usually sends a UUID). Missing or malformed is `gateway/bad-request`.
- **Concurrent calls with the same `requestId` share one execution**: `stop` returns the very same in-flight Promise, so cancels, interrupts, job kills and result computation happen once. The second caller just awaits the same result.
- One `requestId` always denotes one `(sessionId, scope)` intent. Whether the first call is still running or already cached, changing the session or the scope is `gateway/bad-request`; an in-flight conflict sets `details.inProgress`. A different `retryOf` does not participate in this identity check; use a new `requestId` to retry.
- A completed result enters an in-process cache of at most 200 entries for 60 seconds, oldest insertion evicted first. A same-origin replay returns the cached result without executing again. The cache lives in memory and is lost when the Host restarts.
- On a transport failure the browser retries with the **same `requestId`**, so the Host collapses it into one execution or one cached return.

### retryOf: original plan only

`retryOf` is a new stop request that explicitly references an earlier completed one. That original must still be in the Host cache, belong to the same `sessionId` and the same normalized `scope`, and carry a `plan` array. Otherwise the call fails with `gateway/bad-request` (`details.reason` is `invalid`, `unknown`, `session-mismatch`, `scope-mismatch` or `invalid-plan`) and **never degrades into a fresh tree-wide stop** or issues any cancellation. An original still in flight is not available yet; only a cached record can be retried.

The `plan` kept in the cache for retries has two parts: the successful public plan, plus explicit failures from this call whose comparable identity was captured before the attempt — a `turn` / `subagent` failed row with an integer `turn` is kept as `{ id, kind, turn }`, and a `job` failed row with a string `owner` is kept as `{ id, kind, owner }`. Failures without a determinable identity (`turn` null/missing, or no owner) are not kept. This lets a target whose first dispatch failed, but whose turn or owner is known, be retried within the same scope instead of being treated as new work; those rows exist only in the cached plan, never in the public `plan`, and remain truthfully listed in `failed`.

Once validated, only rows of that original plan are considered:

- `turn` row: the current scope must include the root turn, its id must equal this root session, its recorded turn must be a concrete number, the turn table must still report that same open turn, and the Agent must still be running. Otherwise it is skipped — that turn ended or new work began, and new work is not the old target.
- `subagent` row: the current scope must contain that subagent, its recorded turn must be a concrete number that is still the same open turn, and the Agent must still be running. External catalog rows usually have no usable turn and therefore are not automatically re-issued.
- `job` row: `includeJobs` must be true, `owner` must still be in this scope's owner set, a live job with the same id from `jobs.list(owner)` must still have that `owner`, and its status must still be `running` / `stopping`. Settled, vanished or re-owned jobs are skipped silently, not reported as failures.

A retry **does not scan for new work**, run the catalog pass, run activity verification, or auto-reissue; `coverageGaps`, `reissued` and `degraded` are empty arrays in a retry result. It returns only the `plan` / `requested` it actually re-issued. Skipping stale rows of a valid original is normal; a stale *reference* (expired, other session, other scope, no plan) is the error.

### Error codes

| code | When |
|---|---|
| `gateway/bad-request` | missing/empty `sessionId`; malformed `requestId` or `retryOf`; invalid `scope`; a `requestId` reused with another session or scope; `retryOf` unavailable, from another session/scope, or without a plan |
| `stop-all/not-found` | `sessionId` is not an attachable live session (it is not resumed) |
| `gateway/cancelled` | the caller's signal aborted before a later pass; cancellations already issued are not retracted |

## 3. Execution pipeline

1. **Resolve the root and compute the scope.** `scopeTargets` derives the allowed turn target, subagent set, job-owner set, activity-query ids and catalog anchor once. The first pass, catalog pass, activity queries, verification re-issues and retry all read that same set, so out-of-scope work cannot be touched just because verification noticed it is alive.
2. **Synchronous first pass.** Within one synchronous tick: root cancel → subagent interrupt → job kill, each target in its own `try/catch`. The root gets exactly the native `cancel({ kind: 'user' }, { keepInbox: true })`; a `branch` anchored on a subagent uses the subagent path for the anchor. Subagents prefer `subagents.interrupt(id, { kind: 'user' })`; if that throws, the same member's `cancel` is a fallback and the Host logs a warning; only when both fail is it put in `failed`. Jobs call `jobs.kill(id, owner, config.killReason)`; `JOB_NOT_FOUND` / `JOB_FOREIGN_SESSION` (or equivalent messages) mean the intent already took effect or the job is unreachable, so they are neither failures nor plan rows.
3. **Activity snapshot.** Only queried when the scope includes subagents or jobs. Query ids also follow the scope: root plus relevant members for `tree` / `agents`, job owners for `jobs`, and the anchor plus its descendants for a subagent `branch`. The query is read-only `workspace/session-activity`.
4. **Catalog fallback (subagents only).** When `catalogPass` is true, the scope includes subagents, and the first pass issued something or the snapshot reports activity, call `subagents.listDescendants(anchor)`. Rows are strictly filtered by their `parentId` chain from the anchor / in-scope members: external backend executions (`mode: 'external'`) or rows without a local Session that the activity query still reports as running are re-issued; settled historical children are skipped; rows with a local idle Session are skipped too. The catalog pass has its own 2-second budget; failure only records `catalog-unverified`.
5. **Read-only verification.** Aggregate activity answers for allowed kinds (subagent/job) and allowed job owners, subtract ids already handled by the first and catalog passes, and call the rest gaps. Gaps that can be re-requested within this scope are recorded in `reissued`; the rest stay in `coverageGaps` and log `stop-all: coverage-gap`. A live local subagent is re-interrupted only when it belongs to this scope's `subagentIds` snapshot; a sibling, ancestor or agent that appeared after the snapshot began is ignored — neither re-issued nor counted as a gap. `schedule` items are always ignored.

### Activity-lookup concurrency and timeouts

Each `workspace/session-activity` call has a hard 2-second timeout, and at most 4 calls run at once (a worker pool taking ids in order). Any single call ends as `ok` / `unavailable` / `error` / `invalid` / `timeout`; it never fails the whole stop. When a call times out its worker exits immediately and takes no further ids; the underlying call is still pending, so real in-flight queries never exceed 4 and a hanging provider cannot turn the snapshot into endless batches.

- If any call timed out, `degraded` gains `activity-timeout`; successful answers still take part in verification.
- If any attempted call was not successfully verified (`verified < attempted` — all or only some failed/timed out/unavailable), `coverage-unverified` is added too; the two can coexist, and a total failure yields `activity-timeout` + `coverage-unverified`. Successful answers still drive re-issues and gaps; with zero successful answers no re-issue or gap is derived from incomplete information.
- Missing `subagents` when the scope includes subagents: `subagents-unavailable`; missing `jobs` when the scope includes jobs: `jobs-unavailable`; catalog failure: `catalog-unverified`.
- `agents` and `jobs` scopes count only their own kind toward gaps; a running job or subagent outside the scope cannot create a false gap.

**Why not the `workspace/session-stop` bus.** That path discards the root's queued input, deletes scheduled tasks and records job termination as "session archived", all of which conflict with stop semantics. Only its read-only activity query is borrowed.

## 4. Configuration

Config lives in the plugin row's `config` (the bundle patch) and applies after the plugin reloads. Unknown keys are dropped; wrong boolean types fall back to defaults; `settleTimeoutMs` accepts finite numbers `>= 0`; `killReason` is trimmed and an empty string falls back to `'stop-all'`.

| Key | Default | Meaning |
|---|---|---|
| `includeJobs` | `true` | Whether jobs owned by tree members may be killed. When `false`, no scope, retry or verification ever kills a job |
| `displayMode` | `'smart'` | `smart`: show when subagents or jobs are active; `team`: also require the root's team mode; `always`: always show, idle control greyed by the UI |
| `requireTeamMode` | legacy | Only when there is no valid `displayMode` and an explicit boolean is given: `true` → `team`, `false` → `smart`. A valid explicit `displayMode` wins; the legacy default no longer forces team mode |
| `catalogPass` | `true` | Run the catalog fallback |
| `autoReissue` | `true` | During the browser watch, auto re-issue the original plan while the same turn is still running, at most 2 times |
| `settleTimeoutMs` | `8000` | Longest browser watch for quiescence |
| `killReason` | `'stop-all'` | Reason merged into a killed job's terminal detail |

In 0.1.x the default was "render only when team mode is on" (the old `requireTeamMode: true`). 0.2.0 defaults to `smart`, which no longer requires team mode; use `displayMode: 'team'` for the old default or `always` to stay visible. `stop` itself never consults team mode: a request that reaches the Host runs when its scope has work.

## 5. Browser side

- The toolbar button sits in `conversation.input.right`, the native stop's group; its normal badge counts running subagents + listed jobs. The button, right-click menu and optional `stop-all` shortcut share one **per-session** store and one in-progress lock: the lock is taken synchronously, so a click and a shortcut in the same tick cannot both start; in-progress, success, partial and unconfirmed feedback all appear on this one button. There is no confirmation dialog.
- In the normal state left click stops the whole tree; when the button is already "not fully stopped" or "stop not confirmed", left click retries the **last scope**. The optional shortcut always stops the whole tree (it may fetch status first) and does not require the button to be visible. The shortcut registers with no default key; registration failure is only logged.
- Right click, `Shift+F10` or the `ContextMenu` key opens the scope menu. It appears only when the Host reports `scopes: true`; against an older Host no non-`tree` scope is ever sent and the menu stays closed, so "subagents only" cannot silently become a tree stop. It lists `tree` / `agents` / `jobs` / `branch` with a target count and a live preview of the highlighted scope: main/current conversation line, subagent labels (first 5, then `+N`) and job labels; the count is the in-scope root turn or current branch anchor (if running) + running subagents + listed jobs. Branch membership follows the full live-member chain in `status.parents` (idle intermediates included), so running grandchildren and branch jobs under an idle parent still enter the preview; an older Host without `parents` falls back to running descendants' `parentId`. A scope with zero targets is disabled; with `includeJobs: false`, `jobs` is disabled with "Background jobs are disabled". Choosing an entry immediately runs that scope. While open, status changes update counts and move the highlight to an enabled scope if needed. `↑`/`↓`/`Home`/`End` move among enabled entries, `Enter` activates, `Esc` closes and refocuses the button; `Tab`, an outside click, window blur or resize also closes it. No menu can open and no scope can be chosen while the in-progress lock is held. There is no model tool and no slash command: stopping is the user's decision.
- Feedback has four phases: `stopping` (shown for at least 600 ms), `success` (✓ badge, 1800 ms, then idle), `partial` (not fully stopped, `!` badge + target list + retry hint), `unconfirmed` (stop not confirmed, `?` badge + target/verification notes + retry hint). `partial` and `unconfirmed` stay on the button and are never hidden by `status.visible`, so the retry entry cannot vanish when it is needed: `partial` returns to idle once the planned targets disappear or turn into new work; `unconfirmed` with a non-empty checkable plan returns to idle only when a later refresh finds the targets ended and the whole tree `active === false`, otherwise it stays until the user retries or starts another action.
- After receiving `stop`'s `plan`, the flow reconciles each row against later status by "the same work", not merely by waiting for `active === false`: a turn/subagent counts as still running only when its recorded numeric turn equals the current one; a different turn means the old target ended and is new work, so it is not chased; a job counts as still running only with the same id and unchanged owner; a changed owner is new work too. After a `tree` stop the root turn may still be winding down (`active` false while the root is `running`), so the root is judged separately. `agents` / `jobs` / `branch` never aim at an empty tree, so a running sibling or root is not misreported as failure. When the recorded or current turn is `null` and cannot be compared, the target is neither proven stopped nor proven running: it becomes `unconfirmed`, never a guess.
- Classification: explicit `failed` rows or the same turn/owner provably still running → `partial`; transport failure but status proves work still running → `partial`; `coverageGaps`, `degraded`, `partialTree`, unconfirmable transport failure, still-running target with incomparable turn, or watch timeout without readable status → `unconfirmed`; every planned target gone or on new work (or empty plan with an inactive tree) → `quiet` (shown as success). `ok: true` together with `coverageGaps` / `degraded` does not show success.
- Automatic re-issue happens only when `autoReissue` is true, some target is judged residual (the same work), and fewer than 2 re-issues have run: a new `requestId` + `retryOf` the last request id, the same scope, original plan only. An `unconfirmed` with no failed target does not auto-reissue. The watch window is `settleTimeoutMs` (`0` means verify immediately). Manual retry (left click while partial/unconfirmed) likewise uses the most recent request id as `retryOf`, keeps the last scope, and the Host only re-issues rows from the original plan that are still the same turn / owner; new turns and new jobs are left alone.
- Each browser Remote call has its own ceiling (stop 8 s, status 5 s, whole flow 30 s). Transport failures retry with the same `requestId` after 500 ms / 1500 ms (the Host therefore executes once or returns the cached result). Cancellation or timeout never leaves `stopping` stuck forever.
- A dotted service is readable only from a Context that injected it: the browser half mounts the contribution with `ctx.remote.$mount` in `apply`, then binds `scope.remote.stopAll` inside `ctx.inject(['remote.stopAll'], scope => …)`. Reaching through the entry context throws `cannot get property "remote.stopAll" without inject`, which silently hides the button.

## 6. Known boundaries and DSH behaviour

- **Interruption is irreversible**: tool side effects already performed (files written, commands run) are not rolled back, same as native stop. Only turns and jobs stop; queued input, schedules, resident subagents and team-janitor state survive; nothing is disposed, no slot is released, no tree is sealed or archived, and no plugin-specific session event is written.
- **Only the scope the Host can see is stopped**: scope comes from the live registry plus optional catalog/activity services. When a parent is gone, `subagents` is missing or the catalog is unreachable, `partialTree` / `degraded` say so and completeness cannot be guaranteed; a missing service never prevents the plugin from loading.
- **The root may speak again by itself, and that is DSH runtime behaviour**: when a stopped child settles, the subagent runtime splices a `subagent-settled` notice into the parent's inbox (`role: "user"`, `source.kind: "subagent-settled"`, `form: "notice"`, `stopReason: "aborted"`). If the parent is idle then, that non-empty inbox starts a new turn, which looks like the main conversation resuming. Observed log from a real click: `turn/end turn=7 completed` → `agent/inbox/spliced {target:"next-turn", source.kind:"subagent-settled"}` → `turn/start turn=8`. The plugin only cancels, interrupts and kills; it posts nothing and has no channel to intercept runtime notices. This does not violate "no auto-start on an empty queue" — the inbox genuinely had that notice.
- **Display conditions**: in `smart` and `team`, a root running alone (no subagent or job activity) shows no button; native stop is enough. `always` shows it but greys it out and disables it whenever `active === false` (a root running alone counts; use native stop or a bound shortcut to stop the root then). Archived/removed sessions and sessions outside the tree get no button. `stop` is not gated by display mode or team mode.
- **The Remote contract is hand-written**: the Host imports no `@deepseek-ai/*` package and instead writes `typertRemote` plus the prototype `@deepseek-ai/dsh-typert-protocol/remote-methods` marker itself. At startup it compares shapes with builtin `agentTeams`; a mismatch only logs a warning and changes nothing, and a matching shape is not proof that behaviour was live-verified on the current DSH version. The browser half uses only the seed modules `react`, `zod` and `@deepseek-ai/dsh-client-ui-primitives`. The Host declares only `engines.node`; **do not add `engines.dsh`**.
- The 0.1.0 acceptance bar still holds: each stopped member records exactly one `turn/end aborted/user`; the root does not auto-start a turn when its queue is empty (the runtime settlement notice above aside); disabling or uninstalling the plugin restores native stop and double-Esc untouched.

## 7. History and verification status

- 0.2.0 adds: selectable scopes, a shared lock and feedback for left click and shortcut, a right-click preview menu, retry of partial failures, `includeJobs` enforced through the whole pipeline, concurrent same-`requestId` sharing, `retryOf` restricted to the original plan, activity lookups capped at 4 concurrent with timeout degradation, and `displayMode`.
- 0.1.2 switched to the scoped package; 0.1.1 fixed job re-issue, treated vanished jobs as benign and added the startup contract self-check; 0.1.0 was the first whole-tree stop. Full history: [CHANGELOG](../CHANGELOG.md).
- **Not yet verified live**: every 0.2.0 regression runs against fake Hosts and a browser-protocol VM. The real button, menu, shortcut, Remote Gateway round trip and service responses on the current 0.3.0-rc.5 desktop app have not been manually walked through. Before release, follow the live checklist in [CONTRIBUTING.md](../CONTRIBUTING.md); do not read "development environment" as "verified compatible".
