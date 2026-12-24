/**
 * @xian-yu-zhao/dsh-stop-all — browser half (0.2).
 *
 * One compact icon button in the composer tool row (`conversation.input.right`,
 * the same group as the native stop button):
 *
 *   - left click stops the whole conversation tree (default scope `tree`);
 *   - right click / Shift+F10 / the ContextMenu key opens a scope menu with a
 *     live task preview and four scopes: tree, agents, jobs, branch;
 *   - the keyboard shortcut stops the whole tree through the SAME store as the
 *     button, so the in-progress lock and the result feedback are shared.
 *
 * The Host is authoritative for what "the tree" is and for the stop outcome.
 * This file owns the button state machine, the watching loop, and the way a
 * result is presented. Results are judged against the plan the Host reports
 * (same turn / same owner = residual; a new turn is new work and is left
 * alone; a target that is still running but whose turn cannot be compared is
 * "unconfirmed", not "still running" and not "stopped").
 *
 * Compatibility: the scope menu is offered ONLY when `status.scopes === true`.
 * An older Host does not understand `scope`, so a non-tree scope would stop the
 * whole tree — for such a Host no scope is ever sent and the menu stays closed.
 *
 * The Host half lives in `lib/`, declares the `stopAll` Typert Remote service,
 * and is mounted here through `ctx.remote.$mount`.
 *
 * This file is a plain browser script (no bundler): React.createElement only,
 * seed modules only (`react`, `zod`, `@deepseek-ai/dsh-client-ui-primitives`).
 */

