#!/usr/bin/env node
/**
 * dsh-stop-all 0.2.0 — Host regression scenarios.
 *
 * Independent of the smoke and integration suites: each test builds a fresh
 * fake Host (agents / subagents / jobs / agentTeams / session-activity) and
 * calls the published `stopAll` service exactly the way the Gateway does.
 *
 * Covered here:
 *   - status contract: `scopes`, `descendants[].parentId`, `jobs[].owner`,
 *     `config.includeJobs`, `config.displayMode` and `visible` per mode;
 *   - stop scopes: tree (default), agents, jobs, branch, and unknown scopes;
 *   - `includeJobs: false` never kills — not in the first pass, not in the
 *     catalog pass and not in the coverage pass;
 *   - same requestId in flight: shared result, session/scope validation,
 *     exactly-once side effects, plus cached replay validation;
 *   - `retryOf` only re-issues the original plan (same turn, same owner),
 *     silently skips stale rows, rejects unusable or mismatched references
 *     and never becomes a fresh stop.
 */
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'

const IDS = Object.freeze({
  ROOT: 'session-root',
  A: 'session-a',
  B: 'session-b',
  G: 'session-grand',
  BCHILD: 'session-b-child',
  STRANGER: 'session-stranger',
})

const TREE_TURNS = [
  [IDS.ROOT, 7],
  [IDS.A, 3],
  [IDS.B, 2],
  [IDS.G, 1],
  [IDS.BCHILD, 5],
]

const sorted = (values) => [...values].sort()
const reqId = (tag) => `req-${tag}-0001`
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return
    await tick()
  }
  throw new Error(`timed out waiting for ${label}`)
}

/**
 * Build one fake Host. Every scenario gets its own instance, so statuses and
 * caches never leak between tests.
 */
