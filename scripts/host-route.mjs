// Host-half test for dsh-models: drives the REAL route handlers that
// lib/host.js installs, against stub `llm` / `webServer` / `sessions` /
// `dispatch` services, and asserts the JSON + control flow the browser half
// and the subagent waterfall depend on.
//
// Why: the routes only exist inside a running host, so this is how their
// assembly logic (cache/backoff, cold-start, sendJson guard, subagent
// GET/POST/DELETE, agent/request override, session cleanup) stays covered
// without restarting the live GUI.
//
// Run: node scripts/host-route.mjs   (pure Node, no dependencies)
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const HOST_PATH = join(root, 'lib', 'host.js')

// ─── tiny assert harness ───
let pass = 0, fail = 0
const failures = []
function ok(name, cond, extra = '') {
  if (cond) { pass++; }
  else { fail++; failures.push(name + (extra ? ' — ' + extra : '')); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')) }
}
function eq(name, got, want) { ok(name, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`) }

// ─── stub services + fake ctx ───
let unresolved = null
process.on('unhandledRejection', (e) => { unresolved = e })

function makeLlm(overrides = {}) {
  const calls = { listProviders: 0, listModels: 0, resolveModel: 0, resolveModelInfo: 0 }
  const llm = {
    listProviders() { calls.listProviders++; if (overrides.providersThrows) throw new Error('no providers'); return overrides.providers ?? [
      { id: 'deepseek', name: 'DeepSeek' },
      { id: 'broken', name: 'Broken' },
    ] },
    async listModels(provider) {
      calls.listModels++
      if (overrides.slowModelsMs !== undefined) await new Promise((r) => setTimeout(r, overrides.slowModelsMs))
      if (provider === 'broken') throw new Error('unreachable')
      return [
      { id: 'deepseek-v4-flash', name: 'Flash', inputModalities: ['text'] },
      { id: 'ghost', name: 'Ghost' },
    ] },
    // `resolver` picks which spelling the service exposes, mirroring the two
    // shapes this code has to live with: the real Host LlmRuntime
    // (resolveModelInfo only) and older/stand-in services (resolveModel).
    ...(overrides.resolver === 'none'
      ? {}
      : overrides.resolver === 'both'
        ? {
          async resolveModel(provider, model) { calls.resolveModel++; return { context: { contextWindow: 32000 }, inputModalities: ['text'] } },
          async resolveModelInfo(provider, model) { calls.resolveModelInfo++; if (model === 'ghost') throw new Error('unknown model'); return { provider, id: model, name: model, context: { contextWindow: 128000 }, inputModalities: ['text', 'image'] } },
        }
        : overrides.resolver === 'infoOnly'
          ? { async resolveModelInfo(provider, model) { calls.resolveModelInfo++; if (model === 'ghost') throw new Error('unknown model'); return { provider, id: model, name: model, context: { contextWindow: 128000 }, inputModalities: ['text', 'image'] } } }
          : { async resolveModel(provider, model) { calls.resolveModel++; if (model === 'ghost') throw new Error('unknown model'); return { context: { contextWindow: 128000 }, inputModalities: ['text', 'image'] } } }),
  }
  return { llm, calls }
}

function freshHost(llmOverrides) {
  // A query string busts the ESM cache so each test gets pristine module-level
  // state (cache / cacheRefreshing / facts / subagentRoutes).
  const bust = 'fresh=' + Math.random().toString(36).slice(2)
  return import(HOST_PATH + '?' + bust).then((host) => {
    const { llm, calls } = makeLlm(llmOverrides)
    const routes = new Map()
    const disposers = []
    const dispatch = { 'agent/request': [] }
    const ons = { 'session/disposed': [], 'agent/created': [], dispose: [] }
    const sessionMap = new Map()
    const sessions = { get: (id) => sessionMap.get(id) }
    const ctx = {
      inject(names, cb) {
        const scope = { llm, sessions }
        const d = cb(scope)
        if (typeof d === 'function') disposers.push(d)
        return d
      },
      webServer: {
        register(spec) {
          routes.set(spec.path, spec.handler)
          let alive = true
          return () => { if (alive) { alive = false; routes.delete(spec.path) } }
        },
      },
      effect(cb) { const d = cb(); if (typeof d === 'function') disposers.push(d); return d },
      dispatch: {
        on(name, handler) { (dispatch[name] ||= []).push(handler); let alive = true; return () => { if (alive) { alive = false; const a = dispatch[name]; const i = a.indexOf(handler); if (i >= 0) a.splice(i, 1) } } },
      },
      on(name, handler) { (ons[name] ||= []).push(handler); let alive = true; return () => { if (alive) { alive = false; const a = ons[name]; const i = a.indexOf(handler); if (i >= 0) a.splice(i, 1) } } },
    }
    host.apply(ctx)
    return { host, routes, disposers, dispatch, ons, calls, llm, sessionMap }
  })
}

function mockReq({ method = 'GET', url, body, chunks: rawChunks } = {}) {
  const chunks = rawChunks !== undefined ? rawChunks : (body === undefined ? [] : [Buffer.from(body)])
  return { method, url, async *[Symbol.asyncIterator]() { for (const c of chunks) yield c } }
}
function mockRes({ throwOnEnd = false } = {}) {
  const res = { statusCode: 200, headers: {}, headersSent: false, writableEnded: false, _body: undefined, endCalls: 0 }
  res.setHeader = (k, v) => { if (res.headersSent) { const e = new Error('headers after sent'); e.code = 'ERR_HTTP_HEADERS_SENT'; throw e } res.headers[k.toLowerCase()] = v }
  res.end = (b) => { res.headersSent = true; res.writableEnded = true; res.endCalls++; res._body = b; if (throwOnEnd) throw new Error('ECONNRESET') }
  res.json = () => { try { return JSON.parse(res._body) } catch { return null } }
  return res
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms))
async function call(routes, path, opts = {}) {
  const handler = routes.get(path)
  if (!handler) throw new Error('no route ' + path)
  const res = opts.res ?? mockRes(opts)
  handler(mockReq(opts), res)
  await tick(opts.wait ?? 30)
  return { status: res.statusCode, json: res.json(), res }
}
// Poll until the background collect lands and the route answers 200. dim (when
// installed) adds ~1.5s of subprocess time, so give it a generous budget.
async function waitWarm(routes, path, budgetMs = 6000) {
  const t0 = Date.now()
  while (Date.now() - t0 < budgetMs) {
    const r = await call(routes, path, { url: path, wait: 50 })
    if (r.status === 200) return r
  }
  return null
}

// The suite is hermetic: no subprocess, no network, no reliance on what happens
// to be installed. Every dependency arrives through the stub `llm` service.
console.log('host-route.mjs — dsh-models host-half tests')

// ── Group 1: the first request waits for the collect, then serves the cache ──
{
  const h = await freshHost()
  const MODELS = '/api/model-picker/models'
  const t0 = Date.now()
  const cold = await call(h.routes, MODELS, { url: MODELS })
  const coldMs = Date.now() - t0
  ok('cold /models answers within the bounded cold wait (<2s)', coldMs < 2000, coldMs + 'ms')
  // The collect is a local pass over the catalog now that no subprocess is
  // involved, so the first request gets data instead of a 503 the browser had
  // to retry with backoff (which used to keep badges off screen for up to 4.2s).
  eq('cold /models is already 200', cold.status, 200)
  ok('cold payload has the flash row', Array.isArray(cold.json?.rows) && cold.json.rows.some((r) => r.id === 'deepseek-v4-flash'))
  ok('warm cache-control no-store', cold.res.headers['cache-control'] === 'no-store')
  // warm path serves immediately without a new collect fan-out
  const before = h.calls.resolveModel
  const again = await call(h.routes, MODELS, { url: MODELS })
  eq('warm /models is 200', again.status, 200)
  ok('warm serves cache (no new resolveModel)', h.calls.resolveModel === before, `${before} -> ${h.calls.resolveModel}`)
}

// ── Group 1b: a slow llm service still gets the bounded 503, never a hang ──
{
  const h = await freshHost({ slowModelsMs: 4000 })
  const MODELS = '/api/model-picker/models'
  const t0 = Date.now()
  const cold = await call(h.routes, MODELS, { url: MODELS, wait: 3200 })
  const coldMs = Date.now() - t0
  eq('slow collect: first request is 503', cold.status, 503)
  ok('slow collect: the wait is bounded (~3s)', coldMs < 4000, coldMs + 'ms')
  eq('slow collect: body says unavailable', cold.json?.error, 'model facts unavailable')
}

// ── Group 2: collect failure → 503 + backoff (no per-request re-collect) ──
{
  const h = await freshHost({ providersThrows: true })
  const MODELS = '/api/model-picker/models'
  const r1 = await call(h.routes, MODELS, { url: MODELS, wait: 60 })
  eq('failed collect → 503', r1.status, 503)
  const callsAfterFirst = h.calls.listProviders
  const r2 = await call(h.routes, MODELS, { url: MODELS, wait: 20 })
  eq('backoff: still 503', r2.status, 503)
  ok('backoff: no new collect within window', h.calls.listProviders === callsAfterFirst, `${callsAfterFirst} -> ${h.calls.listProviders}`)
}

// ── Group 3: sendJson guard retires the double-response class ──
{
  const h = await freshHost()
  const MODELS = '/api/model-picker/models'
  // warm the cache first
  let warm = null
  for (let i = 0; i < 40 && !warm; i++) { const r = await call(h.routes, MODELS, { url: MODELS, wait: 50 }); if (r.status === 200) warm = r }
  ok('group3 cache warmed', !!warm)
  unresolved = null
  // Simulate a client that disconnects as the 200 is written: end() flushes
  // headers then throws. The catch's follow-up send must be a no-op.
  const res = mockRes({ throwOnEnd: true })
  const r = await call(h.routes, MODELS, { url: MODELS, res })
  eq('disconnect: no unhandled rejection', unresolved, null)
  ok('disconnect: response sent exactly once', res.endCalls === 1, 'endCalls=' + res.endCalls)
}

// ── Group 4: subagent route GET/POST/DELETE + validation + 405 ──
{
  const h = await freshHost()
  const SUB = '/api/model-picker/subagent'
  const sid = 'sess-1'
  const U = SUB + '?sessionId=' + sid
  eq('GET empty → null route', (await call(h.routes, SUB, { url: U })).json?.route, null)
  eq('GET without sessionId → 400', (await call(h.routes, SUB, { url: SUB })).status, 400)
  eq('POST bad JSON → 400', (await call(h.routes, SUB, { method: 'POST', url: U, body: '{oops' })).status, 400)
  eq('POST missing model → 400', (await call(h.routes, SUB, { method: 'POST', url: U, body: JSON.stringify({ provider: 'p' }) })).status, 400)
  const posted = await call(h.routes, SUB, { method: 'POST', url: U, body: JSON.stringify({ provider: 'deepseek', model: 'm', reasoningEffort: 'high' }) })
  eq('POST → 200', posted.status, 200)
  eq('GET after POST → route', (await call(h.routes, SUB, { url: U })).json?.route?.model, 'm')
  eq('PUT → 405', (await call(h.routes, SUB, { method: 'PUT', url: U })).status, 405)
  eq('DELETE → 200', (await call(h.routes, SUB, { method: 'DELETE', url: U })).status, 200)
  eq('GET after DELETE → null', (await call(h.routes, SUB, { url: U })).json?.route, null)
}

// ── Group 5: agent/created subagent routing (DSH 0.2.3+ model.select) + session/disposed ──
{
  const h = await freshHost()
  const SUB = '/api/model-picker/subagent'
  const rootSid = 'parent-sess-5'
  const childSid = 'child-sess-5'
  const grandSid = 'grand-sess-5'
  h.sessionMap.set(rootSid, { id: rootSid, header: { id: rootSid, delegationDepth: 0 } })
  h.sessionMap.set(childSid, { id: childSid, header: { id: childSid, parentSession: rootSid, delegationDepth: 1 } })
  h.sessionMap.set(grandSid, { id: grandSid, header: { id: grandSid, parentSession: childSid, delegationDepth: 2 } })

  const U = SUB + '?sessionId=' + rootSid
  await call(h.routes, SUB, { method: 'POST', url: U, body: JSON.stringify({ provider: 'deepseek', model: 'chosen', reasoningEffort: 'high' }) })

  // Must NOT register deprecated agent/request override (throws in DSH 0.2.3+)
  eq('no deprecated agent/request listener', h.dispatch['agent/request'].length, 0)
  const onCreated = h.ons['agent/created'][0]
  ok('agent/created handler registered', typeof onCreated === 'function')

  const makeAgent = (sid, opts = {}, headerExtra = {}) => {
    const selected = []
    const session = h.sessionMap.get(sid) ?? { id: sid, header: { id: sid, ...headerExtra } }
    return {
      agent: {
        options: opts,
        session,
        model: { select: (s) => selected.push(s) },
      },
      selected,
    }
  }

  // depth 0 → untouched
  if (typeof onCreated === 'function') {
    const a0 = makeAgent(rootSid, { subagentDepth: 0 })
    onCreated({ agent: a0.agent })
    eq('depth 0 not overridden', a0.selected.length, 0)

    // depth 1 child referencing parentSession → selects parent route
    const a1 = makeAgent(childSid, { subagentDepth: 1 })
    onCreated({ agent: a1.agent })
    eq('child selects 1 route', a1.selected.length, 1)
    eq('child override provider', a1.selected[0]?.provider, 'deepseek')
    eq('child override model', a1.selected[0]?.model, 'chosen')
    eq('child override effort', a1.selected[0]?.reasoningEffort, 'high')

    // cold-resumed child (options.subagentDepth omitted, header.delegationDepth = 1) → still selected
    const aResume = makeAgent(childSid, {})
    onCreated({ agent: aResume.agent })
    eq('resumed child selects via header.delegationDepth', aResume.selected[0]?.model, 'chosen')

    // nested depth 2 grandchild → walks parentSession chain to rootSid
    const a2 = makeAgent(grandSid, { subagentDepth: 2 })
    onCreated({ agent: a2.agent })
    eq('grandchild inherits root subagent route', a2.selected[0]?.model, 'chosen')

    // unrelated child → untouched
    const aOther = makeAgent('other-child', { subagentDepth: 1 }, { parentSession: 'other-root', delegationDepth: 1 })
    onCreated({ agent: aOther.agent })
    eq('unrelated child untouched', aOther.selected.length, 0)

    // session disposed → route removed → subsequent child untouched
    h.ons['session/disposed'].forEach((fn) => fn({ id: rootSid }))
    const aAfter = makeAgent(childSid, { subagentDepth: 1 })
    onCreated({ agent: aAfter.agent })
    eq('after parent session/disposed → untouched', aAfter.selected.length, 0)
  }
}

// ── Group 6: unload collects disposers, no zombie route ──
{
  const h = await freshHost()
  ok('routes registered', h.routes.has('/api/model-picker/models') && h.routes.has('/api/model-picker/subagent'))
  h.disposers.forEach((d) => d())
  ok('after unload, routes removed (no zombie)', !h.routes.has('/api/model-picker/models') && !h.routes.has('/api/model-picker/subagent'))
}

// ── Group 7: model-info resolution across service shapes ──
// The Host LlmRuntime exposes resolveModelInfo and NOT resolveModel (that
// method lives on adapters). The old code called resolveModel unconditionally,
// every call threw, the per-model catch swallowed it, and rows came back with
// no contextWindow at all — the badge was dead and nothing failed loudly. These
// cover the shapes this has to survive.
const ROWS = '/api/model-picker/models'
const ctxRows = (r) => (r.json?.rows ?? []).filter((row) => row.contextWindow !== undefined).length
const totalRows = (r) => (r.json?.rows ?? []).length

{
  // The real Host shape: resolveModelInfo only.
  const h = await freshHost({ resolver: 'infoOnly' })
  const warm = await waitWarm(h.routes, ROWS)
  ok('infoOnly: warms to 200', !!warm)
  ok('infoOnly: resolveModelInfo is used', h.calls.resolveModelInfo > 0, `resolveModelInfo=${h.calls.resolveModelInfo}`)
  eq('infoOnly: resolveModel never called', h.calls.resolveModel, 0)
  ok('infoOnly: rows carry contextWindow', ctxRows(warm) > 0, `${ctxRows(warm)} / ${totalRows(warm)}`)
  eq('infoOnly: every resolvable row has contextWindow', ctxRows(warm), totalRows(warm))
}

{
  // An older service that only knows resolveModel still works.
  const h = await freshHost({ resolver: 'modelOnly' })
  const warm = await waitWarm(h.routes, ROWS)
  ok('modelOnly: warms to 200', !!warm)
  ok('modelOnly: resolveModel is used', h.calls.resolveModel > 0, `resolveModel=${h.calls.resolveModel}`)
  eq('modelOnly: resolveModelInfo never called', h.calls.resolveModelInfo, 0)
  ok('modelOnly: rows carry contextWindow', ctxRows(warm) > 0, `${ctxRows(warm)} / ${totalRows(warm)}`)
}

{
  // A service exposing both must be read through resolveModelInfo — the same
  // window the Host publishes, not the adapter's narrower one.
  const h = await freshHost({ resolver: 'both' })
  const warm = await waitWarm(h.routes, ROWS)
  ok('both: warms to 200', !!warm)
  ok('both: resolveModelInfo preferred', h.calls.resolveModelInfo > 0 && h.calls.resolveModel === 0,
    `info=${h.calls.resolveModelInfo} model=${h.calls.resolveModel}`)
  const flash = (warm?.json?.rows ?? []).find((row) => row.id === 'deepseek-v4-flash')
  eq('both: the wider contextWindow wins', flash?.contextWindow, 128000)
}

{
  // Neither method present: no throw, and rows still come from `listModels` —
  // a model that advertises its own modalities is still badgeable without the
  // host's resolver.
  const h = await freshHost({ resolver: 'none' })
  const warm = await waitWarm(h.routes, ROWS)
  ok('neither: still warms to 200 (no throw)', !!warm)
  eq('neither: resolveModel not called', h.calls.resolveModel, 0)
  eq('neither: resolveModelInfo not called', h.calls.resolveModelInfo, 0)
  ok('neither: rows still built from listModels', totalRows(warm) > 0, `rows=${totalRows(warm)}`)
  ok('neither: rows carry the model-declared modalities',
    (warm?.json?.rows ?? []).some((row) => row.id === 'deepseek-v4-flash' && row.input?.includes('text')))
}

// ── Group 8: the removed dim bridge stays removed ──
// Prices, output caps, release dates and the discovery list were published but
// never rendered anywhere in the client. Re-adding them means re-adding a
// subprocess, so the payload shape is asserted rather than trusted.
{
  const h = await freshHost()
  const warm = await waitWarm(h.routes, ROWS)
  const payload = warm?.json ?? {}
  ok('payload carries no discovery list', payload.discovered === undefined)
  ok('the provider list is counts, not the old dim mapping', Array.isArray(payload.providers)
    && payload.providers.every((entry) => typeof entry?.id === 'string' && typeof entry?.models === 'number')
    && payload.providers.every((entry) => entry.dim === undefined))
  ok('payload carries no dim status', payload.dim === undefined)
  const row = (payload.rows ?? [])[0] ?? {}
  ok('rows carry no price', row.price === undefined)
  ok('rows carry no maxOut', row.maxOut === undefined)
  ok('rows carry no release date', row.released === undefined)
}

// ── Group 9: facts are resolved once per route, reused on the next collect ──
// resolveModelInfo is the expensive half of a collect (~160ms for 414 models on
// the real host). The memo has to survive a rebuild, and a miss has to be
// retried rather than cached.
{
  const host = await import(HOST_PATH + '?fresh=' + Math.random().toString(36).slice(2))
  const { llm, calls } = makeLlm({ resolver: 'infoOnly' })
  const first = await host.collectFacts(llm)
  const resolvedOnce = calls.resolveModelInfo
  ok('collect resolves facts on the first pass', resolvedOnce > 0, `resolveModelInfo=${resolvedOnce}`)
  // The stub resolves `deepseek-v4-flash` and throws for `ghost`. A hit is
  // memoized; a miss must be retried, so the second pass costs exactly the one
  // ghost call and nothing for the model that succeeded.
  const second = await host.collectFacts(llm)
  eq('second collect re-resolves only the resolver miss', calls.resolveModelInfo, resolvedOnce + 1)
  eq('second collect builds the same rows', JSON.stringify(second.rows), JSON.stringify(first.rows))
}

// ── Group 9b: a partial collect is marked, so the route can rebuild it soon ──
{
  const host = await import(HOST_PATH + '?fresh=' + Math.random().toString(36).slice(2))
  const providers = [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'zhipu', name: 'GLM' }]
  const { llm } = makeLlm({ resolver: 'infoOnly', providers })
  const whole = await host.collectFacts(llm)
  eq('a collect where every provider answers is complete', whole.complete, true)
  const broken = await host.collectFacts({ ...llm, listModels: async (id) => { if (id === 'zhipu') throw new Error('not ready'); return llm.listModels(id) } })
  eq('a provider that throws marks the payload partial', broken.complete, false)
  ok('the other providers still contribute rows', broken.rows.length > 0, `rows=${broken.rows.length}`)
}

// ── Group 10: an oversized subagent body is refused, not buffered ──
{
  const h = await freshHost()
  const SUB = '/api/model-picker/subagent'
  const huge = JSON.stringify({ provider: 'p', model: 'm', pad: 'x'.repeat(70 * 1024) })
  const r = await call(h.routes, SUB, { method: 'POST', url: SUB + '?sessionId=s', body: huge })
  eq('oversized POST → 413', r.status, 413)
  eq('oversized POST body', r.json?.error, 'body too large')
}

// ── Group 11: malformed/non-object JSON & split UTF-8 chunks on subagent POST ──
{
  const h = await freshHost()
  const SUB = '/api/model-picker/subagent'
  const rNull = await call(h.routes, SUB, { method: 'POST', url: SUB + '?sessionId=s', body: 'null' })
  eq('POST null JSON → 400', rNull.status, 400)
  const rArr = await call(h.routes, SUB, { method: 'POST', url: SUB + '?sessionId=s', body: '[]' })
  eq('POST array JSON → 400', rArr.status, 400)
  const rBadType = await call(h.routes, SUB, { method: 'POST', url: SUB + '?sessionId=s', body: JSON.stringify({ provider: 123, model: 'm' }) })
  eq('POST non-string provider → 400', rBadType.status, 400)
  const rBadEffort = await call(h.routes, SUB, { method: 'POST', url: SUB + '?sessionId=s', body: JSON.stringify({ provider: 'p', model: 'm', reasoningEffort: 99 }) })
  eq('POST non-string reasoningEffort → 400', rBadEffort.status, 400)

  // Split a multi-byte UTF-8 sequence across two chunks
  const raw = Buffer.from(JSON.stringify({ provider: 'deepseek', model: '模型-α' }), 'utf8')
  const mid = raw.indexOf(0xe6) + 1 // split right inside the 3-byte UTF-8 char '模'
  const rSplit = await call(h.routes, SUB, { method: 'POST', url: SUB + '?sessionId=utf8', chunks: [raw.subarray(0, mid), raw.subarray(mid)] })
  eq('split UTF-8 POST → 200', rSplit.status, 200)
  const rGet = await call(h.routes, SUB, { method: 'GET', url: SUB + '?sessionId=utf8' })
  eq('split UTF-8 decoded cleanly', rGet.json?.route?.model, '模型-α')
}

// ── Group 12: dispose() invalidates an in-flight collectFacts so stale data is not written ──
{
  const h = await freshHost({ slowModelsMs: 120 })
  const MODELS = '/api/model-picker/models'
  // Trigger an in-flight collect
  const handler = h.routes.get(MODELS)
  handler(mockReq({ url: MODELS }), mockRes())
  await tick(20)
  // Dispose mid-flight
  h.host.dispose()
  await tick(160)
  // After the old collect settles, a fresh request with a failing llm must NOT see the stale cached payload
  let threw = false
  const origList = h.llm.listProviders
  h.llm.listProviders = () => { threw = true; throw new Error('down') }
  const afterDispose = await call(h.routes, MODELS, { url: MODELS, wait: 40 })
  h.llm.listProviders = origList
  ok('stale in-flight collect did not repopulate cache after dispose', afterDispose.status === 503 && threw, `status=${afterDispose.status} threw=${threw}`)
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) { console.log('FAILURES:\n - ' + failures.join('\n - ')); process.exit(1) }
