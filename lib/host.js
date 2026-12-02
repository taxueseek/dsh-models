// Host half of dsh-models.
//
// A renamed, maintained fork of ttmouse/dsh-model-picker (v1.18.0 baseline)
// with:
// 1. Subagent model routing — per-session subagent model override
// 2. Custom background color — user-configurable picker background
// 3. Model facts — context window / input modalities from the Host `llm`
// 4. Settings-page card — hidden-model management
//
// HTTP routes (/api/model-picker/…) and localStorage keys (dsh.modelPicker.*)
// intentionally keep their upstream names so existing user preferences
// (favorites, hidden models, subagent routes) carry over seamlessly.
//
// The subagent routing works by registering an `agent/request` waterfall
// listener that overrides the model for any subagent (depth >= 1) when
// the user has configured a subagent model for the session.
//
// Facts come from the Host's own `llm` service only. An earlier version also
// spawned the `dim` CLI twice per refresh to decorate rows with prices and to
// surface models the catalog did not list. Measured on this machine, that cost
// 1.3s of child CPU and 11.6MB of JSON — 37ms of it a synchronous parse on the
// host's event loop — every ten minutes, to add a price field no surface ever
// rendered, and discovery rows whose provider joins were fuzzy enough to route
// models to the wrong provider. The external process is gone; facts now come
// from resolveModelInfo, which covers every row the catalog serves.

export const name = 'dsh-models'

// `llm` is deliberately NOT in the module-level inject: it is a remote
// service (Typert) whose availability can flap when the host peer
// reconnects. A module-level inject would take the whole plugin — including
// the llm-free subagent routing — down with it, and a route handler that
// reads `ctx.llm` after the fiber unloads throws "inactive context" on every
// request. The models route instead rides a nested inject fiber below, so it
// exists only while `llm` is available and re-registers when it returns.
export const inject = ['webServer', 'sessions']

const CACHE_MS = 60_000
const COLLECT_BACKOFF_MS = 30_000
const COLLECT_TIMEOUT_MS = 30_000
// The first request after a restart waits this long for the collect already in
// flight before answering 503. Without a subprocess, a collect is a pass over
// the catalog plus whatever the providers' own listings cost — measured 2.5s at
// boot (against 3.6s with the dim bridge) and 0.11s of host CPU once the
// per-route facts cache is warm. Covering the boot-time cost means the first
// open gets facts in one request instead of spending up to 4.2s in the
// browser's retry chain. The wait is bounded, so a slower `llm` service still
// gets the fast 503 rather than a hanging request.
const COLD_WAIT_MS = 3000
// A collect can come back partial: a remote provider that is still
// initializing throws from listModels and is skipped (the same rule upstream
// uses). Such a payload is served — the providers that answered are real — but
// it is re-built soon after instead of being trusted for the full TTL, because
// the provider that was missing at boot is exactly the one the next attempt
// finds. Measured at boot: 6 of 21 providers missing from the first pass.
const PARTIAL_TTL_MS = 5_000
// A subagent route is a few dozen bytes of JSON. The route is loopback-only,
// but an unbounded `body += chunk` loop is still an unbounded allocation.
const MAX_BODY_BYTES = 64 * 1024

const ROUTE = '/api/model-picker/models'
const SUBAGENT_ROUTE = '/api/model-picker/subagent'

let cache = { at: 0, value: null, json: null }
let cacheRefreshing = null
let cacheFailedAt = 0
let generation = 0

// Per-route model facts, kept across collects. resolveModelInfo is the expensive
// half of a collect (one call per model: 414 measured on this machine, ~160ms
// together); context window and input modalities are static per model, so a
// steady-state collect only has to list models, not resolve them again. Entries
// for routes the host no longer serves are dropped at the end of every collect,
// so the map cannot grow across a long-lived session.
const facts = new Map()

// ─── Subagent model routing ───
// Per-session subagent model override: sessionId -> { provider, model, reasoningEffort? }
const subagentRoutes = new Map()