function makeHost(options = {}) {
  const calls = []
  const listeners = new Map()
  const services = new Map()
  const autoSettle = options.autoSettle ?? true
  let teamMode = options.teamMode ?? false
  let beforeActivity = options.beforeActivity
  const agents = new Map()
  const parentOf = new Map()

  function addAgent(id, parent, origin = 'subagent') {
    const header = { id }
    if (parent !== undefined) {
      header.origin = origin
      header.parentSession = parent
      parentOf.set(id, parent)
    }
    const agent = {
      id,
      status: 'running',
      session: { id, header },
      cancel(cause, cancelOptions) {
        calls.push({ kind: 'cancel', id, cause, options: cancelOptions })
        if (autoSettle) this.status = 'idle'
      },
    }
    agents.set(id, agent)
    return agent
  }

  addAgent(IDS.ROOT)
  addAgent(IDS.A, IDS.ROOT)
  addAgent(IDS.B, IDS.ROOT)
  addAgent(IDS.G, IDS.A)
  addAgent(IDS.BCHILD, IDS.B)
  addAgent(IDS.STRANGER)

  const jobs = new Map()
  const unowned = { id: 'job-unowned', status: 'running', label: 'unowned job' }
  function addJob(id, owner, status = 'running', label = id) {
    const job = { id, owner, status, label }
    jobs.set(id, job)
    return job
  }
  addJob('job-root', IDS.ROOT, 'running', 'root job')
  addJob('job-a', IDS.A, 'stopping', 'a job')
  addJob('job-b', IDS.B, 'running', 'b job')
  addJob('job-g', IDS.G, 'running', 'g job')
  addJob('job-stranger', IDS.STRANGER, 'running', 'stranger job')

  // Durable catalog rows: two external executions, one settled historical
  // child and one diagnostic row. `parentId` mirrors the real provider.
  const catalog = options.catalog ?? [
    { kind: 'child', id: 'external-a', parentId: IDS.A, depth: 2, hasChildren: false, mode: 'external' },
    { kind: 'child', id: 'external-b', parentId: IDS.B, depth: 2, hasChildren: false, mode: 'external' },
    { kind: 'child', id: 'old-one-shot', parentId: IDS.ROOT, depth: 1, hasChildren: false, mode: 'one-shot' },
    { kind: 'diagnostic', id: 'broken', parentId: IDS.B, depth: 2, reason: 'corrupt' },
  ]

  // Ancestry across both live agents and catalog-only rows, so the fake
  // `listDescendants(rootId)` returns only rows actually below `rootId`.
  const isDescendantOf = (id, rootId) => {
    const seen = new Set()
    let cursor = id
    while (cursor !== undefined && cursor !== rootId && !seen.has(cursor)) {
      seen.add(cursor)
      if (parentOf.has(cursor)) {
        cursor = parentOf.get(cursor)
      } else {
        const entry = catalog.find((row) => row.id === cursor)
        cursor = entry?.parentId
      }
    }
    return cursor === rootId
  }

  services.set('agents', { get: (id) => agents.get(id), list: () => [...agents.values()] })
  services.set('subagents', {
    rootOf(caller) {
      let cursor = caller
      for (let hops = 0; hops < 64; hops += 1) {
        if (cursor.session.header.origin !== 'subagent') return cursor
        const parent = agents.get(parentOf.get(cursor.id))
        if (parent === undefined) throw new Error('runtime owner unavailable')
        cursor = parent
      }
      throw new Error('cyclic ancestry')
    },
    interrupt(id, authority) {
      calls.push({ kind: 'interrupt', id, authority })
      const member = agents.get(id)
      if (member !== undefined && autoSettle) member.status = 'idle'
    },
    async listDescendants(rootId) {
      calls.push({ kind: 'catalog', rootId })
      return catalog.filter((entry) => typeof entry.parentId === 'string' && isDescendantOf(entry.id, rootId))
    },
    namesOf: (member) => ({ name: `name:${member.id}` }),
  })
  services.set('jobs', {
    list(caller) {
      return [...jobs.values(), unowned].filter((job) => job.owner === caller || job.owner === undefined)
    },
    kill(id, owner, reason) {
      calls.push({ kind: 'kill', id, owner, reason })
      const job = jobs.get(id)
      if (job === undefined || job.owner !== owner) {
        const error = new Error(`job ${id} is not owned by ${owner}`)
        error.code = job === undefined ? 'JOB_NOT_FOUND' : 'JOB_FOREIGN_SESSION'
        throw error
      }
      if (autoSettle) job.status = 'killed'
      return 'requested'
    },
  })
  services.set('agentTeams', { isEnabled: () => teamMode })

  const activity = options.activity ?? {}
  const ctx = {
    get: (key) => services.get(key),
    provide: (key, value) => { services.set(key, value) },
    on: (event, listener) => { listeners.set(event, listener) },
    logger: { info() {}, warn() {}, debug() {} },
    async waterfall(event, request) {
      assert.equal(event, 'workspace/session-activity')
      calls.push({ kind: 'activity', sessionId: request.sessionId })
      if (typeof beforeActivity === 'function') await beforeActivity(request.sessionId)
      const answer = typeof activity === 'function' ? activity(request.sessionId) : activity[request.sessionId]
      return answer ?? []
    },
  }
  apply(ctx, options.config ?? {})
  const svc = services.get('stopAll')
  const emit = (sessionId, type, turn) => {
    listeners.get('session/event')({ id: sessionId }, { type, data: { turn } })
  }
  const effects = () => calls.filter((call) => call.kind === 'cancel' || call.kind === 'interrupt' || call.kind === 'kill')

  return {
    svc,
    services,
    calls,
    agents,
    jobs,
    emit,
    addAgent,
    addJob,
    setTeamMode(value) { teamMode = value },
    setBeforeActivity(fn) { beforeActivity = fn },
    sideEffects: effects,
    cancelIds: () => sorted(calls.filter((call) => call.kind === 'cancel').map((call) => call.id)),
    interruptIds: () => sorted(calls.filter((call) => call.kind === 'interrupt').map((call) => call.id)),
    killIds: () => sorted(calls.filter((call) => call.kind === 'kill').map((call) => call.id)),
    idleAll() {
      for (const agent of agents.values()) agent.status = 'idle'
      for (const job of jobs.values()) job.status = 'killed'
    },
  }
}

const ALL_TREE_AGENTS = sorted([IDS.A, IDS.B, IDS.G, IDS.BCHILD, 'external-a', 'external-b'])
const ALL_TREE_JOBS = sorted(['job-root', 'job-a', 'job-b', 'job-g'])

const tests = []
function test(name, fn) { tests.push({ name, fn }) }

/* ------------------------------------------------------------------------- */
/* status contract                                                           */
/* ------------------------------------------------------------------------- */