window.__ModuleLoader__.load({
  id: '@xian-yu-zhao/dsh-stop-all',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useRef, useMemo, useCallback } = React
    const h = React.createElement
    const { z } = require('zod')
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')

    const NS = 'stop-all'

    /** zh + en; every other locale falls back to en (locale service chain). */
    const dictionaries = {
      zh: {
        'button.aria': '停止全部',
        'button.tooltip': '点击停止整棵树：主对话 + {subagents} 个子代理 + {jobs} 个后台任务',
        'button.tooltip.click': '左键：停止整棵树（主对话 + {subagents} 个子代理 + {jobs} 个后台任务）',
        'button.tooltip.menu': '右键或 Shift+F10：选择停止范围并预览任务',
        'button.tooltip.subagentPage': '将停止整个对话树。',
        'button.tooltip.queue': '停止后，排队的 {count} 条输入会按原生规则继续。',
        'button.tooltip.irreversible': '中断不可逆：已执行的工具副作用不会撤销。',
        'button.stopping': '停止中…',
        'button.success.tree': '已停止整棵树',
        'button.success.agents': '已停止子代理',
        'button.success.jobs': '已停止后台任务',
        'button.success.branch': '已停止当前分支',
        'button.partial': '未完全停止',
        'button.partialTooltip': '未完全停止：{items}',
        'button.unconfirmed': '未能确认已停止',
        'button.unconfirmedTooltip': '未能确认已停止：{items}',
        'button.unconfirmedNotes': '核验：{notes}',
        'button.retry': '点击重试（同范围）',
        'button.inactive': '当前没有运行中的任务',
        'shortcut.label': '停止全部',
        'list.separator': '、',
        'menu.title': '选择停止范围',
        'menu.aria': '停止范围菜单',
        'menu.hint': '↑↓ 选择 · Enter 确认 · Esc 取消',
        'menu.scope.tree': '整棵树',
        'menu.scope.tree.desc': '主对话 + 所有子代理 + 它们的后台任务',
        'menu.scope.agents': '仅子代理',
        'menu.scope.agents.desc': '只停子代理，不动主对话与后台任务',
        'menu.scope.jobs': '仅后台任务',
        'menu.scope.jobs.desc': '只停树成员名下的后台任务',
        'menu.scope.branch': '当前分支',
        'menu.scope.branch.desc': '当前对话及其后代，以及它们的后台任务',
        'menu.count': '{count} 个',
        'menu.disabled.empty': '无运行中目标',
        'menu.disabled.jobsOff': '后台任务已关闭',
        'menu.preview.title': '将停止：',
        'menu.preview.none': '此范围没有运行中的任务',
        'menu.preview.root': '主对话',
        'menu.preview.current': '当前对话',
        'menu.preview.agents': '子代理 {count} 个：{items}',
        'menu.preview.jobs': '后台任务 {count} 个：{items}',
        'menu.preview.descendants': '后代子代理 {count} 个：{items}',
        'menu.preview.branchJobs': '其后台任务 {count} 个：{items}',
        'degraded.subagents-unavailable': '子代理服务不可用',
        'degraded.jobs-unavailable': '后台任务服务不可用',
        'degraded.coverage-unverified': '无法核验停止结果',
        'degraded.catalog-unverified': '无法检查完整的子代理目录',
        'degraded.partial-tree': '对话树不完整，可能遗漏成员',
        'degraded.transport': '停止请求未得到确认',
        'degraded.timeout': '停止结果核验超时',
        'degraded.error': '停止流程异常',
        'degraded.unverified': '无法核实停止结果',
      },
      en: {
        'button.aria': 'Stop all',
        'button.tooltip': 'Click to stop the whole tree: main conversation + {subagents} subagent(s) + {jobs} background job(s)',
        'button.tooltip.click': 'Left click: stop the whole tree (main conversation + {subagents} subagent(s) + {jobs} background job(s))',
        'button.tooltip.menu': 'Right click or Shift+F10: choose a stop scope and preview targets',
        'button.tooltip.subagentPage': 'This stops the whole conversation tree.',
        'button.tooltip.queue': 'After stopping, {count} queued message(s) resume as the native stop does.',
        'button.tooltip.irreversible': 'Interruption is irreversible: tool side effects already performed are not undone.',
        'button.stopping': 'Stopping…',
        'button.success.tree': 'Stopped the whole tree',
        'button.success.agents': 'Stopped subagents',
        'button.success.jobs': 'Stopped background jobs',
        'button.success.branch': 'Stopped the current branch',
        'button.partial': 'Not fully stopped',
        'button.partialTooltip': 'Not fully stopped: {items}',
        'button.unconfirmed': 'Stop not confirmed',
        'button.unconfirmedTooltip': 'Stop not confirmed: {items}',
        'button.unconfirmedNotes': 'Verification: {notes}',
        'button.retry': 'Click to retry (same scope)',
        'button.inactive': 'Nothing is running right now',
        'shortcut.label': 'Stop all',
        'list.separator': ', ',
        'menu.title': 'Choose stop scope',
        'menu.aria': 'Stop scope menu',
        'menu.hint': '↑↓ select · Enter confirm · Esc cancel',
        'menu.scope.tree': 'Whole tree',
        'menu.scope.tree.desc': 'Main conversation + all subagents + their background jobs',
        'menu.scope.agents': 'Subagents only',
        'menu.scope.agents.desc': 'Stop subagents only; leave the main conversation and jobs running',
        'menu.scope.jobs': 'Background jobs only',
        'menu.scope.jobs.desc': 'Stop only background jobs owned by tree members',
        'menu.scope.branch': 'Current branch',
        'menu.scope.branch.desc': 'Current conversation and its descendants, plus their background jobs',
        'menu.count': '{count}',
        'menu.disabled.empty': 'No running targets',
        'menu.disabled.jobsOff': 'Background jobs are disabled',
        'menu.preview.title': 'Will stop:',
        'menu.preview.none': 'Nothing is running in this scope',
        'menu.preview.root': 'Main conversation',
        'menu.preview.current': 'Current conversation',
        'menu.preview.agents': 'Subagents ({count}): {items}',
        'menu.preview.jobs': 'Background jobs ({count}): {items}',
        'menu.preview.descendants': 'Descendant subagents ({count}): {items}',
        'menu.preview.branchJobs': 'Their background jobs ({count}): {items}',
        'degraded.subagents-unavailable': 'Subagent service unavailable',
        'degraded.jobs-unavailable': 'Background job service unavailable',
        'degraded.coverage-unverified': 'Stop result could not be verified',
        'degraded.catalog-unverified': 'Full subagent catalog could not be checked',
        'degraded.partial-tree': 'Conversation tree is incomplete; some members may be missing',
        'degraded.transport': 'Stop request was not acknowledged',
        'degraded.timeout': 'Stop verification timed out',
        'degraded.error': 'Stop flow failed',
        'degraded.unverified': 'Stop result could not be verified',
      },
    }

    /** Shortest visible duration of the stopping state (plan §8.1). */
    const MIN_STOPPING_MS = 600
    /** Repeated clicks inside this window are ignored (plan §9). */
    const CLICK_DEBOUNCE_MS = 300
    /** How long a fully successful stop stays visible before settling to idle. */
    const SUCCESS_FEEDBACK_MS = 1800
    /** Fallback silence-watch upper bound when the Host reports no config. */
    const DEFAULT_SETTLE_MS = 8000
    /** Safety net so a hung transport can never leave the button spinning forever. */
    const FLOW_DEADLINE_MS = 30000
    /** Per-call ceilings; the Remote carrier has its own timeout and this caps the spill. */
    const STOP_CALL_TIMEOUT_MS = 8000
    const STATUS_CALL_TIMEOUT_MS = 5000
    /** Transport retry spacing for one stop request id (same id, so the Host cache dedupes). */
    const TRANSPORT_RETRY_DELAYS = [500, 1500]
    /** Automatic re-issues while the same turn is still running (plan §12). */
    const MAX_REISSUE = 2
    /** Watch schedule, cumulative from the stop response (plan §6). */
    const WATCH_BASE_OFFSETS = [500, 1000, 2000, 4000, 6000, 8000, 12000, 16000]
    /** Tooltip / preview item budget; the rest becomes `+N` (plan §4.1). */
    const MAX_TOOLTIP_ITEMS = 5
    /** The four scopes the Host understands when `status.scopes === true`. */
    const SCOPES = ['tree', 'agents', 'jobs', 'branch']
    /** Fallback menu geometry used when the viewport is unknown (tests). */
    const MENU_WIDTH = 272
    const MENU_HEIGHT = 300
    const MENU_MARGIN = 8

    /* --------------------------------------------------------------- *
     * Remote contribution: mount the Host namespace `stopAll`.
     * --------------------------------------------------------------- */

    function stopAllContribution(z) {
      const codec = () => ({
        mode: 'strict',
        typeSymbol: '@xian-yu-zhao/dsh-stop-all#StopAllRequest',
        create: () => z.object({
          sessionId: z.string(),
          requestId: z.string().optional(),
          retryOf: z.string().optional(),
          scope: z.enum(['tree', 'agents', 'jobs', 'branch']).optional(),
        }),
      })
      const method = (name) => ({
        id: `@xian-yu-zhao/dsh-stop-all#stopAll/${name}`,
        service: 'stopAll',
        namespace: 'stopAll',
        method: name,
        invocation: { kind: 'direct' },
        parameters: [{
          name: 'request',
          wire: 'request',
          source: 'json',
          acceptsUndefined: false,
          codec: codec(),
          strictCodec: codec(),
        }],
        cancellation: { parameter: 'signal' },
        result: { mode: 'src-json' },
      })
      return { package: '@xian-yu-zhao/dsh-stop-all', descriptors: [method('status'), method('stop')] }
    }

    /* --------------------------------------------------------------- *
     * Small utilities.
     * --------------------------------------------------------------- */

    function createRequestId() {
      try {
        if (typeof globalThis !== 'undefined' && globalThis.crypto !== undefined
          && typeof globalThis.crypto.randomUUID === 'function') {
          return globalThis.crypto.randomUUID()
        }
      } catch (error) {
        // Fall through to the random fallback.
      }
      return `stop-all-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    }

    function abortError() {
      const error = new Error('stop-all: aborted')
      error.name = 'AbortError'
      return error
    }

    function timeoutError(label) {
      const error = new Error(`stop-all: ${label} timed out`)
      error.name = 'TimeoutError'
      return error
    }

    /** Abortable sleep; the caller's AbortController owns the timer. */
    function delay(ms, signal) {
      return new Promise((resolve, reject) => {
        if (signal !== undefined && signal !== null && signal.aborted === true) {
          reject(abortError())
          return
        }
        const timer = setTimeout(() => {
          cleanup()
          resolve()
        }, Math.max(0, ms))
        const onAbort = () => {
          cleanup()
          reject(abortError())
        }
        function cleanup() {
          clearTimeout(timer)
          if (signal !== undefined && signal !== null && typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onAbort)
          }
        }
        if (signal !== undefined && signal !== null && typeof signal.addEventListener === 'function') {
          signal.addEventListener('abort', onAbort, { once: true })
        }
      })
    }

    /** Race one Remote invocation against a ceiling and the caller's signal. */
    async function callWithTimeout(invoke, timeoutMs, signal) {
      let timer = null
      let onAbort = null
      try {
        return await Promise.race([
          Promise.resolve().then(invoke),
          new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(timeoutError('remote call')), Math.max(1, timeoutMs))
            if (signal !== undefined && signal !== null && typeof signal.addEventListener === 'function') {
              onAbort = () => reject(abortError())
              signal.addEventListener('abort', onAbort, { once: true })
            }
          }),
        ])
      } finally {
        if (timer !== null) clearTimeout(timer)
        if (onAbort !== null && signal !== undefined && signal !== null
          && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort)
        }
      }
    }

    /** Read a Host status view without throwing; null means "unknown". */
    async function fetchStatusSafe(stopAll, sessionId, signal, logger) {
      try {
        const response = await callWithTimeout(
          () => stopAll.status({ sessionId }, signal),
          STATUS_CALL_TIMEOUT_MS,
          signal,
        )
        if (response !== null && typeof response === 'object' && response.ok === true) {
          return response.value === undefined ? null : response.value
        }
        if (response !== null && typeof response === 'object') {
          logger?.warn?.('stop-all: status request failed', response.error)
        }
        return null
      } catch (error) {
        if (signal !== undefined && signal !== null && signal.aborted === true) throw error
        logger?.warn?.('stop-all: status request failed', error)
        return null
      }
    }

    function normalizeScope(value) {
      return SCOPES.indexOf(value) >= 0 ? value : 'tree'
    }

    /**
     * Issue one `stop` request, retrying transport failures with the SAME request
     * id (the Host answers cached results for a repeated id, plan §7.5).
     *
     * `scope` is serialized ONLY when `deps.supportsScopes === true` (the Host
     * advertised `status.scopes`). Sending an unknown field to an older Host is
     * harmless, but sending a scope it does not implement would stop the whole
     * tree instead of the chosen scope — so it is omitted, and the default
     * (`tree`) applies. `retryOf` keeps the original scope for the same reason.
     * @returns `{ ok: true, value }` or `{ ok: false, error }` after the retries.
     */
    async function issueStop(deps, requestId, retryOf, deadline, scope) {
      const { stopAll, sessionId, signal, logger } = deps
      const request = { sessionId, requestId }
      if (typeof retryOf === 'string' && retryOf !== '') request.retryOf = retryOf
      if (deps.supportsScopes === true) request.scope = normalizeScope(scope)
      let lastError = null
      for (let attempt = 0; attempt <= TRANSPORT_RETRY_DELAYS.length; attempt += 1) {
        if (attempt > 0) await delay(TRANSPORT_RETRY_DELAYS[attempt - 1], signal)
        if (Date.now() >= deadline) break
        try {
          const response = await callWithTimeout(
            () => stopAll.stop(request, signal),
            Math.min(STOP_CALL_TIMEOUT_MS, Math.max(1000, deadline - Date.now())),
            signal,
          )
          if (response !== null && typeof response === 'object' && response.ok === true) {
            return { ok: true, value: response.value === undefined ? null : response.value }
          }
          lastError = (response !== null && typeof response === 'object')
            ? response.error
            : new Error('stop-all: stop request failed')
        } catch (error) {
          if (signal !== undefined && signal !== null && signal.aborted === true) throw error
          lastError = error
        }
      }
      logger?.warn?.('stop-all: stop request failed after transport retries', lastError)
      return { ok: false, error: lastError }
    }

    /* --------------------------------------------------------------- *
     * Plan / status helpers. Every field is read defensively: the Host
     * contract is "at least these fields", never "exactly these".
     * --------------------------------------------------------------- */

    function isPlainRow(value) {
      return value !== null && typeof value === 'object' && typeof value.id === 'string' && value.id !== ''
    }

    function numOrNull(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    }

    function labelOf(target) {
      if (target === null || typeof target !== 'object') return ''
      if (typeof target.label === 'string' && target.label !== '') return target.label
      if (typeof target.id === 'string' && target.id !== '') return target.id
      return ''
    }

    function dedupeStrings(values) {
      const seen = new Set()
      const out = []
      for (const value of values ?? []) {
        if (typeof value !== 'string' || value === '' || seen.has(value)) continue
        seen.add(value)
        out.push(value)
      }
      return out
    }

    function dedupeLabels(targets) {
      const seen = new Set()
      const labels = []
      for (const target of targets ?? []) {
        const label = labelOf(target)
        if (label === '' || seen.has(label)) continue
        seen.add(label)
        labels.push(label)
      }
      return labels
    }

    /** Join displayed labels: at most five, the remainder summarized as `+N`. */
    function formatItems(labels, separator) {
      const sep = typeof separator === 'string' && separator !== '' ? separator : '、'
      const list = dedupeStrings(labels)
      const shown = list.slice(0, MAX_TOOLTIP_ITEMS)
      const rest = list.length - shown.length
      const base = shown.join(sep)
      if (shown.length === 0) return ''
      return rest > 0 ? `${base} +${rest}` : base
    }

    /**
     * Normalize one plan row (`{ id, kind, turn, owner, label }`) from a status
     * snapshot, a stop result, a failed row, or a coverage gap. Missing
     * turn/owner/label are filled from `fallbackRows` (the pre-stop snapshot)
     * only when `fillTurn` / `fillOwner` allow it: a Host-reported `turn: null`
     * on a stop plan row means "unknown", not "look it up in the old snapshot".
     */
    function normalizePlanRow(row, fallbackRows, fillTurn, fillOwner) {
      if (row === null || typeof row !== 'object' || typeof row.id !== 'string' || row.id === '') return null
      const fillT = fillTurn !== false
      const fillO = fillOwner !== false
      const list = Array.isArray(fallbackRows) ? fallbackRows : []
      let fb = null
      if (row.kind === 'turn' || row.kind === 'subagent' || row.kind === 'job') {
        for (const cand of list) {
          if (cand !== null && typeof cand === 'object' && cand.id === row.id && cand.kind === row.kind) { fb = cand; break }
        }
      } else {
        for (const cand of list) {
          if (cand !== null && typeof cand === 'object' && cand.id === row.id) { fb = cand; break }
        }
      }
      const kind = row.kind === 'turn' || row.kind === 'subagent' || row.kind === 'job'
        ? row.kind
        : (fb !== null && typeof fb.kind === 'string' ? fb.kind : null)
      if (kind === null) return null
      let turn = numOrNull(row.turn)
      if (turn === null && fillT && fb !== null) turn = numOrNull(fb.turn)
      let owner = typeof row.owner === 'string' && row.owner !== '' ? row.owner : null
      if (owner === null && fillO && fb !== null && typeof fb.owner === 'string' && fb.owner !== '') owner = fb.owner
      let label = typeof row.label === 'string' && row.label !== '' ? row.label : ''
      if (label === '' && fb !== null && typeof fb.label === 'string' && fb.label !== '') label = fb.label
      if (label === '') label = row.id
      return { id: row.id, kind, label, turn, owner }
    }

    function normalizePlanRows(input) {
      if (Array.isArray(input)) {
        const rows = []
        for (const row of input) {
          const normalized = normalizePlanRow(row, null, true, true)
          if (normalized !== null) rows.push(normalized)
        }
        return rows
      }
      if (input !== null && typeof input === 'object') {
        const rows = []
        for (const row of legacyPlanRows(input)) {
          const normalized = normalizePlanRow(row, null, true, true)
          if (normalized !== null) rows.push(normalized)
        }
        return rows
      }
      return []
    }

    /** Convert the 0.1.x in-memory plan shape into trackable rows. */
    function legacyPlanRows(plan, rootIdHint) {
      if (plan === null || typeof plan !== 'object') return []
      if (Array.isArray(plan)) return plan
      const rows = []
      if (plan.rootRunning === true || typeof plan.rootTurn === 'number') {
        rows.push({
          id: typeof plan.rootId === 'string' && plan.rootId !== '' ? plan.rootId : (rootIdHint ?? '__root__'),
          kind: 'turn',
          label: '',
          turn: numOrNull(plan.rootTurn),
          owner: null,
        })
      }
      const members = plan.members
      if (members !== null && members !== undefined && typeof members.forEach === 'function') {
        members.forEach((value, id) => {
          if (typeof id !== 'string') return
          const turn = typeof value === 'number' ? value : (value !== null && typeof value === 'object' ? numOrNull(value.turn) : null)
          rows.push({ id, kind: 'subagent', label: '', turn, owner: null })
        })
      }
      const jobs = plan.jobs
      if (jobs !== null && jobs !== undefined && typeof jobs.forEach === 'function') {
        jobs.forEach((job) => {
          if (typeof job === 'string') {
            rows.push({ id: job, kind: 'job', label: '', turn: null, owner: null })
          } else if (job !== null && typeof job === 'object' && typeof job.id === 'string') {
            rows.push({ id: job.id, kind: 'job', label: '', turn: null, owner: typeof job.owner === 'string' ? job.owner : null })
          }
        })
      }
      return rows
    }

    /** 0.1.x plan shape, kept for callers/tests that still ask for it. */
    function planFromStatus(status) {
      const members = new Map()
      for (const member of status?.descendants ?? []) {
        if (member === null || typeof member !== 'object') continue
        if (typeof member.id !== 'string') continue
        members.set(member.id, typeof member.turn === 'number' ? member.turn : null)
      }
      const jobs = new Set()
      for (const job of status?.jobs ?? []) {
        if (job === null || typeof job !== 'object') continue
        if (typeof job.id === 'string') jobs.add(job.id)
      }
      return {
        rootId: typeof status?.rootId === 'string' ? status.rootId : null,
        rootTurn: typeof status?.root?.turn === 'number' ? status.root.turn : null,
        rootRunning: status?.root?.running === true,
        members,
        jobs,
      }
    }

    /**
     * Split the running targets of one status snapshot into the four scopes.
     *
     * `tree` = root turn + every running descendant + every running job owned
     * by a tree member; `agents` = running descendants only; `jobs` = running
     * jobs only; `branch` = the current session (root or subagent) + its
     * running descendants + jobs owned by those members. `includeJobs: false`
     * hides every job from every scope (the Host never kills one then).
     *
     * `previewAgents` excludes the current subagent itself for `branch`, so the
     * preview can show "current conversation" separately from its descendants.
     */
    function scopeTargets(status, sessionId) {
      const emptyTarget = { root: false, current: false, currentIsRoot: false, agents: [], previewAgents: [], jobs: [] }
      const fallback = { tree: emptyTarget, agents: emptyTarget, jobs: emptyTarget, branch: emptyTarget }
      if (status === null || status === undefined || typeof status !== 'object') return fallback
      const rootId = typeof status.rootId === 'string' && status.rootId !== '' ? status.rootId : null
      const rootRunning = status.root?.running === true
      const desc = (Array.isArray(status.descendants) ? status.descendants : [])
        .filter(member => member !== null && typeof member === 'object' && typeof member.id === 'string' && member.id !== '')
      const includeJobs = status.config?.includeJobs !== false
      const jobs = includeJobs && Array.isArray(status.jobs)
        ? status.jobs.filter(job => job !== null && typeof job === 'object' && typeof job.id === 'string' && job.id !== '')
        : []
      // `parents` lists every member of the tree, idle ones included, so the
      // branch can be derived through an idle intermediate node. Older Hosts
      // have no `parents`; fall back to the running descendants' parentId.
      const byId = new Map()
      for (const member of Array.isArray(status.parents) ? status.parents : []) {
        if (member === null || typeof member !== 'object' || typeof member.id !== 'string' || member.id === '') continue
        byId.set(member.id, member)
      }
      for (const member of desc) {
        if (!byId.has(member.id)) byId.set(member.id, member)
      }
      const branchIds = new Set()
      for (const member of byId.values()) {
        if (member.id === sessionId) { branchIds.add(member.id); continue }
        let cur = member
        let guard = 0
        while (guard < 1024) {
          guard += 1
          const parentId = typeof cur.parentId === 'string' && cur.parentId !== '' ? cur.parentId : null
          if (parentId === null) break
          if (parentId === sessionId) { branchIds.add(member.id); break }
          const parent = byId.get(parentId)
          if (parent === undefined) break
          cur = parent
        }
      }
      const branchAgents = desc.filter(member => branchIds.has(member.id))
      const branchJobs = jobs.filter(job => typeof job.owner === 'string' && (job.owner === sessionId || branchIds.has(job.owner)))
      const currentIsRoot = rootId !== null && sessionId === rootId
      const currentIsSubagent = !currentIsRoot && desc.some(member => member.id === sessionId)
      const branchCurrent = currentIsRoot ? rootRunning : currentIsSubagent
      const branchPreviewAgents = currentIsRoot ? branchAgents : branchAgents.filter(member => member.id !== sessionId)
      return {
        tree: { root: rootRunning, current: rootRunning, currentIsRoot: true, agents: desc, previewAgents: desc, jobs },
        agents: { root: false, current: false, currentIsRoot: false, agents: desc, previewAgents: desc, jobs: [] },
        jobs: { root: false, current: false, currentIsRoot: false, agents: [], previewAgents: [], jobs },
        branch: {
          root: branchCurrent && currentIsRoot,
          current: branchCurrent,
          currentIsRoot,
          agents: branchAgents,
          previewAgents: branchPreviewAgents,
          jobs: branchJobs,
        },
      }
    }

    /** Turn one scope's targets into trackable plan rows. */
    function targetsToRows(targets, status) {
      const rows = []
      if (targets === null || targets === undefined || typeof targets !== 'object') return rows
      if (targets.root === true && targets.currentIsRoot === true && status !== null && typeof status === 'object' && status.root) {
        rows.push({
          id: typeof status.rootId === 'string' && status.rootId !== '' ? status.rootId : '__root__',
          kind: 'turn',
          label: labelOf(status.root) || (typeof status.rootId === 'string' ? status.rootId : ''),
          turn: numOrNull(status.root.turn),
          owner: null,
        })
      }
      for (const member of targets.agents ?? []) {
        if (!isPlainRow(member)) continue
        rows.push({ id: member.id, kind: 'subagent', label: labelOf(member), turn: numOrNull(member.turn), owner: null })
      }
      for (const job of targets.jobs ?? []) {
        if (!isPlainRow(job)) continue
        rows.push({
          id: job.id,
          kind: 'job',
          label: labelOf(job),
          turn: null,
          owner: typeof job.owner === 'string' && job.owner !== '' ? job.owner : null,
        })
      }
      return rows
    }

    /** The targets one scope would stop, taken from a status snapshot. */
    function trackedPlanFromStatus(status, scope, sessionId) {
      if (status === null || status === undefined || typeof status !== 'object') return []
      const targets = scopeTargets(status, sessionId)
      return targetsToRows(targets[normalizeScope(scope)] ?? targets.tree, status)
    }

    /**
     * Menu model: supported only when the Host advertises `scopes: true`.
     * Counts are exact target counts for the scope; `preview` carries labels.
     */
    function buildMenuModel(status, sessionId) {
      if (status === null || status === undefined || typeof status !== 'object' || status.scopes !== true) {
        return { supported: false, scopes: [], total: 0, includeJobs: true }
      }
      const targets = scopeTargets(status, sessionId)
      const includeJobs = status.config?.includeJobs !== false
      const entries = []
      for (const scope of SCOPES) {
        const target = targets[scope]
        const agents = target.agents ?? []
        const jobs = target.jobs ?? []
        const count = (target.root === true ? 1 : 0) + agents.length + jobs.length
        const enabled = count > 0
        let disabledReasonKey = null
        if (!enabled) {
          disabledReasonKey = scope === 'jobs' && !includeJobs ? 'menu.disabled.jobsOff' : 'menu.disabled.empty'
        }
        entries.push({
          scope,
          labelKey: `menu.scope.${scope}`,
          descKey: `menu.scope.${scope}.desc`,
          count,
          enabled,
          disabledReasonKey,
          preview: {
            current: target.current === true,
            agents: dedupeLabels((target.previewAgents ?? []).map(member => ({ id: member.id, label: labelOf(member) }))),
            jobs: dedupeLabels(jobs),
          },
        })
      }
      return { supported: true, scopes: entries, total: entries[0].count, includeJobs }
    }

    /** Localized preview lines for the currently highlighted menu scope. */
    function previewLines(entry, t, separator) {
      const lines = []
      if (entry === null || entry === undefined) return lines
      const preview = entry.preview ?? { current: false, agents: [], jobs: [] }
      if (preview.current === true) lines.push(t(entry.scope === 'branch' ? 'menu.preview.current' : 'menu.preview.root'))
      if (Array.isArray(preview.agents) && preview.agents.length > 0) {
        lines.push(t(entry.scope === 'branch' ? 'menu.preview.descendants' : 'menu.preview.agents', {
          count: preview.agents.length,
          items: formatItems(preview.agents, separator),
        }))
      }
      if (Array.isArray(preview.jobs) && preview.jobs.length > 0) {
        lines.push(t(entry.scope === 'branch' ? 'menu.preview.branchJobs' : 'menu.preview.jobs', {
          count: preview.jobs.length,
          items: formatItems(preview.jobs, separator),
        }))
      }
      if (lines.length === 0) {
        lines.push(t(typeof entry.disabledReasonKey === 'string' ? entry.disabledReasonKey : 'menu.preview.none'))
      }
      return lines
    }

    /**
     * Compare a tracked plan against a fresh status.
     *
     *   residual — the SAME work is demonstrably still running (same id, same
     *              numeric turn; for jobs, same id and not a different owner);
     *   unknown  — the target is still running but the turn/owner cannot be
     *              compared (null on either side): "unconfirmed", never guessed;
     *   stopped  — gone, or now running a DIFFERENT turn / owned by someone
     *              else: that is new work and is deliberately left alone.
     */
    function judgeTracked(rows, status) {
      const residual = []
      const unknown = []
      const stopped = []
      const list = Array.isArray(rows) ? rows : []
      if (status === null || status === undefined || typeof status !== 'object') {
        for (const row of list) unknown.push(row)
        return { residual, unknown, stopped }
      }
      const desc = Array.isArray(status.descendants) ? status.descendants : []
      const jobs = Array.isArray(status.jobs) ? status.jobs : []
      for (const row of list) {
        if (row === null || typeof row !== 'object' || typeof row.id !== 'string') continue
        if (row.kind === 'turn') {
          const root = status.root
          if (root === null || root === undefined || typeof root !== 'object' || root.running !== true) { stopped.push(row); continue }
          const planned = numOrNull(row.turn)
          const current = numOrNull(root.turn)
          if (planned !== null && current !== null) {
            if (planned === current) residual.push(row)
            else stopped.push(row)
          } else unknown.push(row)
          continue
        }
        if (row.kind === 'subagent') {
          const member = desc.find(candidate => candidate !== null && typeof candidate === 'object' && candidate.id === row.id)
          if (member === undefined) { stopped.push(row); continue }
          const planned = numOrNull(row.turn)
          const current = numOrNull(member.turn)
          if (planned !== null && current !== null) {
            if (planned === current) residual.push(row)
            else stopped.push(row)
          } else unknown.push(row)
          continue
        }
        if (row.kind === 'job') {
          const job = jobs.find(candidate => candidate !== null && typeof candidate === 'object' && candidate.id === row.id)
          if (job === undefined) { stopped.push(row); continue }
          const plannedOwner = typeof row.owner === 'string' && row.owner !== '' ? row.owner : null
          const currentOwner = typeof job.owner === 'string' && job.owner !== '' ? job.owner : null
          if (plannedOwner !== null && currentOwner !== null && plannedOwner !== currentOwner) stopped.push(row)
          else residual.push(row)
        }
      }
      return { residual, unknown, stopped }
    }

    /**
     * 0.1.x helper kept by name: whether any planned target is still doing the
     * same work. New-turn work does not count.
     */
    function sameTurnStillRunning(status, plan) {
      if (status === null || status === undefined || plan === null || plan === undefined) return false
      const rootId = status.rootId
      const rows = normalizePlanRows(plan).concat(
        legacyPlanRows(plan, rootId).map(row => normalizePlanRow(row, null, true, true)).filter(Boolean),
      )
      return judgeTracked(rows, status).residual.length > 0
    }

    /** Names of targets a stop result explicitly could not handle. */
    function failedLabels(result) {
      return dedupeLabels([
        ...(Array.isArray(result?.failed) ? result.failed : []),
        ...(Array.isArray(result?.coverageGaps) ? result.coverageGaps : []),
      ])
    }

    /** Remaining work after a watch timeout: descendants and jobs, root as a last resort. */
    function remainingLabels(status) {
      const labels = dedupeLabels([
        ...(status?.descendants ?? []),
        ...(status?.jobs ?? []),
      ])
      if (labels.length === 0 && status?.root?.running === true) {
        const rootLabel = labelOf({ id: status.rootId })
        if (rootLabel !== '') labels.push(rootLabel)
      }
      return labels
    }

    function normalizeDisplayMode(value) {
      return value === 'team' || value === 'always' || value === 'smart' ? value : 'smart'
    }

    /** Host config carried by status / stop results, with documented fallbacks. */
    function resolveConfig() {
      let settleTimeoutMs = DEFAULT_SETTLE_MS
      let autoReissue = true
      let includeJobs = true
      let displayMode = 'smart'
      for (let index = 0; index < arguments.length; index += 1) {
        const source = arguments[index]
        const config = source?.config
        if (config === null || typeof config !== 'object') continue
        if (typeof config.settleTimeoutMs === 'number' && Number.isFinite(config.settleTimeoutMs)
          && config.settleTimeoutMs >= 0) {
          settleTimeoutMs = config.settleTimeoutMs
        }
        if (typeof config.autoReissue === 'boolean') autoReissue = config.autoReissue
        if (typeof config.includeJobs === 'boolean') includeJobs = config.includeJobs
        if (config.displayMode === 'smart' || config.displayMode === 'team' || config.displayMode === 'always') {
          displayMode = config.displayMode
        }
      }
      return { settleTimeoutMs, autoReissue, includeJobs, displayMode }
    }

    /**
     * Cumulative poll offsets, always ending exactly at the settle bound.
     * A settle bound of 0 means "verify right now": `[0]`, not the fallback.
     */
    function watchOffsets(settleTimeoutMs) {
      const valid = typeof settleTimeoutMs === 'number' && Number.isFinite(settleTimeoutMs) && settleTimeoutMs >= 0
      const cap = valid ? settleTimeoutMs : DEFAULT_SETTLE_MS
      if (cap === 0) return [0]
      const offsets = WATCH_BASE_OFFSETS.filter((ms) => ms < cap)
      if (offsets[offsets.length - 1] !== cap) offsets.push(cap)
      return offsets
    }

    function labelsOfRows(rows) {
      return dedupeStrings((Array.isArray(rows) ? rows : []).map(row => (row === null || typeof row !== 'object' ? '' : (typeof row.label === 'string' && row.label !== '' ? row.label : row.id))))
    }

    function mergeRowLists() {
      const map = new Map()
      for (let index = 0; index < arguments.length; index += 1) {
        for (const row of Array.isArray(arguments[index]) ? arguments[index] : []) {
          if (row === null || typeof row !== 'object' || typeof row.id !== 'string') continue
          map.set(`${row.kind}:${row.id}`, row)
        }
      }
      return [...map.values()]
    }

    /* --------------------------------------------------------------- *
     * Stop + watch flow (shared by the button, menu, and shortcut).
     * --------------------------------------------------------------- */

    /**
     * Stop once in the requested scope, then watch until every planned target
     * is confirmed stopped (or has become new work).
     *
     * Outcome kinds:
     *   quiet        — every planned target is gone or running a new turn;
     *   partial      — at least one planned target is provably still running
     *                  the same work (same turn / same job owner), or the Host
     *                  explicitly failed it;
     *   unconfirmed  — the stop or its verification could not be trusted
     *                  (transport failure, coverage gap, degraded pass,
     *                  partial tree, timeout with no readable status, a target
     *                  still running with an unknown turn).
     *
     * @returns `{ kind, status, result, items, rows, notes, reason, plan, scope, requestId }`.
     */
    async function performStopTree(deps) {
      const { stopAll, sessionId, signal, logger } = deps
      const effectiveScope = deps.supportsScopes === true ? normalizeScope(deps.scope) : 'tree'
      const deadline = Date.now() + FLOW_DEADLINE_MS
      const prePlanRows = normalizePlanRows(deps.plan)
      const isRetryFlow = typeof deps.retryOf === 'string' && deps.retryOf !== ''
      let tracked = prePlanRows.slice()
      let anchorId = isRetryFlow ? deps.retryOf : null
      let result = null
      let lastStatus = null
      let planKnown = prePlanRows.length > 0
      let softIncomplete = false

      const finish = (kind, extra) => {
        const fields = extra === undefined ? {} : extra
        const rows = Array.isArray(fields.rows) ? fields.rows : []
        const out = Object.assign({
          kind,
          status: lastStatus,
          result,
          items: labelsOfRows(rows),
          notes: [],
          rows,
          reason: kind === 'quiet' ? 'quiet' : 'timeout',
          plan: tracked,
          scope: effectiveScope,
          requestId: anchorId,
        }, fields)
        out.rows = rows
        if (!Array.isArray(fields.items)) out.items = labelsOfRows(rows)
        return out
      }

      const mergeTracked = (rows) => {
        const map = new Map()
        for (const row of tracked) map.set(`${row.kind}:${row.id}`, row)
        for (const row of rows) map.set(`${row.kind}:${row.id}`, row)
        tracked = [...map.values()]
      }

      const normalizeList = (value, fallback) => {
        const out = []
        for (const row of Array.isArray(value) ? value : []) {
          const normalized = normalizePlanRow(row, fallback, true, true)
          if (normalized !== null) out.push(normalized)
        }
        return out
      }

      /**
       * Absorb one stop result: merge its plan rows (authoritative on a first
       * stop: they replace the pre-stop guess), enrich failed/gap rows with
       * what the status knew, and track those too so residuals stay visible.
       */
      const absorb = (raw, firstStop) => {
        const info = { ok: true, planRows: null, failed: [], gaps: [], degraded: [], partialTree: false }
        if (raw === null || raw === undefined || typeof raw !== 'object') { info.ok = false; return info }
        info.ok = raw.ok !== false
        if (Array.isArray(raw.plan)) {
          const rows = []
          for (const row of raw.plan) {
            const normalized = normalizePlanRow(row, tracked.concat(prePlanRows), false, true)
            if (normalized !== null) rows.push(normalized)
          }
          info.planRows = rows
          if (firstStop && !isRetryFlow) tracked = []
          mergeTracked(rows)
          planKnown = true
        }
        const fallback = tracked.concat(prePlanRows)
        info.failed = normalizeList(raw.failed, fallback)
        info.gaps = normalizeList(raw.coverageGaps, fallback)
        info.degraded = (Array.isArray(raw.degraded) ? raw.degraded : []).filter(code => typeof code === 'string' && code !== '')
        info.partialTree = raw.partialTree === true
        if (info.failed.length > 0) mergeTracked(info.failed)
        if (info.gaps.length > 0) mergeTracked(info.gaps)
        return info
      }

      const refreshLastStatus = async () => {
        const fresh = await fetchStatusSafe(stopAll, sessionId, signal, logger)
        if (fresh !== null) lastStatus = fresh
        return lastStatus
      }

      const flagNotes = (info) => info.degraded.concat(info.partialTree ? ['partial-tree'] : [])

      /** A stop outcome whose terminal flags are already known. */
      const settleFlags = async (info) => {
        const notes = flagNotes(info)
        if (info.failed.length > 0) {
          await refreshLastStatus()
          const judged = lastStatus === null ? { residual: [] } : judgeTracked(tracked, lastStatus)
          return finish('partial', { reason: 'result', rows: mergeRowLists(info.failed, judged.residual), notes })
        }
        if (info.gaps.length > 0) {
          await refreshLastStatus()
          return finish('unconfirmed', { reason: 'result', rows: info.gaps, notes })
        }
        if (notes.length > 0) {
          await refreshLastStatus()
          return finish('unconfirmed', { reason: 'result', notes })
        }
        if (info.ok !== true) softIncomplete = true
        return null
      }

      /** Transport failure (or an unreadable result): reconcile before declaring anything. */
      const reconcile = async (reason) => {
        await refreshLastStatus()
        if (lastStatus === null) return finish('unconfirmed', { reason, notes: [reason] })
        const judged = judgeTracked(tracked, lastStatus)
        if (judged.residual.length > 0) return finish('partial', { reason, rows: judged.residual, notes: [reason] })
        if (judged.unknown.length > 0) return finish('unconfirmed', { reason, rows: judged.unknown, notes: [reason] })
        if (tracked.length === 0) {
          if (lastStatus.active === false) return finish('quiet', { reason: 'reconciled' })
          return finish('unconfirmed', { reason, notes: [reason] })
        }
        return finish('quiet', { reason: 'reconciled' })
      }

      const firstRequestId = createRequestId()
      const first = await issueStop(
        deps,
        firstRequestId,
        isRetryFlow ? deps.retryOf : undefined,
        deadline,
        effectiveScope,
      )

      if (first.ok !== true) {
        // Keep the id we tried so a manual retry can ask the Host to re-issue
        // that exact request (`retryOf`); if the Host never saw it, the Host
        // answers `unknown` and nothing is widened.
        if (anchorId === null) anchorId = firstRequestId
        return reconcile('transport')
      }

      result = first.value
      anchorId = firstRequestId
      if (result === null || result === undefined || typeof result !== 'object') return reconcile('unverified')

      let info = absorb(result, true)
      let terminal = await settleFlags(info)
      if (terminal !== null) return terminal

      // `config` arrives already extracted (`{ settleTimeoutMs, autoReissue }`),
      // while `result` / `lastStatus` are status-shaped sources; normalize the first.
      const effective = resolveConfig({ config: deps.config }, result, lastStatus)
      const offsets = watchOffsets(effective.settleTimeoutMs)
      const watchStartedAt = Date.now()
      let reissues = 0

      for (const offset of offsets) {
        const targetTime = watchStartedAt + offset
        if (targetTime > deadline) break
        await delay(targetTime - Date.now(), signal)

        const current = await fetchStatusSafe(stopAll, sessionId, signal, logger)
        if (current === null) continue
        lastStatus = current
        const judged = judgeTracked(tracked, current)
        const nothingKnown = tracked.length === 0 && !planKnown

        if (judged.residual.length === 0 && judged.unknown.length === 0 && !softIncomplete) {
          if (!nothingKnown) return finish('quiet', { reason: 'quiet' })
          if (current.active === false) return finish('quiet', { reason: 'quiet' })
        }

        const mayReissue = effective.autoReissue !== false && reissues < MAX_REISSUE && judged.residual.length > 0
        if (mayReissue) {
          reissues += 1
          const retryRequestId = createRequestId()
          const retried = await issueStop(deps, retryRequestId, anchorId, deadline, effectiveScope)
          if (retried.ok === true) {
            result = retried.value
            anchorId = retryRequestId
            if (result === null || result === undefined || typeof result !== 'object') {
              softIncomplete = true
            } else {
              const retryInfo = absorb(result, false)
              const retryTerminal = await settleFlags(retryInfo)
              if (retryTerminal !== null) return retryTerminal
            }
          }
          if (Date.now() >= deadline) break
        }
      }

      if (lastStatus === null) {
        const fresh = await fetchStatusSafe(stopAll, sessionId, signal, logger)
        if (fresh !== null) lastStatus = fresh
      }
      if (lastStatus === null) {
        return finish('unconfirmed', { reason: 'timeout', notes: ['timeout', 'unverified'] })
      }
      const judged = judgeTracked(tracked, lastStatus)
      if (judged.residual.length > 0) {
        return finish('partial', { reason: 'timeout', rows: judged.residual, notes: ['timeout'] })
      }
      if (judged.unknown.length > 0) {
        return finish('unconfirmed', { reason: 'timeout', rows: judged.unknown, notes: ['timeout'] })
      }
      if (tracked.length === 0 && !planKnown && lastStatus.active !== false) {
        return finish('unconfirmed', { reason: 'timeout', notes: ['timeout', 'unverified'] })
      }
      if (softIncomplete) return finish('unconfirmed', { reason: 'result', notes: ['unverified'] })
      return finish('quiet', { reason: 'quiet' })
    }

    /* --------------------------------------------------------------- *
     * Presentation helpers (pure).
     * --------------------------------------------------------------- */

    function effectiveSeparator(t) {
      const raw = t('list.separator')
      return raw === 'list.separator' ? '、' : raw
    }

    /**
     * Visibility and clickability for the current phase.
     * Stopping and result feedback take priority over `status.visible`.
     * In `always` mode the Host reports `visible: true` without activity; the
     * button is then shown greyed out and disabled. Explicit legacy
     * `requireTeamMode` is already folded into `status.visible` by the Host.
     */
    function buttonVisibility(status, phase) {
      if (phase === 'stopping' || phase === 'success' || phase === 'partial' || phase === 'unconfirmed') {
        return { hidden: false, inactive: false }
      }
      if (status === null || status === undefined || typeof status !== 'object') return { hidden: true, inactive: false }
      const visible = typeof status.visible === 'boolean' ? status.visible : status.active === true
      if (visible !== true) return { hidden: true, inactive: false }
      const mode = normalizeDisplayMode(status.config?.displayMode)
      const inactive = mode === 'always' && status.active !== true
      return { hidden: false, inactive }
    }

    /** Labels of an outcome's rows; the root turn is shown as "main conversation". */
    function outcomeLabelsOf(outcome, t) {
      const rows = Array.isArray(outcome?.rows) ? outcome.rows : []
      if (rows.length > 0) {
        const labels = rows.map((row) => {
          if (row === null || typeof row !== 'object') return ''
          const label = labelOf(row)
          if (row.kind === 'turn') return t(outcome?.scope === 'branch' ? 'menu.preview.current' : 'menu.preview.root')
          return label
        })
        return dedupeStrings(labels)
      }
      return dedupeStrings(Array.isArray(outcome?.items) ? outcome.items : [])
    }

    function outcomeNotesOf(outcome, t) {
      const codes = Array.isArray(outcome?.notes) ? outcome.notes : []
      const labels = []
      for (const code of codes) {
        if (typeof code !== 'string' || code === '') continue
        const value = t(`degraded.${code}`)
        labels.push(typeof value === 'string' && value !== '' ? value : code)
      }
      return dedupeStrings(labels)
    }

    function buildArmedTooltip(status, t, queue) {
      const subagents = status?.descendants?.length ?? 0
      const jobs = status?.jobs?.length ?? 0
      const lines = []
      if (status?.scopes === true) {
        lines.push(t('button.tooltip.click', { subagents, jobs }))
        lines.push(t('button.tooltip.menu'))
      } else {
        lines.push(t('button.tooltip', { subagents, jobs }))
      }
      if (status?.isRootPage !== true) lines.push(t('button.tooltip.subagentPage'))
      if (typeof queue === 'number' && queue > 0) lines.push(t('button.tooltip.queue', { count: queue }))
      lines.push(t('button.tooltip.irreversible'))
      return lines
    }

    /**
     * Everything the button renders from: visibility, disabled state, badge,
     * aria label, tooltip text, and the `data-stop-all` phase token
     * (`armed` | `stopping` | `success` | `partial` | `unconfirmed`).
     */
    function buttonPresentation(state, t, queue) {
      const phase = typeof state?.phase === 'string' ? state.phase : 'idle'
      const status = state?.status ?? null
      const outcome = state?.outcome ?? null
      const scope = normalizeScope(outcome?.scope)
      const visibility = buttonVisibility(status, phase)
      const sep = effectiveSeparator(t)
      let dataState = 'armed'
      let tone = null
      let badge = null
      let ariaLabel = t('button.aria')
      let tooltip = ''

      if (phase === 'stopping') {
        dataState = 'stopping'
        ariaLabel = t('button.stopping')
        tooltip = t('button.stopping')
      } else if (phase === 'success') {
        dataState = 'success'
        tone = 'success'
        badge = '✓'
        ariaLabel = t(`button.success.${scope}`)
        tooltip = ariaLabel
      } else if (phase === 'partial') {
        dataState = 'partial'
        tone = 'partial'
        badge = '!'
        const items = formatItems(outcomeLabelsOf(outcome, t), sep)
        const base = items === '' ? t('button.partial') : t('button.partialTooltip', { items })
        const notes = outcomeNotesOf(outcome, t)
        const lines = [base]
        if (notes.length > 0) lines.push(t('button.unconfirmedNotes', { notes: notes.join(sep) }))
        lines.push(t('button.retry'))
        ariaLabel = base
        tooltip = lines.join('\n')
      } else if (phase === 'unconfirmed') {
        dataState = 'unconfirmed'
        tone = 'unconfirmed'
        badge = '?'
        const items = formatItems(outcomeLabelsOf(outcome, t), sep)
        const base = items === '' ? t('button.unconfirmed') : t('button.unconfirmedTooltip', { items })
        const notes = outcomeNotesOf(outcome, t)
        const lines = [base]
        if (notes.length > 0) lines.push(t('button.unconfirmedNotes', { notes: notes.join(sep) }))
        lines.push(t('button.retry'))
        ariaLabel = base
        tooltip = lines.join('\n')
      } else if (visibility.inactive) {
        ariaLabel = t('button.inactive')
        tooltip = t('button.inactive')
      } else if (visibility.hidden === false) {
        ariaLabel = t('button.aria')
        tooltip = buildArmedTooltip(status, t, queue).join('\n')
        const targets = (status?.descendants?.length ?? 0) + (status?.jobs?.length ?? 0)
        badge = targets > 0 ? String(targets) : null
      }

      const disabled = phase === 'stopping' || (phase === 'idle' && visibility.inactive)
      return {
        hidden: visibility.hidden,
        inactive: visibility.inactive,
        disabled,
        dataState,
        tone,
        badge,
        ariaLabel,
        tooltip,
        phase,
        scope,
      }
    }

    /** Clamp a fixed-position menu inside the viewport (no-op without a window). */
    function clampMenuPosition(x, y) {
      let left = typeof x === 'number' && Number.isFinite(x) ? x : 0
      let top = typeof y === 'number' && Number.isFinite(y) ? y : 0
      try {
        if (typeof window !== 'undefined' && window !== null) {
          const vw = typeof window.innerWidth === 'number' ? window.innerWidth : 0
          const vh = typeof window.innerHeight === 'number' ? window.innerHeight : 0
          if (vw > 0) left = Math.max(MENU_MARGIN, Math.min(left, vw - MENU_WIDTH - MENU_MARGIN))
          if (vh > 0) top = Math.max(MENU_MARGIN, Math.min(top, vh - MENU_HEIGHT - MENU_MARGIN))
        }
      } catch (error) {
        // Keep the unclamped position.
      }
      return { x: left, y: top }
    }

    /* --------------------------------------------------------------- *
     * Shared store: one state machine per session, driven by the button,
     * the scope menu, and the keyboard shortcut alike.
     * --------------------------------------------------------------- */

    function createStopAllStore(deps) {
      const { stopAll, logger } = deps
      const IDLE = Object.freeze({ sessionId: null, status: null, phase: 'idle', outcome: null, last: null })
      const states = new Map()
      const flows = new Map()
      const seqs = new Map()
      const timers = new Map()
      const listeners = new Set()
      let disposed = false

      function getSnapshot(sessionId) {
        return states.get(sessionId) ?? IDLE
      }

      function update(sessionId, patch) {
        const prev = getSnapshot(sessionId)
        const next = Object.assign({}, prev, patch, { sessionId })
        states.set(sessionId, next)
        for (const listener of [...listeners]) {
          try {
            listener(sessionId)
          } catch (error) {
            logger?.warn?.('stop-all: subscriber failed', error)
          }
        }
        return next
      }

      function subscribe(sessionId, fn) {
        const wrapped = (changed) => {
          if (changed === sessionId) fn()
        }
        listeners.add(wrapped)
        return () => { listeners.delete(wrapped) }
      }

      function clearTimer(sessionId) {
        const timer = timers.get(sessionId)
        if (timer !== undefined) {
          clearTimeout(timer)
          timers.delete(sessionId)
        }
      }

      function bumpSeq(sessionId) {
        const next = (seqs.get(sessionId) ?? 0) + 1
        seqs.set(sessionId, next)
        return next
      }

      /** Refresh the status snapshot; reconcile a lingering result against the plan. */
      async function refresh(sessionId) {
        if (disposed || typeof sessionId !== 'string' || sessionId === '') return null
        const seq = bumpSeq(sessionId)
        const controller = new AbortController()
        let value = null
        try {
          const response = await callWithTimeout(
            () => stopAll.status({ sessionId }, controller.signal),
            STATUS_CALL_TIMEOUT_MS,
            controller.signal,
          )
          if (response !== null && typeof response === 'object' && response.ok === true) {
            value = response.value === undefined ? null : response.value
          } else if (response !== null && typeof response === 'object') {
            logger?.warn?.('stop-all: status request failed', response.error)
          }
        } catch (error) {
          if (controller.signal.aborted !== true) logger?.warn?.('stop-all: status request failed', error)
          value = null
        }
        if (disposed || seqs.get(sessionId) !== seq) return null
        const prev = getSnapshot(sessionId)
        if (flows.has(sessionId) || prev.phase === 'stopping') {
          if (value !== null && prev.status === null) update(sessionId, { status: value })
          return value
        }
        if (value === null) {
          // "No status" hides an idle button, but never yanks it out of a
          // result: a failed refresh must not erase a partial/unconfirmed state.
          if (prev.phase === 'idle') update(sessionId, { status: null })
          return null
        }
        if ((prev.phase === 'partial' || prev.phase === 'unconfirmed') && prev.last !== null
          && Array.isArray(prev.last.plan) && prev.last.plan.length > 0) {
          const judged = judgeTracked(prev.last.plan, value)
          if (judged.residual.length > 0) {
            update(sessionId, {
              status: value,
              phase: 'partial',
              outcome: { kind: 'partial', scope: prev.last.scope, rows: judged.residual, items: labelsOfRows(judged.residual), notes: prev.outcome?.notes ?? [] },
            })
            return value
          }
          if (judged.unknown.length > 0) {
            update(sessionId, {
              status: value,
              phase: 'unconfirmed',
              outcome: { kind: 'unconfirmed', scope: prev.last.scope, rows: judged.unknown, items: labelsOfRows(judged.unknown), notes: prev.outcome?.notes ?? [] },
            })
            return value
          }
          if (prev.phase === 'partial') {
            // Every planned target is gone or on a new turn: the stop took effect.
            update(sessionId, { status: value, phase: 'idle', outcome: null, last: null })
            return value
          }
          // Unconfirmed clears only once the whole tree is observably quiet;
          // a degraded/degraded-like note must not be silently forgotten while
          // other work is still running.
          if (value.active === false) {
            update(sessionId, { status: value, phase: 'idle', outcome: null, last: null })
            return value
          }
        }
        update(sessionId, { status: value })
        return value
      }

      /**
       * Run one stop flow for a session. The lock is the per-session entry in
       * `flows`; it is taken synchronously, so a shortcut press and a button
       * click in the same tick cannot both start a flow.
       */
      async function begin(sessionId, options) {
        if (disposed || typeof sessionId !== 'string' || sessionId === '') return false
        if (flows.has(sessionId)) return false
        const initial = getSnapshot(sessionId)
        const opts = options === undefined ? {} : options
        let statusNow = initial.status
        const currentSupports = statusNow?.scopes === true
        const requestedScope = normalizeScope(opts.scope)
        // Never downgrade a non-tree scope to `tree`: an older Host (or a Host
        // whose `scopes` capability is not currently confirmed) would stop MORE
        // than the user asked for. Such a request is refused outright.
        if (requestedScope !== 'tree' && currentSupports !== true) return false
        const supportsScopes = opts.retry === true ? opts.supportsScopes === true : currentSupports
        if (requestedScope !== 'tree' && supportsScopes !== true) return false
        const scope = requestedScope
        const controller = new AbortController()
        const entry = { controller, scope, startedAt: Date.now() }
        flows.set(sessionId, entry)
        clearTimer(sessionId)
        bumpSeq(sessionId)
        update(sessionId, { phase: 'stopping', outcome: null })
        let planRows = Array.isArray(opts.plan) ? opts.plan : trackedPlanFromStatus(statusNow, scope, sessionId)
        let outcome = null
        try {
          // A shortcut can fire before any button ever fetched a status.
          if (statusNow === null || statusNow === undefined) {
            const fetched = await fetchStatusSafe(stopAll, sessionId, controller.signal, logger)
            if (fetched !== null) {
              statusNow = fetched
              if (!disposed && flows.get(sessionId) === entry) update(sessionId, { status: fetched })
            }
          }
          if (opts.retry !== true || !Array.isArray(opts.plan)) {
            planRows = trackedPlanFromStatus(statusNow, scope, sessionId)
          }
          outcome = await performStopTree({
            stopAll,
            sessionId,
            plan: planRows,
            config: resolveConfig({ config: statusNow?.config }),
            scope,
            supportsScopes,
            retryOf: typeof opts.retryOf === 'string' ? opts.retryOf : undefined,
            signal: controller.signal,
            logger,
          })
        } catch (error) {
          if (controller.signal.aborted !== true) {
            logger?.warn?.('stop-all: stop flow failed', error)
            outcome = { kind: 'unconfirmed', status: null, result: null, items: [], rows: [], notes: ['error'], reason: 'error', plan: planRows, scope, requestId: opts.retryOf ?? null }
          }
        }
        if (controller.signal.aborted === true || disposed) {
          if (flows.get(sessionId) === entry) flows.delete(sessionId)
          return false
        }
        // Hold `stopping` for at least MIN_STOPPING_MS so the click is felt.
        const remaining = MIN_STOPPING_MS - (Date.now() - entry.startedAt)
        if (remaining > 0) {
          try {
            await delay(remaining, controller.signal)
          } catch (error) {
            if (flows.get(sessionId) === entry) flows.delete(sessionId)
            return false
          }
        }
        if (controller.signal.aborted === true || disposed) {
          if (flows.get(sessionId) === entry) flows.delete(sessionId)
          return false
        }
        if (flows.get(sessionId) === entry) flows.delete(sessionId)
        bumpSeq(sessionId)

        if (outcome === null) {
          outcome = { kind: 'unconfirmed', status: null, result: null, items: [], rows: [], notes: ['error'], reason: 'error', plan: planRows, scope, requestId: opts.retryOf ?? null }
        }
        const latest = getSnapshot(sessionId)
        const nextStatus = outcome.status !== null && outcome.status !== undefined && typeof outcome.status === 'object'
          ? outcome.status
          : latest.status
        const last = {
          scope: outcome.scope === undefined ? scope : normalizeScope(outcome.scope),
          requestId: typeof outcome.requestId === 'string' && outcome.requestId !== '' ? outcome.requestId : (typeof opts.retryOf === 'string' ? opts.retryOf : null),
          plan: Array.isArray(outcome.plan) ? outcome.plan : planRows,
          supportsScopes,
        }
        if (outcome.kind === 'quiet') {
          update(sessionId, {
            status: nextStatus,
            phase: 'success',
            outcome: { kind: 'quiet', scope: last.scope, rows: [], items: [], notes: [] },
            last,
          })
          const timer = setTimeout(() => {
            timers.delete(sessionId)
            if (disposed) return
            if (getSnapshot(sessionId).phase === 'success' && !flows.has(sessionId)) {
              update(sessionId, { phase: 'idle', outcome: null })
            }
          }, SUCCESS_FEEDBACK_MS)
          timers.set(sessionId, timer)
        } else if (outcome.kind === 'partial') {
          update(sessionId, {
            status: nextStatus,
            phase: 'partial',
            outcome: { kind: 'partial', scope: last.scope, rows: outcome.rows ?? [], items: outcome.items ?? [], notes: outcome.notes ?? [] },
            last,
          })
        } else {
          update(sessionId, {
            status: nextStatus,
            phase: 'unconfirmed',
            outcome: { kind: 'unconfirmed', scope: last.scope, rows: outcome.rows ?? [], items: outcome.items ?? [], notes: outcome.notes ?? [] },
            last,
          })
        }
        return true
      }

      /** Default entry (button left click / shortcut): whole tree. */
      function start(sessionId, scope) {
        const current = getSnapshot(sessionId)
        const supportsScopes = current.status?.scopes === true
        const requested = normalizeScope(scope)
        // A scope the Host has not advertised is refused, never widened to tree.
        if (requested !== 'tree' && supportsScopes !== true) return Promise.resolve(false)
        return begin(sessionId, {
          scope: requested,
          supportsScopes,
          plan: trackedPlanFromStatus(current.status, requested, sessionId),
          retry: false,
        })
      }

      /**
       * Retry the last failed scope: same scope, `retryOf` the last request.
       * Refused when there is no request to retry, or when a non-tree scope is
       * no longer advertised by the Host (that would widen the stop).
       */
      function retry(sessionId) {
        const current = getSnapshot(sessionId)
        const last = current.last
        if (last === null || last === undefined) return Promise.resolve(false)
        if (typeof last.requestId !== 'string' || last.requestId === '') return Promise.resolve(false)
        const scope = normalizeScope(last.scope)
        const currentSupports = current.status?.scopes === true
        if (scope !== 'tree' && (currentSupports !== true || last.supportsScopes !== true)) return Promise.resolve(false)
        return begin(sessionId, {
          scope,
          supportsScopes: last.supportsScopes === true,
          retryOf: last.requestId,
          plan: Array.isArray(last.plan) ? last.plan : undefined,
          retry: true,
        })
      }

      function dispose() {
        disposed = true
        for (const timer of timers.values()) clearTimeout(timer)
        timers.clear()
        for (const entry of flows.values()) {
          try { entry.controller.abort() } catch (error) { /* already aborted */ }
        }
        flows.clear()
        listeners.clear()
      }

      return { getSnapshot, subscribe, refresh, start, retry, dispose }
    }

    /** Subscribe a component to one session's slice of the store. */
    function useStoreState(store, sessionId) {
      const [value, setValue] = useState(() => store.getSnapshot(sessionId))
      useEffect(() => {
        setValue(store.getSnapshot(sessionId))
        return store.subscribe(sessionId, () => setValue(store.getSnapshot(sessionId)))
      }, [store, sessionId])
      return value
    }

    /* --------------------------------------------------------------- *
     * Presentation (styles + React components).
     * --------------------------------------------------------------- */

    /** Three stacked rounded squares — deliberately unlike the native stop square. */
    function stopAllIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', pointerEvents: 'none' },
      },
        h('rect', { x: 1, y: 1, width: 7, height: 7, rx: 2, fill: 'currentColor', opacity: 0.32 }),
        h('rect', { x: 4.5, y: 4.5, width: 7, height: 7, rx: 2, fill: 'currentColor', opacity: 0.6 }),
        h('rect', { x: 8, y: 8, width: 7, height: 7, rx: 2, fill: 'currentColor' }),
      )
    }

    const styles = {
      button: {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 24,
        height: 24,
        padding: 0,
        margin: 0,
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
        lineHeight: 0,
        flex: 'none',
        transition: 'background-color 120ms ease, opacity 120ms ease',
      },
      buttonHover: {
        background: 'var(--dsw-alias-interactive-bg-hover)',
      },
      buttonStopping: {
        color: 'var(--dsw-alias-label-tertiary)',
        cursor: 'default',
        opacity: 0.65,
      },
      buttonInactive: {
        opacity: 0.4,
        cursor: 'default',
      },
      buttonPartial: {
        color: 'var(--dsw-alias-state-error-primary)',
      },
      buttonUnconfirmed: {
        color: 'var(--dsw-alias-state-warning-primary, #d97706)',
      },
      buttonSuccess: {
        color: 'var(--dsw-alias-state-success-primary, #16a34a)',
      },
      badge: {
        position: 'absolute',
        top: -3,
        right: -3,
        minWidth: 13,
        height: 13,
        padding: '0 3px',
        boxSizing: 'border-box',
        borderRadius: 'var(--dsw-radius-md)',
        background: 'var(--dsw-alias-state-error-primary)',
        color: '#fff',
        fontSize: 9,
        lineHeight: '13px',
        fontWeight: 600,
        textAlign: 'center',
        pointerEvents: 'none',
      },
      badgeUnconfirmed: {
        background: 'var(--dsw-alias-state-warning-primary, #d97706)',
      },
      badgeSuccess: {
        background: 'var(--dsw-alias-state-success-primary, #16a34a)',
      },
      spinnerWrap: {
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: 'none',
      },
      spinner: {
        display: 'block',
        width: 20,
        height: 20,
        boxSizing: 'border-box',
        borderRadius: '50%',
        border: '1.5px solid currentColor',
        borderTopColor: 'transparent',
        opacity: 0.9,
        animation: 'stop-all-spin 0.8s linear infinite',
      },
      srOnly: {
        position: 'absolute',
        width: 1,
        height: 1,
        padding: 0,
        margin: -1,
        overflow: 'hidden',
        clip: 'rect(0 0 0 0)',
        whiteSpace: 'nowrap',
        border: 0,
      },
      menu: {
        position: 'fixed',
        zIndex: 10000,
        width: MENU_WIDTH,
        boxSizing: 'border-box',
        padding: 6,
        border: '1px solid var(--dsw-alias-border-default, var(--dsw-alias-border-subtle, rgba(127, 127, 127, 0.35)))',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        background: 'var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-layer-2, Canvas))',
        color: 'var(--dsw-alias-label-primary, CanvasText)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
        fontSize: 12,
        lineHeight: 1.45,
      },
      menuTitle: {
        padding: '4px 8px 6px',
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--dsw-alias-label-secondary)',
      },
      menuItem: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        gap: 2,
        width: '100%',
        boxSizing: 'border-box',
        padding: '6px 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      },
      menuItemActive: {
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14))',
      },
      menuItemDisabled: {
        opacity: 0.45,
        cursor: 'default',
      },
      menuItemHead: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 12,
      },
      menuItemLabel: {
        fontWeight: 600,
      },
      menuItemCount: {
        flex: 'none',
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary)',
      },
      menuItemDesc: {
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary)',
      },
      menuDivider: {
        height: 1,
        margin: '6px 4px',
        background: 'var(--dsw-alias-border-subtle, rgba(127, 127, 127, 0.25))',
      },
      menuPreview: {
        padding: '2px 8px 4px',
        fontSize: 11,
        color: 'var(--dsw-alias-label-secondary)',
      },
      menuPreviewTitle: {
        fontWeight: 600,
        marginBottom: 2,
      },
      menuPreviewLine: {
        whiteSpace: 'pre-line',
        wordBreak: 'break-word',
      },
      menuHint: {
        padding: '4px 8px 2px',
        fontSize: 10,
        color: 'var(--dsw-alias-label-tertiary)',
      },
    }

    /** Inject the spin keyframes exactly once per document. */
    function ensureSpinStyle(logger) {
      try {
        if (typeof document === 'undefined' || document === null) return
        const head = document.head
        if (head === undefined || head === null) return
        if (document.querySelector('style[data-stop-all-style]') !== null) return
        const style = document.createElement('style')
        style.setAttribute('data-stop-all-style', '')
        style.textContent = '@keyframes stop-all-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }'
        head.appendChild(style)
      } catch (error) {
        logger?.warn?.('stop-all: spin keyframes injection failed', error)
      }
    }

    /** Defensive translate for the (unexpected) case a locale seat is absent. */
    function fallbackTranslate(key) {
      return typeof key === 'string' ? key : ''
    }

    let menuInstanceSeq = 0

    /**
     * Build the memoized button component for one plugin instance.
     * @param deps.store - shared store from {@link createStopAllStore}.
     * @param deps.sessions - optional session-list service (`ctx.get('sessions')`).
     * @param deps.logger - client logger.
     */
    function createStopAllButton(deps) {
      const { store, logger } = deps

      function StopAllButtonImpl(props) {
        const {
          sessionId,
          useSession,
          useInput,
          useProjection,
          t,
          sessions: injectedSessions,
        } = props
        const sessions = injectedSessions === undefined ? deps.sessions : injectedSessions
        const translate = typeof t === 'function' ? t : fallbackTranslate

        /* ---- standard session props (hooks are always called) ---- */
        const running = useSession((state) => state?.running === true)
        const subagent = useSession((state) => {
          const value = state?.subagent
          return value === undefined ? null : value
        })
        const queue = useInput((state) => (Array.isArray(state?.queue) ? state.queue.length : 0))
        const teamProjection = useProjection('agentTeam')
        const isRootHint = subagent === null

        const teamProjectionKey = useMemo(() => {
          if (teamProjection === undefined || teamProjection === null) return ''
          try {
            return JSON.stringify(teamProjection)
          } catch (error) {
            return ''
          }
        }, [teamProjection])

        /* ---- shared state ---- */
        const state = useStoreState(store, sessionId)
        const status = state.status
        const phase = state.phase
        const [hovered, setHovered] = useState(false)
        const [menu, setMenu] = useState(null)

        const mountedRef = useRef(true)
        const sessionIdRef = useRef(sessionId)
        sessionIdRef.current = sessionId
        const buttonRef = useRef(null)
        const menuRef = useRef(null)
        const itemRefs = useRef(new Map())
        const lastClickRef = useRef(0)
        const runningFirstRef = useRef(true)
        const teamFirstRef = useRef(true)
        const menuSeqRef = useRef(0)
        if (menuSeqRef.current === 0) {
          menuInstanceSeq += 1
          menuSeqRef.current = menuInstanceSeq
        }
        const menuId = `stop-all-menu-${menuSeqRef.current}`

        const model = useMemo(() => buildMenuModel(status, sessionId), [status, sessionId])
        const view = buttonPresentation(state, translate, queue)

        /* ---- actions ---- */
        const closeMenu = useCallback((focusButton) => {
          setMenu(null)
          if (focusButton === true && buttonRef.current !== null && typeof buttonRef.current.focus === 'function') {
            try { buttonRef.current.focus() } catch (error) { /* ignore */ }
          }
        }, [])

        const openMenuAt = useCallback((x, y) => {
          const sid = sessionIdRef.current
          const current = store.getSnapshot(sid)
          if (current.phase === 'stopping') return
          const menuModel = buildMenuModel(current.status, sid)
          if (!menuModel.supported) return
          const firstEnabled = menuModel.scopes.find(entry => entry.enabled)
          if (firstEnabled === undefined) return
          const pos = clampMenuPosition(x, y)
          setMenu({ x: pos.x, y: pos.y, activeScope: firstEnabled.scope })
        }, [store])

        const requestMenuFromKeyboard = useCallback(() => {
          const button = buttonRef.current
          let x = 0
          let y = 0
          if (button !== null && typeof button.getBoundingClientRect === 'function') {
            const rect = button.getBoundingClientRect()
            x = rect.left
            y = rect.bottom + 4
          }
          openMenuAt(x, y)
        }, [openMenuAt])

        const chooseScope = useCallback((scope) => {
          const sid = sessionIdRef.current
          const current = store.getSnapshot(sid)
          if (current.phase === 'stopping') return
          setMenu(null)
          if (buttonRef.current !== null && typeof buttonRef.current.focus === 'function') {
            try { buttonRef.current.focus() } catch (error) { /* ignore */ }
          }
          lastClickRef.current = Date.now()
          void store.start(sid, scope)
        }, [store])

        const handleClick = useCallback(() => {
          const sid = sessionIdRef.current
          if (typeof sid !== 'string' || sid === '') return
          const current = store.getSnapshot(sid)
          if (current.phase === 'stopping') return
          const now = Date.now()
          if (now - lastClickRef.current < CLICK_DEBOUNCE_MS) return
          lastClickRef.current = now
          if (current.phase === 'partial' || current.phase === 'unconfirmed') {
            void store.retry(sid)
            return
          }
          if (current.status === null || current.status?.active !== true) return
          void store.start(sid, 'tree')
        }, [store])

        const handleContextMenu = useCallback((event) => {
          if (event !== null && event !== undefined) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
          }
          let x = event?.clientX
          let y = event?.clientY
          if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) {
            const button = buttonRef.current
            if (button !== null && typeof button.getBoundingClientRect === 'function') {
              const rect = button.getBoundingClientRect()
              x = rect.left
              y = rect.bottom + 4
            } else {
              x = 0
              y = 0
            }
          }
          openMenuAt(x, y)
        }, [openMenuAt])

        const handleButtonKeyDown = useCallback((event) => {
          const key = event?.key
          if (key === 'ContextMenu' || (key === 'F10' && event?.shiftKey === true)) {
            if (event !== null && event !== undefined) {
              if (typeof event.preventDefault === 'function') event.preventDefault()
              if (typeof event.stopPropagation === 'function') event.stopPropagation()
            }
            requestMenuFromKeyboard()
          }
        }, [requestMenuFromKeyboard])

        const handleMenuKeyDown = useCallback((event) => {
          const key = event?.key
          if (menu === null) return
          if (key === 'Escape' || key === 'Esc') {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            closeMenu(true)
            return
          }
          if (key === 'Tab') {
            closeMenu(false)
            return
          }
          if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            const enabled = model.scopes.filter(entry => entry.enabled)
            if (enabled.length === 0) return
            const index = enabled.findIndex(entry => entry.scope === menu.activeScope)
            let nextIndex = index
            if (key === 'ArrowDown') nextIndex = index < 0 ? 0 : (index + 1) % enabled.length
            else if (key === 'ArrowUp') nextIndex = index < 0 ? enabled.length - 1 : (index - 1 + enabled.length) % enabled.length
            else if (key === 'Home') nextIndex = 0
            else nextIndex = enabled.length - 1
            const nextScope = enabled[nextIndex].scope
            setMenu(prev => (prev === null ? prev : Object.assign({}, prev, { activeScope: nextScope })))
          }
        }, [menu, model, closeMenu])

        const handleEnter = useCallback(() => setHovered(true), [])
        const handleLeave = useCallback(() => setHovered(false), [])

        /* ---- effects ---- */
        useEffect(() => {
          mountedRef.current = true
          ensureSpinStyle(logger)
          return () => { mountedRef.current = false }
        }, [])

        useEffect(() => {
          sessionIdRef.current = sessionId
          setMenu(null)
          setHovered(false)
          void store.refresh(sessionId)
        }, [sessionId, store])

        useEffect(() => {
          if (runningFirstRef.current === true) {
            runningFirstRef.current = false
            return
          }
          void store.refresh(sessionIdRef.current)
        }, [running, store])

        useEffect(() => {
          if (typeof window === 'undefined' || window === null
            || typeof window.addEventListener !== 'function') return undefined
          const onFocus = () => {
            void store.refresh(sessionIdRef.current)
          }
          window.addEventListener('focus', onFocus)
          return () => window.removeEventListener('focus', onFocus)
        }, [store])

        useEffect(() => {
          if (isRootHint !== true) return undefined
          if (teamFirstRef.current === true) {
            teamFirstRef.current = false
            return undefined
          }
          // Team-mode flips only trigger a re-fetch; the Host stays authoritative.
          void store.refresh(sessionIdRef.current)
          return undefined
        }, [teamProjectionKey, isRootHint, store])

        useEffect(() => {
          const list = sessions?.list
          if (list === undefined || list === null || typeof list.subscribe !== 'function') return undefined
          let timer = null
          const onListChange = () => {
            if (timer !== null) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = null
              void store.refresh(sessionIdRef.current)
            }, 300)
          }
          let unsubscribe = null
          try {
            unsubscribe = list.subscribe(onListChange)
          } catch (error) {
            logger?.warn?.('stop-all: session list subscription failed', error)
            return undefined
          }
          return () => {
            if (timer !== null) clearTimeout(timer)
            if (typeof unsubscribe === 'function') {
              try {
                unsubscribe()
              } catch (error) {
                // Ignore: the list store is already gone.
              }
            }
          }
        }, [sessions, store])

        // Close the menu if it became unusable, and keep its highlight on an
        // enabled scope when a background refresh changes the target counts.
        useEffect(() => {
          if (menu === null) return
          if (view.hidden === true || model.supported !== true || phase === 'stopping') {
            setMenu(null)
            return
          }
          const active = model.scopes.find(entry => entry.scope === menu.activeScope)
          if (active === undefined || active.enabled !== true) {
            const firstEnabled = model.scopes.find(entry => entry.enabled)
            if (firstEnabled === undefined) setMenu(null)
            else setMenu(Object.assign({}, menu, { activeScope: firstEnabled.scope }))
          }
        }, [menu, model, view.hidden, phase])

        const activeMenuScope = menu === null ? null : menu.activeScope
        useEffect(() => {
          if (activeMenuScope === null) return
          const element = itemRefs.current.get(activeMenuScope)
          if (element !== null && element !== undefined && typeof element.focus === 'function') {
            try { element.focus() } catch (error) { /* ignore */ }
          }
        }, [activeMenuScope, menu !== null])

        useEffect(() => {
          if (menu === null || typeof document === 'undefined') return undefined
          const onDown = (event) => {
            const target = event?.target
            if (menuRef.current !== null && target !== undefined && target !== null && menuRef.current.contains(target)) return
            if (buttonRef.current !== null && target !== undefined && target !== null && buttonRef.current.contains(target)) return
            setMenu(null)
          }
          const onDismiss = () => setMenu(null)
          document.addEventListener('mousedown', onDown, true)
          if (typeof window !== 'undefined' && window !== null && typeof window.addEventListener === 'function') {
            window.addEventListener('resize', onDismiss)
            window.addEventListener('blur', onDismiss)
          }
          return () => {
            document.removeEventListener('mousedown', onDown, true)
            if (typeof window !== 'undefined' && window !== null && typeof window.removeEventListener === 'function') {
              window.removeEventListener('resize', onDismiss)
              window.removeEventListener('blur', onDismiss)
            }
          }
        }, [menu !== null])

        /* ---- render ---- */
        if (view.hidden === true) return null

        const stopping = phase === 'stopping'
        const count = (status?.descendants?.length ?? 0) + (status?.jobs?.length ?? 0)
        const badge = view.badge !== null ? view.badge : (view.phase === 'idle' && !view.inactive && count > 0 ? String(count) : null)
        const badgeStyle = view.tone === 'success'
          ? Object.assign({}, styles.badge, styles.badgeSuccess)
          : view.tone === 'unconfirmed'
            ? Object.assign({}, styles.badge, styles.badgeUnconfirmed)
            : styles.badge
        const buttonStyle = Object.assign({}, styles.button,
          view.tone === 'partial' ? styles.buttonPartial : null,
          view.tone === 'unconfirmed' ? styles.buttonUnconfirmed : null,
          view.tone === 'success' ? styles.buttonSuccess : null,
          stopping ? styles.buttonStopping : null,
          view.inactive ? styles.buttonInactive : null,
          hovered && !stopping && !view.disabled ? styles.buttonHover : null)

        const buttonProps = {
          type: 'button',
          ref: buttonRef,
          'data-stop-all': view.dataState,
          'data-stop-all-phase': view.phase,
          'data-stop-all-active': status?.active === true ? 'true' : 'false',
          'data-stop-all-inactive': view.inactive ? 'true' : undefined,
          'data-stop-all-scope': view.phase === 'idle' ? undefined : view.scope,
          'aria-label': view.ariaLabel,
          'aria-busy': stopping || undefined,
          'aria-haspopup': model.supported ? 'menu' : undefined,
          'aria-expanded': model.supported ? menu !== null : undefined,
          'aria-controls': menu !== null ? menuId : undefined,
          disabled: view.disabled,
          onClick: handleClick,
          onContextMenu: model.supported ? handleContextMenu : undefined,
          onKeyDown: model.supported ? handleButtonKeyDown : undefined,
          onMouseEnter: handleEnter,
          onMouseLeave: handleLeave,
          onFocus: handleEnter,
          onBlur: handleLeave,
          style: buttonStyle,
        }

        const Tooltip = primitives?.Tooltip
        if (Tooltip === undefined || Tooltip === null) {
          // No primitives seat: keep the button usable and expose the text natively.
          buttonProps.title = view.tooltip
        }

        const button = h('button', buttonProps,
          stopAllIcon(),
          stopping
            ? h('span', { style: styles.spinnerWrap, 'aria-hidden': true }, h('span', { style: styles.spinner }))
            : null,
          badge !== null
            ? h('span', { style: badgeStyle, 'aria-hidden': true }, badge)
            : null,
        )

        const wrappedButton = (Tooltip === undefined || Tooltip === null)
          ? button
          : h(Tooltip, {
            label: view.tooltip,
            side: 'top',
            delayMs: 300,
            maxWidth: 320,
            portal: true,
          }, button)

        let menuElement = null
        if (menu !== null && model.supported === true) {
          const activeEntry = model.scopes.find(entry => entry.scope === menu.activeScope)
            ?? model.scopes.find(entry => entry.enabled)
          const lines = activeEntry === undefined ? [] : previewLines(activeEntry, translate, effectiveSeparator(translate))
          const items = model.scopes.map((entry) => {
            const highlighted = menu.activeScope === entry.scope && entry.enabled === true
            const countText = entry.enabled === true
              ? translate('menu.count', { count: entry.count })
              : translate(entry.disabledReasonKey ?? 'menu.disabled.empty')
            return h('button', {
              key: entry.scope,
              type: 'button',
              role: 'menuitem',
              tabIndex: -1,
              ref: (element) => {
                if (element === null || element === undefined) itemRefs.current.delete(entry.scope)
                else itemRefs.current.set(entry.scope, element)
              },
              'data-stop-all-scope-option': entry.scope,
              disabled: entry.enabled !== true,
              'aria-disabled': entry.enabled === true ? undefined : true,
              onClick: () => chooseScope(entry.scope),
              onMouseEnter: () => {
                if (entry.enabled !== true) return
                setMenu(prev => (prev === null || prev.activeScope === entry.scope ? prev : Object.assign({}, prev, { activeScope: entry.scope })))
              },
              onFocus: () => {
                if (entry.enabled !== true) return
                setMenu(prev => (prev === null || prev.activeScope === entry.scope ? prev : Object.assign({}, prev, { activeScope: entry.scope })))
              },
              style: Object.assign({}, styles.menuItem,
                highlighted ? styles.menuItemActive : null,
                entry.enabled === true ? null : styles.menuItemDisabled),
            },
              h('span', { style: styles.menuItemHead },
                h('span', { style: styles.menuItemLabel }, translate(entry.labelKey)),
                h('span', { style: styles.menuItemCount }, countText),
              ),
              h('span', { style: styles.menuItemDesc }, translate(entry.descKey)),
            )
          })
          menuElement = h('div', {
            ref: menuRef,
            id: menuId,
            role: 'menu',
            'aria-label': translate('menu.aria'),
            'data-stop-all-menu': '',
            style: Object.assign({}, styles.menu, { left: menu.x, top: menu.y }),
            onKeyDown: handleMenuKeyDown,
          },
            h('div', { style: styles.menuTitle, role: 'presentation' }, translate('menu.title')),
            items,
            h('div', { style: styles.menuDivider, role: 'separator' }),
            h('div', {
              style: styles.menuPreview,
              'data-stop-all-preview': '',
              role: 'group',
              'aria-label': translate('menu.preview.title'),
              'aria-live': 'polite',
            },
              h('div', { style: styles.menuPreviewTitle }, translate('menu.preview.title')),
              lines.map((line, index) => h('div', { key: index, style: styles.menuPreviewLine }, line)),
            ),
            h('div', { style: styles.menuHint }, translate('menu.hint')),
          )
        }

        const liveText = phase === 'success'
          ? view.tooltip
          : phase === 'partial' || phase === 'unconfirmed'
            ? view.ariaLabel
            : ''

        return h(React.Fragment, null,
          wrappedButton,
          menuElement,
          h('span', {
            role: 'status',
            'aria-live': 'polite',
            'data-stop-all-status': '',
            style: styles.srOnly,
          }, liveText),
        )
      }

      const StopAllButton = React.memo(StopAllButtonImpl)
      StopAllButton.displayName = 'StopAllButton'
      return StopAllButton
    }

    /* --------------------------------------------------------------- *
     * Plugin entry.
     * --------------------------------------------------------------- */

    function optionalService(ctx, name) {
      try {
        if (typeof ctx.get !== 'function') return undefined
        return ctx.get(name)
      } catch (error) {
        return undefined
      }
    }

    return {
      name: '@xian-yu-zhao/dsh-stop-all',
      inject: ['slots', 'locale', 'remote'],
      async apply(ctx) {
        const disposers = []
        const logger = ctx.logger

        // Mount the Host Remote contribution first; without it there is no
        // `ctx.remote.stopAll` and every registration below stays dormant.
        try {
          disposers.push(await ctx.remote.$mount(stopAllContribution(z)))
        } catch (error) {
          logger?.warn?.('stop-all: remote contribution mount failed', error)
        }

        try {
          ctx.effect(() => ctx.locale.register(NS, dictionaries), 'stop-all: dictionaries')
        } catch (error) {
          logger?.warn?.('stop-all: locale dictionaries registration failed', error)
        }

        let translate = fallbackTranslate
        try {
          translate = ctx.locale.bind(NS)
        } catch (error) {
          logger?.warn?.('stop-all: locale binding failed', error)
        }

        // A dotted service (`remote.stopAll`) is readable only from a context that
        // injected it, so each caller binds the namespace inside its own inject
        // callback instead of reaching through the entry context.
        const sessions = optionalService(ctx, 'sessions')

        // Button: the sanctioned composer-tool-row group shared with the native stop.
        ctx.inject(['remote.stopAll'], (scope) => {
          const stopAll = {
            status: (request, signal) => scope.remote.stopAll.status(request, signal),
            stop: (request, signal) => scope.remote.stopAll.stop(request, signal),
          }
          const store = createStopAllStore({ stopAll, sessions, logger })
          try {
            scope.effect(() => () => store.dispose(), 'stop-all: store')
          } catch (error) {
            logger?.warn?.('stop-all: store lifecycle registration failed', error)
          }
          const Button = createStopAllButton({ store, sessions, logger })
          try {
            scope.effect(() => scope.slots.register(
              {
                name: 'conversation.input.right',
                id: 'stop-all',
                locale: NS,
                inject: () => ({ sessions }),
              },
              Button,
            ), 'stop-all: button slot')
          } catch (error) {
            logger?.warn?.('stop-all: button slot registration failed', error)
          }

          // Shortcut: optional, never allowed to break the button (plan §4.2).
          // It shares the SAME store as the button: one in-progress lock and one
          // result display per session. It always stops the whole tree.
          scope.inject(['shortcuts'], (shortcutScope) => {
            try {
              shortcutScope.effect(() => shortcutScope.shortcuts.register({
                id: 'stop-all',
                label: () => translate('shortcut.label'),
                aliases: [],
                defaults: {},
                regions: ['page', 'editable'],
                modals: [],
                resolve(context) {
                  const element = context?.target?.closest?.('[data-conversation-session]')
                  const id = element?.dataset?.conversationSession
                  if (typeof id !== 'string' || id === '') return { status: 'pass' }
                  return {
                    status: 'handled',
                    run: () => {
                      void store.start(id, 'tree')
                    },
                  }
                },
              }), 'stop-all: shortcut')
            } catch (error) {
              logger?.warn?.('stop-all: shortcut registration failed', error)
            }
          })
        })

        return async () => {
          for (const dispose of disposers.reverse()) {
            try {
              await dispose()
            } catch (error) {
              logger?.warn?.('stop-all: remote contribution dispose failed', error)
            }
          }
        }
      },
    }
  },
})
