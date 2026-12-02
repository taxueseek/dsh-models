# Changelog

## 0.1.7 — 2026-12-02

适配最新宿主 DSH `0.2.3-alpha.3`（React 19 客户端运行时 + 新版 `agent/created` 子代理模型选择契约），经 `/plugin-fast-adapt` 编排体检 100/100 满分，并修复多项宿主与客户端 Bug 及渲染性能瓶颈。

### 适配 DSH 0.2.3-alpha.3
- **React 19 客户端契约**：`peerDependencies.react` 升级至 `^19.3.1`，对齐官方 `v0.2.3-alpha.2/react-19-client-runtime` 升级指南。
- **准入账本覆盖**：`dsh.compatibility.dsh` 与 `dsh.compatibility.dshReleases` 覆盖 `0.2.3-alpha.3`。
- **子代理模型路由迁移至 `agent/created` + `agent.model.select()`**：DSH 0.2.3+ 已禁止在废弃的 `agent/request` waterfall 中篡改 `provider` / `model` / `reasoningEffort`（宿主会直接抛错）。改在 `agent/created` 阶段通过 `agent.model.select()` 写入持久选择，兼容冷恢复（读取 `session.header.delegationDepth`），并沿 `session.header.parentSession` 向上追溯父会话与多层嵌套子代理的路由配置。

### Bug 修复
- **宿主 `dispose()` 与在途采集竞态**：引入 `generation` 代际号，`dispose()` 后递增代际，防止热重载前在途的 `collectFacts` resolve 后重新写脏 `cache` 与 `facts`；同时对超时定时器调用 `unref()`。
- **子代理接口输入校验与 UTF-8 跨块解码**：`POST /api/model-picker/subagent` 改为 `Buffer.concat` 拼接后再解码 UTF-8，修复多字节字符跨块拆分乱码；补齐 `null`、数组与非字符串字段校验（返回 400 而非 500 或脏入表）。
- **会话切换子代理状态残留**：切换 `sessionId` 时重置 `subagentRoute`，避免从已配置路由的会话切换到未配置会话时按钮仍高亮旧会话路由。
- **Escape 清空搜索瞬时还原**：`useSearchField` 在清空至空串时立即同步提交 `committed = ''`，无需等待 80ms 防抖，同时消除弹窗关闭 80ms 后的幽灵渲染。
- **搜索支持 `model.id` 匹配**：当模型展示名与 ID 不一致时，输入 `model.id` 片段也能命中。

### 性能优化
- **列表窗口与吸顶索引二分查找**：`listWindow` 与 `spyAt` 从 O(N) 线性扫描升级为 O(log N) 二分查找；`pinnedHeader` 直接 O(1) 读取 `runOfGid.get(floorGroup)?.hasHeader`，消除每帧 `.slice().some()` 分配。
- **预建小写搜索索引**：`mergeProviders` 与 `SubagentPopup` 预计算 `idLower` / `nameLower` / `mNameLower` / `mIdLower` / `mDescLower`，按键过滤零 `.toLowerCase()` 临时字符串分配。
- **`toggleFavorite` 引用稳定化**：改用函数式 `setFavorites((prev) => ...)`（空依赖数组），点星标不再触发视口内全部 `ModelRow` 重渲染。
- **关闭态零布局构造成本**：`openKind !== 'model'` 时跳过 `groupRuns` 与 `pinnedHeader` 构造；`useLayoutEffect` 仅在弹窗打开且 `scrollTop` 确实变化时更新。
- **O(1) 模型索引与宿主 JSON 预序列化**：客户端预建 `modelByKey` 供 `currentChoice` 与 `recentRows` O(1) 查找；宿主 `GET /api/model-picker/models` 缓存预序列化 JSON，热路径零 `JSON.stringify` 开销。

## 0.1.6 — 2026-11-06

适配最新宿主 DSH 0.2.2-rc.1，经 `/plugin-fast-adapt` 编排体检与四维架构审核（体检总分 100/100 满分，常设防御性规则 100/100 零缺陷），并优化渲染性能与键盘交互体验。