test('status exposes scopes, parentId, job owner and effective config', () => {
  const host = makeHost()
  const st = host.svc.status({ sessionId: IDS.ROOT })
  assert.equal(st.scopes, true)
  assert.equal(st.rootId, IDS.ROOT)
  assert.equal(st.teamMode, false)
  assert.equal(st.active, true)
  assert.equal(st.visible, true, 'smart default shows the control while work exists')
  assert.equal(st.config.includeJobs, true)
  assert.equal(st.config.displayMode, 'smart')

  const byId = new Map(st.descendants.map((row) => [row.id, row]))
  assert.equal(byId.get(IDS.A)?.parentId, IDS.ROOT)
  assert.equal(byId.get(IDS.B)?.parentId, IDS.ROOT)
  assert.equal(byId.get(IDS.G)?.parentId, IDS.A)
  assert.equal(byId.get(IDS.BCHILD)?.parentId, IDS.B)
  assert.ok(!byId.has(IDS.STRANGER), 'stranger is not a descendant')
  for (const row of st.descendants) assert.equal(typeof row.parentId, 'string', `${row.id} carries parentId`)

  const owners = new Map(st.jobs.map((row) => [row.id, row.owner]))
  assert.equal(owners.get('job-root'), IDS.ROOT)
  assert.equal(owners.get('job-a'), IDS.A)
  assert.equal(owners.get('job-b'), IDS.B)
  assert.equal(owners.get('job-g'), IDS.G)
  assert.ok(!owners.has('job-stranger'), 'foreign job excluded')
  assert.ok(!owners.has('job-unowned'), 'unowned job excluded')

  const childPage = host.svc.status({ sessionId: IDS.A })
  assert.equal(childPage.rootId, IDS.ROOT)
  assert.equal(childPage.isRootPage, false)
  assert.equal(childPage.descendants.find((row) => row.id === IDS.A)?.parentId, IDS.ROOT)
})

test('visible: smart follows activity, team follows team mode, always is unconditional', () => {
  const smart = makeHost()
  assert.equal(smart.services.get('agentTeams').isEnabled(), false)
  const smartSt = smart.svc.status({ sessionId: IDS.ROOT })
  assert.equal(smartSt.config.displayMode, 'smart')
  assert.equal(smartSt.visible, true, 'active tree shows in smart mode even outside team mode')
  smart.idleAll()
  assert.equal(smart.svc.status({ sessionId: IDS.ROOT }).active, false)
  assert.equal(smart.svc.status({ sessionId: IDS.ROOT }).visible, false)

  const team = makeHost({ config: { displayMode: 'team' } })
  assert.equal(team.svc.status({ sessionId: IDS.ROOT }).visible, false, 'team mode off hides the control')
  team.setTeamMode(true)
  assert.equal(team.svc.status({ sessionId: IDS.ROOT }).visible, true)
  team.idleAll()
  assert.equal(team.svc.status({ sessionId: IDS.ROOT }).visible, false, 'team mode still needs activity')
  team.setTeamMode(false)

  const always = makeHost({ config: { displayMode: 'always' } })
  always.idleAll()
  const alwaysSt = always.svc.status({ sessionId: IDS.ROOT })
  assert.equal(alwaysSt.active, false)
  assert.equal(alwaysSt.visible, true, 'always stays visible on an idle tree outside team mode')
})

test('displayMode wins over legacy requireTeamMode; explicit requireTeamMode still works', () => {
  const legacyTrue = makeHost({ config: { requireTeamMode: true } })
  assert.equal(legacyTrue.svc.status({ sessionId: IDS.ROOT }).visible, false, 'legacy true still means team-gated')
  legacyTrue.setTeamMode(true)
  assert.equal(legacyTrue.svc.status({ sessionId: IDS.ROOT }).visible, true)

  const legacyFalse = makeHost({ config: { requireTeamMode: false } })
  assert.equal(legacyFalse.svc.status({ sessionId: IDS.ROOT }).visible, true, 'legacy false shows while active')
  legacyFalse.idleAll()
  assert.equal(legacyFalse.svc.status({ sessionId: IDS.ROOT }).visible, false, 'legacy false maps to smart, not always')

  const overrideAlways = makeHost({ config: { displayMode: 'always', requireTeamMode: true } })
  overrideAlways.idleAll()
  assert.equal(overrideAlways.svc.status({ sessionId: IDS.ROOT }).config.displayMode, 'always')
  assert.equal(overrideAlways.svc.status({ sessionId: IDS.ROOT }).visible, true, 'explicit displayMode wins over requireTeamMode')

  const overrideTeam = makeHost({ config: { displayMode: 'team', requireTeamMode: false } })
  assert.equal(overrideTeam.svc.status({ sessionId: IDS.ROOT }).config.displayMode, 'team')
  assert.equal(overrideTeam.svc.status({ sessionId: IDS.ROOT }).visible, false, 'explicit team wins over requireTeamMode:false')

  const unknown = makeHost({ config: { displayMode: 'sometimes' } })
  assert.equal(unknown.svc.status({ sessionId: IDS.ROOT }).config.displayMode, 'smart', 'unknown displayMode falls back to smart')
})

/* ------------------------------------------------------------------------- */
/* stop scopes                                                               */
/* ------------------------------------------------------------------------- */

