// Exercise the actual browser-side stop protocol without mounting a UI or connecting to DSH.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { apply } from '../lib/index.js'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loader
const sandbox = { window: { __ModuleLoader__: { load(module) { loader = module } } }, setTimeout, clearTimeout, AbortController }
const marker = "name: '@xian-yu-zhao/dsh-stop-all',"
runInNewContext(source.replace(marker, `${marker} test: {performStopTree, trackedPlanFromStatus, createStopAllStore, buildMenuModel, dictionaries, watchOffsets},`), sandbox)
const plugin = loader.factory(name => name === 'react' ? { memo: component => component } : {})
const api = plugin.test
const registrations = []
const cleanup = []
const mock = {
  effect(fn) { cleanup.push(fn()) }, inject(_, fn) { fn(mock) },
  locale: { register() {}, bind: () => key => key },
  remote: { $mount: async contribution => {
    registrations.push(...contribution.descriptors.map(d => d.method))
    return () => {}
  } },
  slots: { register(slot) { registrations.push(slot.name) } },
  shortcuts: { register(shortcut) { registrations.push(shortcut.id) } },
}
const dispose = await plugin.apply(mock)
assert.deepEqual(registrations, ['status', 'stop', 'conversation.input.right', 'stop-all'])
for (const fn of cleanup.reverse()) fn?.()
await dispose()
const { zh, en } = api.dictionaries
assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
const tokens = text => (text.match(/\{\w+\}/g) ?? []).sort()
for (const key in zh) assert.deepEqual(tokens(zh[key]), tokens(en[key]), key)
assert.equal(api.watchOffsets(0).at(-1), 0)