### 适配与架构（plugin-fast-adapt 100 分满分）
- **设置座位修正**：设置卡片从已无消费方的 `web-ui.plugin.item` 改注册为独立 `settings.section`（0.2.2-rc.1 宿主设置壳实际渲染的座位，由 `@deepseek-ai/dsh-client-ui-settings` 声明）。`web-ui.plugin.item` 在当前宿主全树零命中，`settings.plugin.item` 自 alpha.2 移除；旧注册名不会报错但卡片永远不显示。不带 `locale` 字段，避免未注册命名空间导致整卡隐形。
- **准入账本覆盖**：更新 `package.json` 中的 `dsh.compatibility.dsh` 与 `dshReleases`，正式支持 `0.2.2-rc.1`。
- **生命周期单例防残留**：入口补齐 `export function dispose()` 并在 `ctx.on('dispose', ...)` 中绑定清理契约，在热重载或重新激活时彻底重置 `cache`、`cacheRefreshing`、`facts`、`subagentRoutes`，消除单例泄漏隐患。
- **Typecheck 门禁补全**：`package.json` 补充 `typecheck` 脚本（执行语法与类型预检），冒烟与类型检查双绿。

### 性能优化
- **整体渲染耗时下降 21.8%**：在 19 个提供商 / 280 个模型基准下，完整交互会话的总渲染时间从 80.6ms 下降至 63.0ms。
- **列表滚动体验提速 60%+**：
  - `buildListLayout` 预建 `headerByGid` 索引字典与轻量 `headers` 数组；
  - `scrollToFloor(id)` 与 `pinnedHeader` 从 O(N) 线性遍历重构为 O(1) 字典查找，滚动吸顶定位零 DOM 冗余扫描；
  - `spyAt` 从全量条目遍历改为只扫描分组标题。
- **搜索扁平流优化**：重构 `searchAll`，替换掉高频短语创建中间数组的 `flatMap`，降低 GC 垃圾回收压力。

### 交互体验提升
- **分层 Escape 退出交互**：当搜索框中有文本时，按 `Escape` 优先清空搜索框并瞬时还原完整模型列表；当搜索框为空时，再次按 `Escape` 关闭选择器弹窗。
- **子代理弹窗同步优化**：`SubagentPopup` 同步引入分层 Escape 交互与更平滑的光标跟随。

## 0.1.5 — 2026-10-21

The external dependency is gone, and with it the largest recurring cost this
plugin had. Every number below was measured on this machine against the live
host (`dsh web` on 0.2.1-rc.2, 26 providers) or in the real-browser bench
(Chromium, `flushSync` timing, 19 providers / 276 models).

### Removed: the `dim` bridge

The host used to spawn the `dim` CLI twice per refresh to decorate rows with
prices and to list "new models". Measured before removal:

- **2 child processes, every 10 minutes**: `model list` 0.54s / 1.35MB and
  `provider list` 0.76s / 10.25MB (1.3s wall, ~1.8s of CPU per refresh). A page
  that stays open all day asks for a refresh 144 times: ~2 minutes of wall time
  and ~4 minutes of child CPU, plus 1.7GB of JSON over the pipe.
- **37ms of synchronous `JSON.parse` on the host's event loop** per refresh for
  the 10MB dump — a stall in every SSE stream the GUI was rendering.
- **What it bought was not on screen.** `price` covered 47 of 414 rows (11%),
  `maxOut` 121, `released` 41 — and the browser half never rendered any of the
  three (`ModelFacts` reads `contextWindow` and `input` only). The 56
  "discovered" rows came from heuristic provider joins: 6 of the 11 matched
  providers matched by name/overlap rather than id (`workbuddy` ← DimAgent
  OAuth, `xiaomi` ← xiaomi-mimo, …), i.e. rows that route to a provider that
  does not serve them.