test('scope tree (default): native root cancel, every subagent and every tree job', async () => {
  const host = makeHost()
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  const res = await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('tree') })

  assert.equal(res.ok, true)
  assert.equal(res.rootId, IDS.ROOT)
  assert.equal(res.killedJobs, 4)
  assert.equal(res.partialTree, false)
  assert.deepEqual(res.degraded, [])
  assert.deepEqual(res.coverageGaps, [])

  const cancels = host.calls.filter((call) => call.kind === 'cancel')
  assert.equal(cancels.length, 1, 'the root is cancelled exactly once')
  assert.equal(cancels[0].id, IDS.ROOT)
  assert.deepEqual(cancels[0].cause, { kind: 'user' })
  assert.deepEqual(cancels[0].options, { keepInbox: true })

  assert.deepEqual(host.interruptIds(), ALL_TREE_AGENTS)
  assert.deepEqual(host.killIds(), ALL_TREE_JOBS)
  assert.ok(host.calls.filter((call) => call.kind === 'kill').every((call) => call.reason === 'stop-all'))
  assert.equal(host.jobs.get('job-a') && host.calls.find((call) => call.kind === 'kill' && call.id === 'job-a').owner, IDS.A)
  assert.equal(host.agents.get(IDS.STRANGER).status, 'running')
  assert.equal(host.jobs.get('job-stranger').status, 'running')
  assert.ok(!host.calls.some((call) => call.kind === 'kill' && call.id === 'job-unowned'), 'an unowned job is never killed')

  const requested = sorted(res.requested.map((row) => `${row.kind}:${row.id}`))
  assert.deepEqual(requested, sorted([
    `turn:${IDS.ROOT}`,
    ...ALL_TREE_AGENTS.map((id) => `subagent:${id}`),
    ...ALL_TREE_JOBS.map((id) => `job:${id}`),
  ]))

  assert.ok(Array.isArray(res.plan), 'stop returns the plan it executed')
  const rootPlan = res.plan.find((row) => row.kind === 'turn' && row.id === IDS.ROOT)
  assert.equal(rootPlan?.turn, 7)
  const aPlan = res.plan.find((row) => row.kind === 'subagent' && row.id === IDS.A)
  assert.equal(aPlan?.turn, 3)
  const jobPlan = res.plan.find((row) => row.kind === 'job' && row.id === 'job-a')
  assert.equal(jobPlan?.owner, IDS.A)
  for (const row of res.plan) {
    assert.ok(['turn', 'subagent', 'job'].includes(row.kind), `plan kind ${row.kind}`)
    if (row.kind === 'job') {
      assert.equal(typeof row.owner, 'string', `plan job ${row.id} carries its owner`)
    } else if (host.agents.has(row.id)) {
      assert.equal(typeof row.turn, 'number', `plan ${row.kind} ${row.id} carries its turn`)
    }
  }
})

test('scope tree explicit equals the default scope', async () => {
  const implicit = makeHost()
  const explicit = makeHost()
  const [a, b] = await Promise.all([
    implicit.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('tree-default') }),
    explicit.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('tree-explicit'), scope: 'tree' }),
  ])
  const shape = (host) => ({ cancel: host.cancelIds(), interrupt: host.interruptIds(), kill: host.killIds() })
  assert.deepEqual(shape(implicit), shape(explicit))
  const ids = (res) => sorted(res.requested.map((row) => `${row.kind}:${row.id}`))
  assert.deepEqual(ids(a), ids(b))
})

test('agents/jobs scopes are tree-wide even when requested from a child page', async () => {
  const agentsHost = makeHost()
  const agentsResult = await agentsHost.svc.stop({ sessionId: IDS.A, requestId: reqId('agents-child'), scope: 'agents' })
  assert.equal(agentsResult.rootId, IDS.ROOT)
  assert.deepEqual(agentsHost.cancelIds(), [])
  assert.deepEqual(agentsHost.interruptIds(), ALL_TREE_AGENTS, 'every subagent of the tree, including the sibling branch')
  assert.deepEqual(agentsHost.killIds(), [])

  const jobsHost = makeHost()
  const jobsResult = await jobsHost.svc.stop({ sessionId: IDS.G, requestId: reqId('jobs-child'), scope: 'jobs' })
  assert.equal(jobsResult.rootId, IDS.ROOT)
  assert.deepEqual(jobsHost.killIds(), ALL_TREE_JOBS, 'every job of the tree, not only the current subagent branch')
  assert.deepEqual(jobsHost.interruptIds(), [])
  assert.deepEqual(jobsHost.cancelIds(), [])
})