/**
 * Build the facts payload from the Host `llm` service: one row per catalog model
 * that carries a context window or input modalities, keyed by provider + id.
 *
 * `llm.listProviders` / `listModels` are the live catalog (what the provider
 * actually serves), and `resolveModelInfo` supplies the metadata the browser
 * half otherwise cannot see. Resolution is memoized per route across collects,
 * so a refresh costs one pass over the model ids, not one remote read per
 * model. Everything the old dim bridge added beyond this (prices, output caps,
 * release dates) was published but never rendered, so it is gone.
 */
export async function collectFacts(llm, expectedGen = generation) {
  const rows = []
  let complete = true
  const allProviders = llm.listProviders()
  // The Host `llm` service exposes resolveModelInfo, not resolveModel: the
  // latter exists only on adapters. Calling the wrong one threw for every
  // model, the surrounding catch swallowed it, and the context-window badge
  // silently rendered nothing (measured 0/252 rows carrying contextWindow).
  // Prefer resolveModelInfo; fall back to resolveModel so a host that ever
  // ships the other spelling (or a test double) still resolves.
  const resolveInfo = typeof llm.resolveModelInfo === 'function'
    ? (provider, id) => llm.resolveModelInfo(provider, id)
    : typeof llm.resolveModel === 'function'
      ? (provider, id) => llm.resolveModel(provider, id)
      : null
  const providerResults = await Promise.all(allProviders.map(async (provider) => {
    let listed
    try {
      listed = await llm.listModels(provider.id)
    } catch {
      return null
    }
    return { provider, models: listed ?? [] }
  }))
  const live = new Set()
  for (const result of providerResults) {
    if (result === null) { complete = false; continue }
    const { provider, models } = result
    const infos = await Promise.all(models.map(async (model) => {
      const key = provider.id + '\u0000' + model.id
      live.add(key)
      const known = facts.get(key)
      if (known !== undefined) return known
      if (resolveInfo === null) return undefined
      try {
        const info = await resolveInfo(provider.id, model.id)
        const entry = {
          ...(info?.context?.contextWindow === undefined ? {} : { contextWindow: info.context.contextWindow }),
          ...(Array.isArray(info?.inputModalities) ? { input: [...info.inputModalities] } : {}),
        }
        // Memoize only a hit: a miss (an adapter that answers `undefined` today)
        // must be retried next collect rather than frozen into the cache.
        if (expectedGen === generation && (entry.contextWindow !== undefined || entry.input !== undefined)) facts.set(key, entry)
        return entry
      } catch {
        return undefined
      }
    }))
    for (let index = 0; index < models.length; index++) {
      const model = models[index]
      const info = infos[index]
      const contextWindow = info?.contextWindow
      const modalities = info?.input ?? model.inputModalities
      if (contextWindow === undefined && !Array.isArray(modalities)) continue
      rows.push({
        provider: provider.id,
        id: model.id,
        ...(typeof model.name === 'string' && model.name.length > 0 ? { name: model.name } : {}),
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(Array.isArray(modalities) ? { input: [...modalities] } : {}),
      })
    }
  }
  if (expectedGen === generation) {
    for (const key of facts.keys()) if (!live.has(key)) facts.delete(key)
  }
  // `providers` is what this pass actually saw, per provider. A provider that
  // the host's `llm` service had not registered yet at boot is absent, and one
  // whose adapter was not ready answers with no models — both leave the browser
  // half short of rows, so it compares these counts against its own catalog and
  // asks again instead of showing a provider without badges for the session.
  const seen = providerResults
    .filter((result) => result !== null)
    .map((result) => ({ id: result.provider.id, models: result.models.length }))
  return { rows, complete, providers: seen }
}

/** Resolve after `ms`, without holding the process open: the timer is unref'd so
 *  a restart is never delayed by a request that is merely waiting for a cold
 *  catalog. Callers race it against the in-flight collect. */
function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    if (typeof timer.unref === 'function') timer.unref()
  })
}

/**
 * Start a facts rebuild unless one is in flight or the last attempt failed
 * inside the backoff window. Shared by the route (stale-while-revalidate) and
 * the boot-time warm-up, so both obey the same throttle.
 */