- **The cold path paid for it.** First payload after a restart took 3.60s
  (503 at 0.11s, then the browser's 700/1400/2100ms retry chain), 1.3s of which
  was the subprocess.

Facts now come from the Host's own `llm` service only (`listModels` +
`resolveModelInfo`), which covers every row the catalog serves: **414/414 rows**
carry a context window and input modalities on the live host. No subprocess, no
`~/.local/bin/dim` path pin, no 20s timeout, no 64MB stdout buffer, no discovery
rows pointing at the wrong provider.

### Performance

- **Steady-state rebuild 0.16 → 0.11s of host CPU**, and the payload **69.3KB →
  51.3KB** (-26%): the three never-rendered fields are gone. Per row, 167 → 134
  bytes.
- **Facts are memoized per route across rebuilds.** `resolveModelInfo` is the
  expensive half of a collect; context windows and modalities are static per
  model, so a rebuild now lists models and reuses what it already knows. A
  resolver miss is still retried (it is not frozen into the cache), and entries
  for routes the host dropped are pruned.
- **Bounded cold start.** A cold cache now waits up to 3s for the collect
  already in flight instead of answering 503 immediately and leaving the
  browser to retry. Measured across restarts: first payload **3.60s → 2.5–3.3s**,
  and the browser's own worst case (four retries at 700/1400/2100ms = 4.2s)
  drops to one retry after 500ms, because the retry schedule no longer has to
  be sized for a subprocess. The remaining spread is the providers' own model
  listings, not this plugin; a still-slow catalog gets the same fast 503.
- **The client repairs a payload that predates a provider.** A collect that runs
  while a remote provider is still initializing skips it (measured: 6 of 21
  providers missing from a boot-time pass; one provider answering with zero
  models). The payload now carries per-provider model counts; when the catalog
  shows a provider the facts did not see, the picker refetches once (throttled
  to one attempt per 10s) instead of leaving that provider badge-less for the
  session. Partial payloads are also kept for 15s, not 5 minutes.
- **Facts refresh after five minutes instead of never.** The memo used to pin
  the first response for the life of the page, so the settings card was a
  snapshot of the mount.

### Fixed

- **The subagent popup closed on its own controls.** Its outside-click guard
  watched the list element only, so a mousedown in the search box closed the
  popup, and a mousedown on 「inherit main model」 unmounted the button before
  its click could fire — that action was unreachable with a mouse. The guard now
  watches the whole menu (verified in jsdom: search box, inherit button, and a
  genuine outside click).
- **Every arrow-key press forced a layout read.** The cursor path computed the
  target offset from the layout and then queried the DOM and called
  `scrollIntoView` — on a windowed list the row may not even be mounted, and the
  call could scroll the page as well as the list. Both pickers now move the
  cursor from layout offsets alone.
- **The scroll handler walked the item list twice per frame** to compare the old
  and new window. It now compares against the published window, one pass.
- **The subagent route buffered an unbounded body.** Capped at 64KB; a larger
  request is answered 413 without accumulating it.

### Tests

- `scripts/host-route.mjs`: 50 → 64. Adds the cold-start contract (first request
  is already 200; a slow service still gets a bounded 503), the per-route facts
  memo (a second collect resolves only the miss), partial-payload marking, the
  provider-count list, and the 413 body cap. The suite no longer touches a
  subprocess or the network: **19.6s → 0.9s of CPU across both suites, 13.4s → 8.0s wall**, and it
  is deterministic instead of depending on whether `dim` is installed.
- `scripts/interaction.mjs`: 42 → 59. Adds the subagent popup's three mousedown
  paths (search box, inherit button, outside click), a settings-card section
  (catalog list, hide/restore round trip through the preference store), and
  replaces the `dim` tag assertion with an invariant that the bridge stays gone
  (no `dimtag`, no `child_process` in the host half). The debounce-sized waits
  are now 150ms instead of 360/400ms, matching the 80ms debounce they cover.
- `scripts/perf.mjs` / `scripts/browser/bench.html`: the `dim` discovery fixture
  is gone; the bench times the open without the three 10ms sleeps that used to
  be counted as render work (real numbers: **open 1.2ms median, reopen 1.4ms,
  arrow 1.6–4.0ms, 331 DOM nodes, 0 long tasks** — all inside the noise band
  before and after, so the client work here is correctness, not speed).