test('scope agents: only subagents; root, jobs and out-of-scope coverage gaps stay untouched', async () => {
  const host = makeHost({
    activity: {
      [IDS.ROOT]: [{ kind: 'job', items: [{ id: 'job-root', label: 'root job' }] }],
      [IDS.A]: [{ kind: 'subagent', items: [{ id: 'late-agent', label: 'late agent' }] }],
    },
  })
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  const res = await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('agents'), scope: 'agents' })

  assert.equal(res.ok, true)
  assert.deepEqual(host.cancelIds(), [], 'the root turn is not cancelled')
  assert.equal(host.agents.get(IDS.ROOT).status, 'running')
  assert.deepEqual(host.interruptIds(), sorted([...ALL_TREE_AGENTS, 'late-agent']), 'subagents in scope, including the uncovered late one')
  assert.deepEqual(host.killIds(), [], 'jobs are out of scope even when activity reports them')
  assert.equal(host.jobs.get('job-root').status, 'running')
  assert.ok(res.requested.every((row) => row.kind === 'subagent'))
  assert.ok(res.plan.every((row) => row.kind === 'subagent'))
  assert.equal(res.killedJobs, 0)
  assert.deepEqual(res.coverageGaps, [], 'an out-of-scope running job is not an unresolved gap')
})

test('scope jobs: only jobs; running agents reported by activity are not re-issued', async () => {
  const host = makeHost({
    activity: {
      [IDS.A]: [{ kind: 'subagent', items: [{ id: IDS.A, label: 'a' }] }],
      [IDS.ROOT]: [{ kind: 'job', items: [{ id: 'job-root', label: 'root job' }] }],
    },
  })
  const res = await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('jobs'), scope: 'jobs' })

  assert.equal(res.ok, true)
  assert.deepEqual(host.cancelIds(), [])
  assert.deepEqual(host.interruptIds(), [], 'a subagent gap outside the scope is not re-issued')
  assert.deepEqual(host.killIds(), ALL_TREE_JOBS)
  assert.equal(res.killedJobs, 4)
  assert.ok(res.requested.every((row) => row.kind === 'job'))
  assert.ok(res.plan.every((row) => row.kind === 'job'))
  for (const row of res.plan) assert.equal(typeof row.owner, 'string')
  assert.deepEqual(res.coverageGaps, [], 'an out-of-scope running subagent is not an unresolved gap')
})

test('scope branch: current session, its descendants and their jobs only', async () => {
  const host = makeHost()
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  const res = await host.svc.stop({ sessionId: IDS.A, requestId: reqId('branch'), scope: 'branch' })

  assert.equal(res.ok, true)
  assert.equal(res.rootId, IDS.ROOT, 'the resolved tree root stays the same; only the target set narrows')
  assert.deepEqual(host.cancelIds(), [], 'the ancestor root is not stopped')
  assert.deepEqual(host.interruptIds(), sorted([IDS.A, IDS.G, 'external-a']), 'the current subagent, its descendant and its external child')
  assert.deepEqual(host.killIds(), sorted(['job-a', 'job-g']))

  assert.equal(host.agents.get(IDS.ROOT).status, 'running')
  assert.equal(host.agents.get(IDS.B).status, 'running', 'sibling branch untouched')
  assert.equal(host.agents.get(IDS.BCHILD).status, 'running', 'sibling descendant untouched')
  assert.equal(host.jobs.get('job-root').status, 'running', 'ancestor job untouched')
  assert.equal(host.jobs.get('job-b').status, 'running', 'sibling job untouched')
  const branchIds = new Set([IDS.A, IDS.G, 'external-a', 'job-a', 'job-g'])
  assert.ok(res.requested.every((row) => branchIds.has(row.id)), 'requested only carries branch targets')
  assert.ok(res.plan.every((row) => branchIds.has(row.id)), 'plan only carries branch targets')

  // A branch that starts at the tree root is the whole tree.
  const fromRoot = makeHost()
  await fromRoot.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('branch-root'), scope: 'branch' })
  assert.equal(fromRoot.cancelIds().length, 1)
  assert.deepEqual(fromRoot.interruptIds(), ALL_TREE_AGENTS)
  assert.deepEqual(fromRoot.killIds(), ALL_TREE_JOBS)
})

test('activity reporting a sibling or root cannot broaden a branch stop', async () => {
  const host = makeHost({ activity: {
    [IDS.A]: [{ kind: 'subagent', items: [{ id: IDS.B }, { id: IDS.ROOT }] }],
  } })
  await host.svc.stop({ sessionId: IDS.A, requestId: reqId('branch-gap'), scope: 'branch' })
  assert.deepEqual(host.interruptIds(), sorted([IDS.A, IDS.G, 'external-a']))
})

test('activity lookups are bounded and a single failed lookup is reported', async () => {
  let active = 0, peak = 0
  const host = makeHost({ beforeActivity: async id => {
    peak = Math.max(peak, ++active)
    await tick()
    active--
    if (id === IDS.B) throw new Error('unavailable')
  } })
  const result = await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('pool') })
  assert.equal(peak, 4)
  assert.ok(result.degraded.length, 'a partial snapshot is not a verified stop')
})

test('unknown scope is rejected before anything is issued', async () => {
  for (const scope of ['bogus', 'root', 'TREE', 'all', '']) {
    const host = makeHost()
    await assert.rejects(
      () => host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('badscope'), scope }),
      `scope ${JSON.stringify(scope)} must be rejected`,
    )
    assert.deepEqual(host.sideEffects(), [], `scope ${JSON.stringify(scope)} must not issue side effects`)
  }
})