function refreshFacts(llm) {
  if (cacheRefreshing !== null || Date.now() - cacheFailedAt < COLLECT_BACKOFF_MS) return
  const gen = generation
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('collect timed out')), COLLECT_TIMEOUT_MS)
    if (typeof timer.unref === 'function') timer.unref()
  })
  timeout.catch(() => { })
  const pending = Promise.race([collectFacts(llm, gen), timeout])
    .then((value) => {
      if (gen !== generation) return
      cache = { at: Date.now(), value, json: JSON.stringify({ ok: true, ...value }) }
      cacheFailedAt = 0
    })
    .catch(() => {
      if (gen !== generation) return
      cacheFailedAt = Date.now()
    })
    .finally(() => {
      clearTimeout(timer)
      if (cacheRefreshing === pending) cacheRefreshing = null
    })
  cacheRefreshing = pending
}

function sendJson(res, status, body) {
  // Guard against a double response. When the client disconnects mid-request
  // res.end() can throw; a follow-up send from a catch block would then throw
  // again inside the fire-and-forget handler and surface as an unhandled
  // rejection. One check retires that whole class for both routes.
  if (res.writableEnded || res.headersSent) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

// ─── Lifecycle cleanup on dispose to prevent singleton state leak across hot reloads ───
export function dispose() {
  generation++
  cache = { at: 0, value: null, json: null }
  cacheRefreshing = null
  cacheFailedAt = 0
  facts.clear()
  subagentRoutes.clear()
}

/**
 * Walk from a subagent's session up through `header.parentSession` to find the
 * nearest configured subagent route. Handles depth 1 children, nested depth 2+
 * grandchildren, and falls back to the agent's own session id if directly bound.
 */
function resolveSubagentRoute(agent, sessions) {
  const session = agent?.session
  if (!session) return null
  const visited = new Set()
  let cursor = session.header?.parentSession
  for (let hops = 0; hops < 16 && typeof cursor === 'string' && cursor.length > 0; hops++) {
    if (visited.has(cursor)) break
    visited.add(cursor)
    const hit = subagentRoutes.get(cursor)
    if (hit !== undefined) return hit
    const parent = typeof sessions?.get === 'function' ? sessions.get(cursor) : undefined
    cursor = parent?.header?.parentSession
  }
  if (typeof session.id === 'string') return subagentRoutes.get(session.id) ?? null
  return null
}

export function apply(ctx) {
  // ─── Model facts API (needs `llm`) ───
  // Rides a nested inject fiber: the route exists only while `llm` is
  // available, and the disposer is collected so an unload never leaves a
  // zombie route behind (a zombie throws "inactive context" on every request
  // once the fiber's store is cleared).
  ctx.inject(['llm'], (scoped) => {
    const llm = scoped.llm
    const disposer = ctx.webServer.register({
      kind: 'exact',
      path: ROUTE,
      handler: (_req, res) => {
        void (async () => {
          try {
            const now = Date.now()
            // Stale-while-revalidate: kick off a background rebuild when the
            // cache is stale or empty. Throttled and backed off inside
            // refreshFacts, so a failing catalog never retries per request.
            const ttl = cache.value !== null && cache.value.complete === false ? PARTIAL_TTL_MS : CACHE_MS
            if (cache.value === null || now - cache.at > ttl) refreshFacts(llm)
            // Never block the response on a FULL catalog build: a warm cache is
            // served immediately (stale-while-revalidate — the refresh above is
            // already in flight). A cold cache waits briefly for that first
            // collect, because it is now a local pass over the catalog (~160ms
            // measured cold, ~5ms warm) rather than a subprocess round trip; the
            // browser half used to poll 503 with backoff for up to 4.2s, which
            // is what kept badges off screen after every restart. The wait is
            // bounded, so a stalled `llm` still gets the fast 503.
            if (cache.value === null && cacheRefreshing !== null) {
              await Promise.race([cacheRefreshing.catch(() => { }), sleep(COLD_WAIT_MS)])
            }
            if (cache.value === null) {
              sendJson(res, 503, { ok: false, error: 'model facts unavailable' })
              return
            }
            sendJson(res, 200, cache.json ?? { ok: true, ...cache.value })
          } catch (error) {
            sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
          }
        })()
      },
    })
    // Deliberately NOT warmed here: a collect run at boot races the remote
    // providers' own initialization, and the provider that is not ready yet is
    // silently skipped — measured 6 of 21 providers missing from a boot-time
    // payload, cached for the whole TTL. The first popup open starts the
    // collect instead, while the user is already looking at the list.
    return () => { disposer() }
  })

  // ─── Subagent model routing API (no `llm` needed) ───
  ctx.effect(() => {
    const disposer = ctx.webServer.register({
      kind: 'exact',
      path: SUBAGENT_ROUTE,
      handler: (req, res) => {
        void (async () => {
          try {
            const url = new URL(req.url, 'http://localhost')
            const sessionId = url.searchParams.get('sessionId')
            if (!sessionId) {
              sendJson(res, 400, { ok: false, error: 'sessionId required' })
              return
            }

            if (req.method === 'GET') {
              const route = subagentRoutes.get(sessionId) ?? null
              sendJson(res, 200, { ok: true, route })
              return
            }

            if (req.method === 'POST') {
              const chunks = []
              let size = 0
              for await (const chunk of req) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
                size += buf.byteLength
                if (size > MAX_BODY_BYTES) {
                  sendJson(res, 413, { ok: false, error: 'body too large' })
                  return
                }
                chunks.push(buf)
              }
              const body = Buffer.concat(chunks).toString('utf8')
              let parsed
              try { parsed = JSON.parse(body) } catch {
                sendJson(res, 400, { ok: false, error: 'invalid JSON' })
                return
              }
              if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                sendJson(res, 400, { ok: false, error: 'JSON object required' })
                return
              }
              const { provider, model, reasoningEffort } = parsed
              if (typeof provider !== 'string' || provider.length === 0 || typeof model !== 'string' || model.length === 0) {
                sendJson(res, 400, { ok: false, error: 'provider and model required' })
                return
              }
              if (reasoningEffort !== undefined && typeof reasoningEffort !== 'string') {
                sendJson(res, 400, { ok: false, error: 'reasoningEffort must be a string' })
                return
              }
              subagentRoutes.set(sessionId, {
                provider,
                model,
                ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
              })
              sendJson(res, 200, { ok: true })
              return
            }

            if (req.method === 'DELETE') {
              subagentRoutes.delete(sessionId)
              sendJson(res, 200, { ok: true })
              return
            }

            sendJson(res, 405, { ok: false, error: 'method not allowed' })
          } catch (error) {
            sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
          }
        })()
      },
    })
    return () => { disposer() }
  }, 'dsh-models-subagent-route')

  // ─── Subagent model routing on agent/created + session cleanup ───
  // DSH 0.2.3+ forbids changing provider/model/reasoningEffort inside the
  // deprecated `agent/request` waterfall (AgentLoop throws if proposedConfig
  // differs from step selection). Selecting via `agent.model.select()` in
  // `agent/created` sets the child's durable model choice before its first
  // step is prepared, and works identically for fresh children and resumed
  // children (whose depth lives in `session.header.delegationDepth`).
  ctx.inject(['sessions'], (scope) => {
    const sessions = scope.sessions
    const disposers = [
      ctx.on('agent/created', ({ agent }) => {
        if (!agent) return
        const depth = Math.max(
          agent.session?.header?.delegationDepth ?? 0,
          agent.options?.subagentDepth ?? 0,
        )
        if (depth < 1) return
        const route = resolveSubagentRoute(agent, sessions)
        if (!route) return
        if (typeof agent.model?.select === 'function') {
          agent.model.select({
            provider: route.provider,
            model: route.model,
            ...(route.reasoningEffort !== undefined ? { reasoningEffort: route.reasoningEffort } : {}),
          })
        }
      }),
      // Sessions that end must not leak their route entry forever.
      ctx.on('session/disposed', (session) => {
        const id = session?.id
        if (typeof id === 'string') subagentRoutes.delete(id)
      }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  })

  // ─── Lifecycle cleanup on dispose to prevent singleton state leak across hot reloads ───
  const lifecycle = { dispose }
  ctx.on('dispose', () => lifecycle.dispose())
}