## 0.1.4 — 2026-10-17

Two measured wins, both against the live host on this machine. The picker's
cost was dominated by one thing: mounting every row of a 310-row catalog on
every open (measured live: 55.3ms median, 5500 DOM nodes — the most frequent
interaction in daily use). The host's background cost was dominated by
another: re-running both `dim` subcommands (a ~10MB JSON dump) every 60
seconds for a catalog that turns over on the scale of days.

### Performance

- **The model list is virtualized.** The popup now mounts only the rows around
  the viewport (~13 of 310 live) and pads the rest with two spacer divs, so
  total height, scrollbar length and every offset stay exact. Heights are not
  measured — `.dsh-mp2-option` is a nowrap one/two-line row, so its height is a
  pure function of whether it shows a description (probed in Chromium against
  the live DOM: 38 / 50px; headers 30px; the empty-group note 40px), which also
  keeps the scroll math free of re-layout. The section label of the group the
  list is standing in is pinned by a synthetic twin once its real header
  scrolls out of the window (the real headers stay `position:sticky` as ever).
  Measured live in the running web GUI (same methodology, same machine):
  **open 58.7 → 23.5ms median** (min 50.5 → 22.6, the remainder is the frame
  floor), **310 → 13 rows mounted**, **5506 → 1170 DOM nodes**. Measured in the
  real-browser bench (276-row directory): cumulative React render across a
  full interaction session **243.2 → 65.1ms**, DOM nodes **5157 → 348**. The
  subagent popup windows the same catalog. Lists below 60 items (and jsdom,
  whose clientHeight is 0) still mount whole, so nothing about small lists
  changed.
- **The keyboard cursor scrolls the window, not the DOM.** `ensureRowVisible`
  computes the target offset from the layout and publishes it in the same
  commit as the cursor move, so the cursor row is mounted immediately —
  `scrollIntoView` cannot work on a row that is not mounted, which is the whole
  point of windowing.
- **The elevator reads no DOM.** Floors come from the layout's precomputed
  offsets instead of `offsetTop` per scroll tick; the spy and the floor jumps
  use the same table.
- **`dim` refreshes every 10 minutes, not every 60 seconds.** dim's catalog is
  a model database that turns over on the scale of days; the 60s re-ran both
  subcommands (the `provider list` dump alone is ~10MB of JSON, ~1s of CPU) on
  every catalog refresh for freshness nobody could perceive. New-model
  discovery now surfaces a model within a coffee break instead of a minute,
  and a long-running host stops paying ~1.5s of CPU per minute (plus the
  transient ~40MB of JSON parsing) for a page that may not be open.

### Fixed

- **`readPrefsLocal` was the one unguarded `localStorage` read.** Every other
  storage reader in the file degrades to defaults when storage refuses
  (private mode, quota); this one threw, taking the picker and the settings
  card down with it. Wrapped like the rest.
- **Zero-debounce search boxes committed through an effect**, costing one
  extra render per keystroke (settings card, subagent popup). The commit now
  happens in the change handler itself.
- **`reasoning.efforts` was assumed to exist** in the effort label and the
  effort choices; a model carrying reasoning without the array took the popup
  down. Guarded like the other optional reads.

### Tests

- `scripts/interaction.mjs`: 30 → 42. Adds a virtual-list section that mounts
  a 288-model directory, stubs the list's viewport to a real 320px, and drives
  the paths windowing changes: window size vs the full list, spacer math at
  depth, the pinned section label, the elevator highlight, cursor-follow
  across 30 arrow-downs and `End`, search over the windowed list, and the
  subagent popup's window.
- `scripts/perf.mjs`: `MP_VIRTUAL=1` stubs the viewport so the windowed path
  runs under jsdom for local comparison.

## 0.1.3 — 2026-10-17