test('includeJobs=false never kills — first pass, catalog pass and coverage pass included', async () => {
  const activity = {
    [IDS.ROOT]: [{ kind: 'job', items: [{ id: 'job-root', label: 'root job' }] }],
    [IDS.G]: [{ kind: 'job', items: [{ id: 'job-g', label: 'g job' }] }],
  }

  const host = makeHost({ config: { includeJobs: false }, activity })
  const st = host.svc.status({ sessionId: IDS.ROOT })
  assert.deepEqual(st.jobs, [], 'status lists no jobs when includeJobs is false')
  assert.equal(st.config.includeJobs, false)

  const res = await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('nojobs-tree') })
  assert.equal(res.ok, true)
  assert.equal(host.calls.filter((call) => call.kind === 'kill').length, 0, 'no job is killed')
  assert.equal(host.cancelIds().length, 1, 'the root turn still stops')
  assert.deepEqual(host.interruptIds(), ALL_TREE_AGENTS)
  assert.ok(res.requested.every((row) => row.kind !== 'job'))
  assert.ok(res.plan.every((row) => row.kind !== 'job'))
  assert.equal(res.killedJobs, 0)
  assert.deepEqual(res.coverageGaps, [], 'an excluded job is not reported as an unresolved gap')

  const jobsOnly = makeHost({ config: { includeJobs: false }, activity })
  const res2 = await jobsOnly.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('nojobs-jobs'), scope: 'jobs' })
  assert.equal(jobsOnly.calls.filter((call) => call.kind === 'kill').length, 0, 'jobs scope cannot bypass includeJobs:false')
  assert.deepEqual(jobsOnly.cancelIds(), [])
  assert.deepEqual(jobsOnly.interruptIds(), [])
  assert.ok(res2.requested.every((row) => row.kind !== 'job'))
  assert.ok(res2.plan.every((row) => row.kind !== 'job'))
  assert.equal(res2.killedJobs, 0)
  assert.deepEqual(res2.coverageGaps, [])
})

/* ------------------------------------------------------------------------- */
/* same requestId in flight                                                  */
/* ------------------------------------------------------------------------- */

test('same requestId in flight: shares one result, validates session/scope, issues once', async () => {
  const gate = deferred()
  let arrived = 0
  const host = makeHost({
    beforeActivity: async (sessionId) => {
      if (sessionId === IDS.ROOT) {
        arrived += 1
        await gate.promise
      }
    },
  })
  const requestId = reqId('shared')
  const first = host.svc.stop({ sessionId: IDS.ROOT, requestId, scope: 'agents' })
  first.catch(() => {})
  await waitFor(() => arrived === 1, 'the first stop to reach the activity pass')

  const effectsAfterFirst = host.sideEffects().length
  assert.ok(effectsAfterFirst > 0, 'the first stop already issued its plan')

  let secondSettled = false
  const second = host.svc.stop({ sessionId: IDS.ROOT, requestId, scope: 'agents' })
  assert.equal(second, first, 'an identical duplicate receives the very same Promise')
  second.finally(() => { secondSettled = true }).catch(() => {})
  await tick()
  await tick()
  assert.equal(secondSettled, false, 'the identical duplicate waits for the in-flight stop')
  assert.equal(host.sideEffects().length, effectsAfterFirst, 'the duplicate issues nothing')

  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.A, requestId, scope: 'agents' }),
    'same requestId with another session is rejected',
  )
  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.ROOT, requestId, scope: 'tree' }),
    'same requestId with another scope is rejected',
  )
  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.ROOT, requestId }),
    'omitted scope means tree and mismatches the in-flight agents scope',
  )
  assert.equal(host.sideEffects().length, effectsAfterFirst, 'rejected duplicates issue nothing')

  gate.resolve()
  const [r1, r2] = await Promise.all([first, second])
  assert.deepEqual(r2, r1, 'both callers receive the same result')
  assert.equal(r1.ok, true)
  assert.equal(host.calls.filter((call) => call.kind === 'interrupt').length, 6, 'every subagent is interrupted once')
  assert.equal(host.calls.filter((call) => call.kind === 'kill').length, 0)
  assert.equal(host.calls.filter((call) => call.kind === 'cancel').length, 0)
  assert.equal(
    host.calls.filter((call) => call.kind === 'activity' && call.sessionId === IDS.ROOT).length,
    1,
    'the shared stop queries activity once',
  )

  const beforeReplay = host.calls.length
  assert.deepEqual(await host.svc.stop({ sessionId: IDS.ROOT, requestId, scope: 'agents' }), r1, 'a cached replay returns the same result')
  assert.equal(host.calls.length, beforeReplay, 'a cached replay issues nothing')
  await assert.rejects(() => host.svc.stop({ sessionId: IDS.ROOT, requestId, scope: 'jobs' }), 'cached scope mismatch is rejected')
  await assert.rejects(() => host.svc.stop({ sessionId: IDS.B, requestId, scope: 'agents' }), 'cached session mismatch is rejected')
  assert.equal(host.calls.length, beforeReplay, 'rejected replays issue nothing')
})

