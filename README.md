<div align="center">

[English](README.md) | [简体中文](README.zh.md)

</div>

# dsh-models

<div align="center">
  <img src="intro.png" alt="dsh-models overview: three-zone trigger — reasoning effort, subagent routing, main model picker" width="720" />
</div>

## 实际效果 / Actual UI

**推理层级 / Reasoning Effort**

<div align="center">
  <img src="zone-effort.png" alt="Reasoning effort selector: Off / Low / High / Max" width="720" />
</div>

**子代理路由 / Subagent Routing**

<div align="center">
  <img src="zone-subagent.png" alt="Subagent model picker: per-session model override" width="720" />
</div>

**主模型选择 / Main Model Picker**

<div align="center">
  <img src="zone-picker.png" alt="Main model picker: search, provider column, context-window badges" width="720" />
</div>

## In one line

The model menu for the dsh web GUI — pick the model, its effort, and your
subagents' model, all from the composer's model seat.

## What it is

A renamed, maintained fork of
[ttmouse/dsh-model-picker](https://github.com/ttmouse/dsh-model-picker)
(v1.18.0 baseline). The upstream picker replaces the composer's model seat
with a search-first popup; this fork keeps that and adds the pieces a
multi-model daily driver needs.

A **three-zone trigger button** splits three concerns into three popups:

| Zone | Click | Popup content |
|------|-------|---------------|
| **Left** (model name) | Opens the model picker | Search box (auto-focused), provider column, model list with context-window and vision badges |
| **Middle** (subagent icon) | Opens the subagent picker | Per-session model override for subagents (depth ≥ 1) |
| **Right** (effort) | Opens the effort picker | Available reasoning-effort levels |

Plus a settings-page 「模型选择」 card: picker background color and
hidden-model management — linked live with the picker.

## Fork attribution

Upstream: [ttmouse/dsh-model-picker](https://github.com/ttmouse/dsh-model-picker)
(MIT). This repo renames the package to `dsh-models` and maintains the
enhanced build (subagent routing, runtime model facts, settings card, zh/en
locale, custom background color, theme readability fixes). Routes
(`/api/model-picker/…`) and `dsh.modelPicker.*` storage keys keep their
upstream names so existing preferences migrate seamlessly.

## Install

Requires harness ≥ 0.2.0-rc.1 (verified on 0.2.0-rc.2; also running on
0.2.1-alpha.3).

```sh
curl -fsSL https://raw.githubusercontent.com/taxueseek/dsh-models/main/install.sh | sh
# restart dsh web
```

Manual equivalent:

```sh
dsh plugin --profile web add git+https://github.com/taxueseek/dsh-models.git
# restart dsh web
```

> The npm package named `dsh-models` is an unrelated third-party placeholder —
> install only via the script or the git command above.

## Compatibility

| dsh-models | Harness | Notes |
| --- | --- | --- |
| 0.1.7 | **0.2.3-alpha.3 (current, running)** | React 19 peer (`^19.3.1`), `agent/created` + `agent.model.select()` subagent routing, binary-search windowing & pre-indexed search. |
| 0.1.6 | 0.2.2-rc.1 | Settings card registers as its own `settings.section`; facts come from the Host `llm` service only. |
| 0.1.5 | 0.2.1-rc.2 | Facts come from the Host `llm` service only; no subprocess, no external CLI. |
| 0.1.4 | 0.2.1-alpha.3 | Virtualized model list + dim refresh throttle; seat and route surfaces unchanged. |
| 0.1.0 | 0.2.0-rc.2 (measured) | Code-identical to the enhanced build running in production; client resolves against the official 0.2.0 slot roster. |

Requires Node.js ≥ 22.19 (the floor the picker is developed and tested on).

What was checked on 0.2.2-rc.1 (this code):

- **Surfaces that resolve**: `conversation.input.model` (the composer model seat)
  and `settings.section` (the settings shell's own page seat, declared in
  `@deepseek-ai/dsh-client-ui-settings`). Every icon used exists in the
  official browser roster.
- **Seats that no longer exist are not used**: `web-ui.plugin.item` has no
  consumer anywhere in the shipped host (the `dsh-web-settings` package is
  gone), and `settings.plugin.item` was removed in alpha.2. The settings card
  therefore registers as a standalone `settings.section` with no `locale`
  field — a localized section entry resolves its locale namespace, and ours is
  not a registered family locale, so the card would render invisible.
- **Server settings channel is dead on current hosts** (`scope.set()`
  resolves false), so card preferences live in `localStorage`
  (`dsh.modelPicker.*` + cross-tab event) instead of `webUiSettings`.

## Configuration

No host-side config knobs yet — the bundle entry carries no `config` block.
User preferences (hidden models, background color, per-session subagent
routes) are managed from the settings-page card and the picker itself.

## Model facts

The catalog the picker reads carries id / name / description / reasoning only.
The host half republishes the context window and input modalities from the
Host's own `llm` service (`listModels` + `resolveModelInfo`) at
`/api/model-picker/models`, so each row badges itself without a round trip per
model. Facts are memoized per route across rebuilds, and a rebuild marks itself
partial when a provider was not ready — the browser half then asks again
instead of showing that provider without badges for the session.

There is no external process and no optional CLI to install: the picker's
facts are entirely a view of the host it runs in.

Earlier versions also spawned the `dim` CLI twice per refresh to decorate rows
with prices and to surface a "new model" list. Measured on this machine, that
cost 2 child processes, 1.3 s of wall time (~1.8 s of CPU) and 11.6 MB of JSON per refresh — with a
37 ms synchronous `JSON.parse` on the host's event loop — to publish a price
field no surface rendered and discovery rows whose provider joins were fuzzy
enough to route models to the wrong provider.

## Tests & performance

- **`npm test`** — two pure-Node suites: `scripts/host-route.mjs` drives the
  real route handlers (facts cache, subagent route, error guards),
  `scripts/interaction.mjs` renders the picker in jsdom and drives
  open/search/favorite/effort/virtual-window/settings-card — 123 checks total.
  They SKIP
  cleanly when the harness peer deps are absent, and they never touch the
  network or a subprocess, so the suite is deterministic and stays green on any
  machine (measured: 19.6 s → 0.9 s of CPU after the `dim` bridge left).
- **Bounded cold start** — a cold `/api/model-picker/models` cache waits up to
  3 s for the collect already in flight, so the first open after a restart
  usually gets facts in the same request (measured first payload 3.60 s →
  2.5–3.3 s); only a slower catalog falls back to the fast 503 the browser
  retries once. Warm caches are served stale-while-revalidate.
- **Virtualized list** — the popup mounts only the rows around the viewport
  (~13 of 310 live) and pads the remainder with two spacer divs, so total
  height, the scrollbar and every offset stay exact; the section label of the
  group the list stands in is pinned by a synthetic twin once its real header
  leaves the window. Measured live in the running web GUI: **open 58.7 → 23.5
  ms median, 310 → 13 rows mounted, 5506 → 1170 DOM nodes**; in the real-
  browser bench, cumulative React render across a full interaction session
  **243 → 65 ms**. Row heights follow whether a row shows its description line
  (38/50 px), so the scroll math never re-lays-out. Full details in the
  [CHANGELOG](CHANGELOG.md).