Correctness and latency pass. Driven by measurement against the live host, not
by inspection: every number below came off this machine's real
`/api/model-picker/models` payload, a real Chromium run of the shipped
`lib/client.js`, or both.

### Fixed

- **The context-window badge never rendered.** `collect()` called
  `llm.resolveModel()`, which the Host `llm` service does not expose — that
  method lives on adapters. Every call threw, the per-model `catch` swallowed
  it, and each row came back without `contextWindow`: measured **0 of 252 rows**
  on the live host, with nothing logged anywhere. The service method is
  `resolveModelInfo`; the code now prefers it, falls back to `resolveModel`, and
  copes with neither being present. Measured after: **255 of 255 rows**.
- **`dim` left a copy of your provider credentials in `/tmp` on every unclean
  shutdown.** `runDim()` built a temp directory with `mkdtempSync` and
  redirected the child's stdout into it, because Node's default 1MB
  `maxBuffer` cannot hold `dim provider list --json` (~10MB). When the host was
  killed before the callback ran its `finally`, the directory survived — four
  such directories were found, ~40MB, each holding a full 10MB `out.json`
  including every provider's `apiKey.preview`. Raising `maxBuffer` to 64MB lets
  the stdout come back through the pipe, so the whole temp-file path is gone: no
  disk round trip, and nothing to strand.