const root = { id: 'root', kind: 'turn', turn: 7 }
const agent = { id: 'child', kind: 'subagent', turn: 3, label: 'Reviewer' }
const job = { id: 'build', kind: 'job', owner: 'root', label: 'Build' }
const idle = { sessionId: 'root', rootId: 'root', scopes: true, active: false, root: { running: false }, descendants: [], jobs: [] }
const running = { ...idle, root: { running: true, turn: 7 } }
const initial = { ...running, active: true, descendants: [agent], jobs: [job] }
async function check(scope, plan, after, extra = {}, retry = false) {
  const calls = []
  const stopAll = {
    async stop(request) {
      calls.push(request)
      return { ok: true, value: { ok: true, rootId: 'root', plan, requested: plan, failed: [], coverageGaps: [], degraded: [], ...extra } }
    },
    async status() { return { ok: true, value: after } },
  }
  const result = await api.performStopTree({ stopAll, supportsScopes: true, sessionId: 'root', scope, status: initial,
    plan: api.trackedPlanFromStatus(initial, scope, 'root'), signal: new AbortController().signal,
    config: { settleTimeoutMs: 10, autoReissue: retry } })
  assert.ok(calls.length)
  for (const call of calls) assert.equal(call.scope ?? 'tree', scope)
  for (const call of calls.slice(1)) assert.equal(call.retryOf, calls[0].requestId)
  if (!retry) assert.equal(calls.length, 1)
  return result.kind
}
assert.equal(await check('tree', [root, agent, job], idle), 'quiet')
assert.equal(await check('tree', [root], running), 'partial', 'root is still running even with active=false')
assert.equal(await check('tree', [root], { ...running, root: { running: true, turn: 8 } }), 'quiet')
assert.equal(await check('agents', [agent], { ...initial, descendants: [] }), 'quiet')
assert.equal(await check('jobs', [job], { ...initial, jobs: [] }), 'quiet')
assert.equal(await check('branch', [agent], { ...initial, descendants: [{ ...agent, turn: 4 }] }), 'quiet')
assert.equal(await check('jobs', [job], initial, {}, true), 'partial')
assert.equal(await check('tree', [root], idle, { degraded: ['coverage-unverified'] }), 'unconfirmed')
assert.equal(await check('tree', [root], idle, { failed: [agent], ok: false }), 'partial')
assert.equal(await check('tree', [root], idle, { coverageGaps: [job] }), 'unconfirmed')
// Exercise both halves across a JSON boundary. A sibling and its job must
// remain active after stopping the selected child, without a false warning.
async function branchRoundTrip() {
  const agents = new Map()
  const tasks = new Map()
  const stopped = []
  const listeners = new Map()
  let service
  const services = {
    agents: { get: id => agents.get(id), list: () => [...agents.values()] },
    subagents: {
      rootOf: () => agents.get('root'),
      interrupt(id) { stopped.push(id); agents.get(id).status = 'idle' },
      listDescendants: async () => [],
    },
    jobs: {
      list: owner => [...tasks.values()].filter(t => t.owner === owner),
      kill(id, owner) {
        assert.equal(tasks.get(id).owner, owner)
        stopped.push(id)
        tasks.delete(id)
        return 'requested'
      },
    },
  }
  apply({ get: name => services[name], provide(_, value) { service = value },
    on: (name, listener) => listeners.set(name, listener), waterfall: async () => [],
  }, { settleTimeoutMs: 10 })
  for (const [id, parentSession] of [['root'], ['child', 'root'], ['leaf', 'child'], ['other', 'root']]) {
    const session = { id, header: parentSession ? { origin: 'subagent', parentSession } : {} }
    agents.set(id, { id, session, status: 'running', cancel() { stopped.push(id) } })
    tasks.set(`job-${id}`, { id: `job-${id}`, status: 'running', owner: id })
    listeners.get('session/event')(session, { type: 'turn/start', data: { turn: 1 } })
  }
  const wire = value => JSON.parse(JSON.stringify(value))
  const remote = method => async (req, signal) => ({ ok: true, value: wire(await service[method](wire(req), signal)) })
  const stopAll = { status: remote('status'), stop: remote('stop') }
  const sessionId = 'child'
  const { value: status } = await stopAll.status({ sessionId })
  assert.equal(status.scopes, true)
  const preview = { ...status, descendants: status.descendants.filter(row => row.id !== 'child') }
  const rows = api.trackedPlanFromStatus(preview, 'branch', 'root')
  assert.ok(rows.some(row => row.id === 'leaf'), 'an idle parent must not hide a running descendant')
  assert.ok(rows.some(row => row.id === 'job-child'), 'preview includes jobs of idle owners')
  const outcome = await api.performStopTree({ stopAll, supportsScopes: true, sessionId, status, scope: 'branch',
    config: status.config, plan: api.trackedPlanFromStatus(status, 'branch', sessionId), signal: new AbortController().signal })
  assert.deepEqual(stopped.sort(), ['child', 'job-child', 'job-leaf', 'leaf'])
  assert.equal(outcome.kind, 'quiet', JSON.stringify(outcome))
  assert.equal(service.status({ sessionId }).active, true)
}
await branchRoundTrip()
// Button and shortcut both enter this store. Even in the same tick their
// competing actions must share a single stop flow, including its feedback.
const sent = []
let current = { ...initial, scopes: false, config: { settleTimeoutMs: 0, autoReissue: false } }
const store = api.createStopAllStore({ stopAll: {
  status: async () => ({ ok: true, value: current }),
  stop: async request => {
    sent.push(request)
    return { ok: true, value: { ok: true, plan: [job] } }
  },
} })
try {
  await store.refresh('root')
  await store.start('root', 'jobs')
  assert.equal(sent.length, 0, 'a legacy host must never receive a scoped action')
  current = { ...current, scopes: true }
  await store.refresh('root')
  const pending = store.start('root', 'jobs')
  assert.equal(store.getSnapshot('root').phase, 'stopping')
  await store.start('root', 'tree')
  await pending
  assert.equal(sent.length, 1)
  assert.equal(sent[0].scope, 'jobs')
  assert.equal(store.getSnapshot('root').phase, 'partial')
  current = { ...current, jobs: [] }
  await store.retry('root')
  assert.equal(sent[1].scope, 'jobs')
  assert.equal(sent[1].retryOf, sent[0].requestId)
  assert.equal(store.getSnapshot('root').phase, 'success')
} finally { store.dispose() }
console.log('client: protocol, scope, reconciliation, translations and host round trip passed')