/* ------------------------------------------------------------------------- */
/* retryOf                                                                   */
/* ------------------------------------------------------------------------- */

test('retryOf re-issues only the original plan (same turn, same owner)', async () => {
  const host = makeHost({ autoSettle: false, catalog: [] })
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  const first = await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-orig'), scope: 'tree' })
  assert.equal(first.plan.length, 9, 'one turn + four subagents + four jobs')

  // New work after the stop: it is not in the original plan.
  host.addAgent('session-new', IDS.ROOT)
  host.emit('session-new', 'turn/start', 42)
  host.addJob('job-new', IDS.ROOT, 'running', 'new job')

  const before = host.sideEffects().length
  const retry = await host.svc.stop({
    sessionId: IDS.ROOT,
    requestId: reqId('retry-again'),
    retryOf: reqId('retry-orig'),
    scope: 'tree',
  })
  const fresh = host.sideEffects().slice(before)
  const touched = new Set(fresh.map((call) => call.id))
  assert.ok(!touched.has('session-new'), 'a member that was not in the original plan is left alone')
  assert.ok(!touched.has('job-new'), 'a job that was not in the original plan is left alone')
  assert.deepEqual(sorted(fresh.filter((call) => call.kind === 'cancel').map((call) => call.id)), [IDS.ROOT])
  assert.deepEqual(sorted(fresh.filter((call) => call.kind === 'interrupt').map((call) => call.id)), sorted([IDS.A, IDS.B, IDS.G, IDS.BCHILD]))
  assert.deepEqual(sorted(fresh.filter((call) => call.kind === 'kill').map((call) => call.id)), ALL_TREE_JOBS)
  assert.deepEqual(
    sorted(retry.requested.map((row) => row.id)),
    sorted([IDS.ROOT, IDS.A, IDS.B, IDS.G, IDS.BCHILD, 'job-root', 'job-a', 'job-b', 'job-g']),
  )
  assert.equal(retry.plan.length, first.plan.length)
  assert.deepEqual(retry.failed, [])
  assert.deepEqual(retry.coverageGaps, [])
  assert.deepEqual(retry.reissued, [])
  assert.deepEqual(retry.degraded, [])
  assert.equal(host.agents.get('session-new').status, 'running')
  assert.equal(host.jobs.get('job-new').status, 'running')
})

test('retryOf with no usable original is rejected — never a fresh tree-wide stop', async () => {
  const host = makeHost()
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-none'), retryOf: reqId('ghost-orig'), scope: 'tree' }),
    'an unknown/expired retryOf is rejected',
  )
  assert.deepEqual(host.sideEffects(), [], 'an unknown retryOf must not fall back to a fresh stop')

  // A cached record without a plan must not become a fresh stop either.
  host.svc.cache.put(reqId('retry-noplan'), { sessionId: IDS.ROOT, result: { ok: true }, plan: undefined })
  const before = host.sideEffects().length
  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-noplan-again'), retryOf: reqId('retry-noplan'), scope: 'tree' }),
    'a cached record without a usable plan is rejected',
  )
  assert.equal(host.sideEffects().length, before, 'a missing plan never triggers a fresh stop')
})

test('retryOf skips a planned row whose turn has moved on, without rejecting the retry', async () => {
  const host = makeHost({ autoSettle: false, catalog: [] })
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-turn-orig'), scope: 'tree' })
  const before = host.sideEffects().length
  host.emit(IDS.ROOT, 'turn/end', 7)
  host.emit(IDS.ROOT, 'turn/start', 8)
  const retry = await host.svc.stop({
    sessionId: IDS.ROOT,
    requestId: reqId('retry-turn-again'),
    retryOf: reqId('retry-turn-orig'),
    scope: 'tree',
  })
  const fresh = host.sideEffects().slice(before)
  assert.ok(!fresh.some((call) => call.id === IDS.ROOT), 'the new root turn is not cancelled')
  assert.ok(!retry.requested.some((row) => row.id === IDS.ROOT), 'the stale turn row is not requested')
  assert.ok(!retry.plan.some((row) => row.id === IDS.ROOT), 'the stale turn row is not in the returned plan')
  assert.deepEqual(sorted(fresh.filter((call) => call.kind === 'interrupt').map((call) => call.id)), sorted([IDS.A, IDS.B, IDS.G, IDS.BCHILD]))
  assert.deepEqual(sorted(fresh.filter((call) => call.kind === 'kill').map((call) => call.id)), ALL_TREE_JOBS)
  assert.equal(retry.plan.length, 8, 'the returned plan only carries re-issued rows')
  assert.deepEqual(retry.coverageGaps, [])
  assert.deepEqual(retry.reissued, [])
})