- **The provider group headers did not stick.** `.dsh-mp2-groupHeader` had
  `position:relative` where the upstream CSS had `sticky`, so headings scrolled
  away instead of pinning — while the comment beside it still claimed they were
  "pinned to the top". Restored (verified in Chromium: header `top` tracks the
  list's top edge while scrolling).
- **The `dim` tag rendered in the wrong colour.** `--dsh-alias-brand-primary`
  was a typo for `--dsw-alias-brand-primary`, the only occurrence of that
  prefix in the file.
- **A stored subagent route never came back after a restart.** The host holds
  routes in memory, so a restart emptied them while `localStorage` still held
  the user's choice — and the localStorage copy was written but never read
  (`readSubagentRoute` was dead code). The picker now adopts the stored route
  when the host answers null, pushes it back, and **drops** it instead when the
  provider or model no longer exists (an unknown route makes the host reject
  every subagent request with "no adapter registered for provider"). A route the
  user cleared stays cleared.
- **The check-mark column was reserved on every row.** An unselected row left an
  empty 18px slot. The upstream rule that collapses it had been dropped.
- **Filtering ran during IME composition.** Chinese/Japanese/Korean input fires
  `onChange` for every keystroke of an in-progress word, so the list filtered on
  text the user had not finished typing — showing "no matching models" mid-word.
  All three search boxes now hold the filter until `compositionend` while the
  input keeps showing what was typed. Verified in Chromium with real composition
  events.
- **`dim` failures were completely silent.** ENOENT, a 20s timeout, the
  buffer cap and a JSON shape change all collapsed into one `dimFailedAt` with
  no log and no UI signal — the same invisibility that let the `resolveModel`
  bug live. The reason is now warned once per failure window and published on
  the facts payload as `dim: { ok, error }`.

### Performance

- **Search results now appear ~3× sooner.** The 300ms debounce bought roughly
  12ms of saved render across a seven-key word (the filter itself measures
  0.1ms over 276 models; the worst case, one character matching all 276 rows,
  renders in 17ms) while leaving the list stale for **210–230ms after the last
  keystroke**. At 80ms it still coalesces fast typing but lands within the gap
  between keystrokes.
- **The store subscription is no longer rebuilt on every render.** Inline
  arrow arguments to `useSyncExternalStore` made React tear down and re-establish
  the subscription each render — measured **56 subscribe / 55 unsubscribe pairs**
  in Chromium for one page's worth of interaction. Beyond the churn, each
  unsub/resub window is a gap where a store notification is dropped. Measured
  after: **1 / 0**.
- **The catalog no longer reloads on every render.** The seat rebuilds `load`
  inside `inject()`, so keying the effect on it re-fired the load on every
  render — measured 1 load at mount becoming 6 after five renders, and every
  keystroke, arrow press and scroll tick re-renders the picker.
- **`dim` is invoked once per candidate, not twice.** A deterministic failure
  (buffer cap, timeout, non-zero exit) now stops the candidate walk instead of
  repeating it against the second binary, which had doubled the 20s ceiling and
  pushed the total past the 30s collect deadline.
- **The pinned `dim` path is tried first again.** `execFile('dim')` resolves
  through the host's PATH, and this machine's PATH puts several third-party
  agent bin directories ahead of `~/.local/bin` — a same-named binary in any of
  them could have supplied the whole catalog silently.

### Tests

- `scripts/host-route.mjs`: 32 → 50. Adds the four model-info service shapes
  (infoOnly / modelOnly / both / neither), asserts the wider `resolveModelInfo`
  window wins when both exist, that no `dsh-models-dim-*` directory appears in
  `tmpdir()` across a collect, and that rows still build with no resolver at all.
- `scripts/interaction.mjs`: 12 → 30. Adds the IME guard, the subagent restore
  path (adopt, host-wins, dead-route drop, cleared-stays-cleared), and source
  invariants for the three CSS regressions and the memoized subscription.
- `scripts/perf.mjs`, `scripts/render-count.mjs`: new harnesses that time the
  browser half over a directory shaped like the live one (19–20 providers,
  ~280 models) and count commits / subscriptions per interaction.

## 0.1.2 — 2026-10-16

Tests + non-blocking cold start (the two things worth absorbing from the
upstream project's engineering practice; upstream has no superior render or
collect technique to copy — this fork's memo path and 60s TTL already match or
beat it):

- **Test: `scripts/host-route.mjs`** — pure-Node suite that drives the real
  route handlers with stub `llm`/`webServer`/`sessions`/`dispatch`. Covers the
  facts cache (cold 503 → warm 200, stale-while-revalidate, failure backoff),
  the `sendJson` double-response guard, the subagent route (GET/POST/DELETE +
  validation + 405), the `agent/request` override, and `session/disposed`
  cleanup. `npm test` runs it.
- **Test: `scripts/interaction.mjs`** — renders the registered `ModelPicker`
  into jsdom with a matched react-dom 18 pair and drives open/search/favorite/
  arrow/scroll/effort. Guards the `onListScroll` `event.currentTarget`-in-rAF
  regression (scroll must not throw) and asserts, as a source invariant, that
  `chooseSubagent` calls the module `saveSubagentRoute` (not the `useState`
  setter that used to shadow it). SKIPs cleanly when the harness deps are
  absent, so `npm test` stays green on machines without them.
- **Perf: non-blocking cold start (host)** — `/api/model-picker/models` no
  longer awaits the full catalog build on a cold cache (the old path blocked the
  first request after a restart for up to `COLLECT_TIMEOUT_MS`, 30s). A warm
  cache is served immediately (stale-while-revalidate); a cold cache answers a
  fast 503 while the refresh runs in the background. Measured: cold first
  response 3ms (was ~2–3s+), warms to 200 within ~3s.
- **Fix: client `loadFacts` retries the cold-start 503** — the picker backs off
  and retries the facts fetch a few times on the host's cold-start 503 so badges
  appear as soon as the refresh lands, instead of waiting for a remount; any
  other status (route genuinely absent) still gives up at once.

## 0.1.1 — 2026-10-15

Performance and reliability pass (Plan A):

- **Fix: `/api/model-picker/models` returned HTTP 500 "inactive context"** —
  the facts route read `ctx.llm` from a module-level inject after the fiber
  could unload on a remote-service flap, leaving a zombie route. The route now
  rides a nested `ctx.inject(['llm'], …)` fiber (the dsh-web-all pattern):
  it exists only while `llm` is available, re-registers when it returns, and
  its disposer is collected so an unload never leaves a zombie behind.
- **Fix: collect() failure backoff** — a failed catalog build no longer spawns
  a fresh 30s collect on every request (thundering herd); failures cool down
  for 30s and serve a fast 503 instead.
- **Fix: subagent route leak** — `subagentRoutes` entries are removed when the
  owning session is disposed.
- **Perf: catalog TTL 30s → 60s** — halves the full-catalog rebuild rate
  (every provider × model × remote `resolveModel`).
- **Fix: `usePrefsSync` re-subscribed on every render** — the callback is now
  held in a ref so the PREFS_EVENT/storage listeners bind exactly once.
- **Perf: usage count computed once** — `recordUsage` returns the entry that
  `choose()` mirrors into state instead of incrementing twice.
- **Perf: settings card reuses the picker's memoized facts fetch** — one
  request instead of two concurrent ones.
- **Compat: declare dsh 0.2.1-alpha.3** (the running harness; the previous
  range did not match its prerelease tuple).

### Client render-path pass (measured on 306 rendered rows)

- **Perf: row re-render storm eliminated** — `ModelRow`'s `onChoose`/`onToggle`
  were fresh inline closures each render, defeating its `React.memo`, so every
  picker re-render (scroll spy, arrow cursor, debounced query) re-rendered all
  rows. The callbacks are now stable `useCallback` refs the row invokes with
  `(group, model)`; memo actually bails out. Measured: an arrow-key press went
  from re-rendering all 306 rows to 2 (≈153×); a keystroke-filtered list from
  1124 to 258 row renders; the list mounts once instead of twice.
- **Perf: memoized derived lists** — `grouped`, `flatRows`, and
  `visibleProviders` are now `useMemo`'d (with a stable `EMPTY_ROWS` and the
  active `locale` in the deps), removing the per-frame O(n) rebuild.
- **Fix: scroll-spy threw on every scroll** — `onListScroll` read
  `event.currentTarget` inside a `requestAnimationFrame` callback, where React
  has already nulled it, so the elevator highlight silently failed (and threw).
  The list is now captured synchronously; scrolling lights the correct section
  and re-renders zero rows.
- **Fix: subagent pick never persisted** — the component's `useState` setter
  `setSubagentRoute` shadowed the same-named module function, so
  `chooseSubagent` called the setter (a no-op returning `undefined`) and its
  `.then` threw — the POST to `/api/model-picker/subagent` never fired and the
  popup stayed busy. The module function is renamed `saveSubagentRoute`.
- **Fix: `EffortPopup`'s `React.memo` was a no-op** — it was invoked as a plain
  function (`EffortPopup({…})`) instead of an element (`h(EffortPopup, {…})`),
  bypassing memo entirely. Now mounted as an element.
- **Fix: double response → unhandled rejection** (host) — on a mid-request
  client disconnect `res.end()` throws and the `catch`'s follow-up `sendJson`
  threw again inside the fire-and-forget handler. `sendJson` now early-returns
  when `res.writableEnded || res.headersSent`, retiring that whole class.
- **Refactor: one prefs subscription** — the picker's two `usePrefsSync`
  listeners (prefs + background color) are folded into one.

## 0.1.0 — 2026-10-15

Initial public release as `dsh-models`: a renamed, maintained fork of
[ttmouse/dsh-model-picker](https://github.com/ttmouse/dsh-model-picker)
(v1.18.0 baseline).

What the fork carries over the baseline:

- Three-zone trigger: model picker (search-first) + subagent model override
  + reasoning-effort selector.
- Per-session subagent model routing (`agent/request` waterfall +
  `/api/model-picker/subagent` + localStorage persistence).
- `dim` bridge: price badges (`$in/$out` per million), `maxOut`/`released`
  facts, and new-model discovery rows grouped under real providers.
- Settings-page 「模型选择」 card (under `web-ui.plugin.item`): discovery
  master switch, ignore/restore list, hidden-model management, live linkage
  with the picker.
- Chinese/English UI following the DSH locale, custom picker background
  color, backdrop-filter readability fixes for light/dark themes.
- HTTP routes and `dsh.modelPicker.*` storage keys keep their upstream names
  so existing preferences migrate seamlessly.