test('retryOf skips a planned job whose owner changed', async () => {
  const host = makeHost({ autoSettle: false, catalog: [] })
  await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-owner-orig'), scope: 'jobs' })
  const before = host.sideEffects().length
  host.jobs.get('job-a').owner = IDS.B
  const retry = await host.svc.stop({
    sessionId: IDS.ROOT,
    requestId: reqId('retry-owner-again'),
    retryOf: reqId('retry-owner-orig'),
    scope: 'jobs',
  })
  const fresh = host.sideEffects().slice(before)
  assert.ok(!fresh.some((call) => call.kind === 'kill' && call.id === 'job-a'), 'the mismatched-owner job is not killed')
  assert.ok(!retry.requested.some((row) => row.id === 'job-a'), 'the mismatched-owner job is not requested')
  assert.ok(!retry.plan.some((row) => row.id === 'job-a'), 'the mismatched-owner job is not in the returned plan')
  assert.deepEqual(sorted(fresh.filter((call) => call.kind === 'kill').map((call) => call.id)), sorted(['job-root', 'job-b', 'job-g']))
  assert.equal(retry.plan.length, 3)
})

test('manual retry can recover a failed dispatch without touching new work', async () => {
  const host = makeHost()
  const jobs = host.services.get('jobs')
  const kill = jobs.kill
  jobs.kill = () => { throw new Error('temporarily unavailable') }
  const req = { sessionId: IDS.ROOT, scope: 'jobs', requestId: reqId('transient') }
  const result = await host.svc.stop(req)
  assert.equal(result.failed.length, 4)
  assert.equal(result.plan.length, 0)
  jobs.kill = kill
  host.addJob('new-job', IDS.ROOT)
  const retry = await host.svc.stop({ ...req, retryOf: req.requestId, requestId: reqId('recover') })
  assert.equal(retry.plan.length, 4)
  assert.equal(host.killIds().includes('new-job'), false)
})

test('retryOf never re-kills a settled job', async () => {
  const host = makeHost({ autoSettle: false, catalog: [] })
  await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-settle-orig'), scope: 'jobs' })
  const job = host.jobs.get('job-a')
  job.status = 'killed'
  const before = host.sideEffects().length
  const outcome = await host.svc.stop({
    sessionId: IDS.ROOT,
    requestId: reqId('retry-settle-again'),
    retryOf: reqId('retry-settle-orig'),
    scope: 'jobs',
  })
  assert.ok(
    !host.calls.slice(before).some((call) => call.kind === 'kill' && call.id === 'job-a'),
    'a settled job is not killed again',
  )
  assert.ok(!outcome.requested.some((row) => row.id === 'job-a'), 'a settled job is not reported as requested')
  assert.ok(!outcome.plan.some((row) => row.id === 'job-a'), 'a settled job is not in the returned plan')
  assert.deepEqual(sorted(host.sideEffects().slice(before).map((call) => call.id)), sorted(['job-root', 'job-b', 'job-g']))
})

test('retryOf from another session or another scope is rejected', async () => {
  const host = makeHost({ autoSettle: false, catalog: [] })
  for (const [id, turn] of TREE_TURNS) host.emit(id, 'turn/start', turn)
  await host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-scope-orig'), scope: 'agents' })
  const before = host.sideEffects().length
  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.A, requestId: reqId('retry-other-session'), retryOf: reqId('retry-scope-orig'), scope: 'agents' }),
    'a retry from another session is rejected',
  )
  await assert.rejects(
    () => host.svc.stop({ sessionId: IDS.ROOT, requestId: reqId('retry-other-scope'), retryOf: reqId('retry-scope-orig'), scope: 'tree' }),
    'a retry with another scope than the original is rejected',
  )
  assert.equal(host.sideEffects().length, before, 'mismatched retries issue nothing')
})

/* ------------------------------------------------------------------------- */
/* report                                                                    */
/* ------------------------------------------------------------------------- */

let failures = 0
for (const entry of tests) {
  try {
    await entry.fn()
    console.log(`ok - ${entry.name}`)
  } catch (error) {
    failures += 1
    console.log(`not ok - ${entry.name}`)
    console.log(String(error?.stack ?? error).replace(/^/gm, '    '))
  }
}
console.log(`\nregression: ${tests.length - failures}/${tests.length} passed, ${failures} failed`)
if (failures > 0) process.exitCode = 1
