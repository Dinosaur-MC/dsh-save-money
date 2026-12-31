# dsh-save-money

**Pause AI requests during peak-price or chosen hours — without killing the task.**

Schedule pause/resume windows for **DeepSeek Harness (DSH)**. Inside a window running tasks are paused (not stopped) and no new model requests are sent; when the window ends everything resumes automatically. Built for peak/off-peak API pricing (e.g. DeepSeek peak hours 09:00–12:00 and 14:00–18:00 Beijing time), time-of-use power, off-peak bandwidth, or any "keep the machine quiet" period.

English | [简体中文](./README.zh.md)

> **Compatibility**: DSH `>=0.2.2-alpha.3` · **Version**: 1.7.0 · **License**: MIT

## Highlights

- **Scheduling that keeps work safe** — multiple pause/resume windows, midnight crossing, per-window weekday filters and IANA timezones. At pause time running tasks are frozen with progress preserved; nothing is interrupted.
- **China statutory holidays built in** — statutory festival dates are computed for 2025–2099 from Chinese lunar dates and the Qingming solar term, and yearly extended days off + adjusted weekend workdays (调休上班日) are synced from official notices. Custom dates always take precedence; a built-in 2025–2027 seed remains as fallback. Beijing public holidays and weekends, including weekend makeup workdays, are off-peak all day.
- **Model-tier control** — two groups, **Official API** (DeepSeek) and **Other API** (all non-official providers), each with **flash / pro / vision** switches. Checked = paused during windows; unchecked = exempt. Models without a tier marker are always exempt.
- **One-click preset, one-shot escape** — add the DeepSeek peak windows (08:58–12:02 and 13:58–18:02, with a 2-minute boundary margin) in one click. **End this save mode** ends only the current window; the persistent Enable switch and future windows are untouched.
- **Optional balance + spend insights** — show your official DeepSeek balance, hover for 10-minute / 1-hour / 24-hour spend, and click for the last-8-hours bar chart. History is persisted per API-key fingerprint; external spend and top-ups are labelled clearly.
- **Lightweight and non-intrusive** — no screen lock, no blocking overlay, manual interaction always works. Every runtime setting is volatile: changes apply live without remounting the plugin, and are persisted in the active DSH profile patch.

## Screenshots

![Save-money settings popover](./screenshot.en.png)

Click the colored status badge in the session header (top right) to open the settings popover. The same settings are also available from **Sidebar → Settings → Save-money**. Before a pause and while paused, a floating banner offers **End this save mode**.

![Balance and spend bar chart](./screenshot-balance.en.png)

With **Show balance** enabled, the official DeepSeek balance appears next to the status badge. Hover it for recent spend details, or click it for the last-8-hours, 10-minute-bar chart. Warning-colored bars mark balance drops without local model activity; top-ups/refunds are hidden from the chart and never stretch the Y axis.

## Quick start

1. Install the plugin (see [Installation](#installation)), then **fully restart DSH** and **hard-refresh the browser** (Ctrl+Shift+R).
2. Click **Save · 🟢 Working** in the session header (top right) — or open **Sidebar → Settings → Save-money**.
3. Click **One-click DeepSeek peak/off-peak savings** to add the two peak windows.
4. Tick **Enable**, adjust windows, model tiers, weekdays or holiday options as needed, and click **Save**.

## Installation

Use `npx @deepseek-ai/dsh ...` from any directory. If you run DSH from source, run `pnpm dsh ...` *inside* the `deepseek-harness` checkout instead (`dsh` is not on PATH there). Replace `web` with your profile name if different.

### From npm (recommended)

```sh
npx @deepseek-ai/dsh plugin --profile web add dsh-save-money
```

Remove it with:

```sh
npx @deepseek-ai/dsh plugin --profile web remove dsh-save-money
```

After installing, **fully restart DSH** (Ctrl+C, then start again) and **hard-refresh the browser**. The **Save** status badge appears in the session header.

### From source (bundle tarball)

Requirements: Node.js, npm, and a working DSH installation.

```sh
git clone https://github.com/Dinosaur-MC/dsh-save-money.git
cd dsh-save-money
npm install
cd plugin
npm pack                         # produces dsh-save-money-1.7.0.tgz
npx @deepseek-ai/dsh plugin --profile web add ./dsh-save-money-1.7.0.tgz
```

If a profile already has the plugin installed, remove it first (or use the upgrade flow below). **A DSH from-source install uses `pnpm dsh plugin --profile web add <absolute path to tgz>` from inside the `deepseek-harness` directory.**

Upgrade after pulling a newer version:

```sh
cd dsh-save-money && git pull && cd plugin && npm pack
npx @deepseek-ai/dsh plugin --profile web remove dsh-save-money
npx @deepseek-ai/dsh plugin --profile web add ./dsh-save-money-1.7.0.tgz
```

Restart DSH and hard-refresh the browser. Settings live in the active profile patch and survive remove/re-add while that config row remains. The plugin bundle contains both halves: Host logic (scheduling, gate, goal freeze/resume, tools, HTTP endpoints) and browser UI (status badge, banner, settings).

Git installs also work: `npx @deepseek-ai/dsh plugin --profile web add github:Dinosaur-MC/dsh-save-money#<sha>` (requires the `prepare` build and `allowBuilds`; see the [DSH publish guide](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/user/develop/basic/publish.md)).

### Quick try with `--patch`

Good for testing a local checkout without installing it into a profile.

1. Build: `npm install && npm run prepare`.
2. Edit `cordis.patch.yml` and replace `<REPO_ROOT>` with the absolute repository path:

   ```yaml
   - insert:
       - id: save-money
         name: '<REPO_ROOT>/plugin/index.js'
   ```

3. Start with the overlay: `npx @deepseek-ai/dsh web --patch ./cordis.patch.yml`.

Skip this path if the plugin is already installed via bundle or `link:` — stacking both would register it twice.

### Development: link install + HMR

Linked installs are the development workflow. First remove any bundle install, then:

```sh
npm run prepare
npx @deepseek-ai/dsh plugin --profile web add link:<ABS_PATH>/plugin
```

To let DSH hot-reload build output, add this to `~/.dsh/profiles/web/cordis.patch.yml` (replace `<ABS_PATH>`):

```yaml
- insert:
    - id: save-money-hmr
      name: '@deepseek-ai/cordis-plugin-hmr'
      config:
        root: ['<ABS_PATH>/plugin']
        ignored: ['**/node_modules', '**/.*']
        debounce: 100
```

After editing `src/*.ts`, run `npm run prepare`; DSH hot-swaps the plugin in about 0.1 s (look for `[hmr]` logs). Hard-refresh the browser to load client-side changes. New clones also need `npm install` first.

## Configuration

### Config fields

Every runtime setting is declared volatile and is accepted by `save_money_configure` as a partial patch. Defaults:

| Field | Default | Description |
| --- | --- | --- |
| `enabled` | `false` | Master switch. |
| `timezone` | `Asia/Shanghai` | IANA timezone used for wall-clock schedules and displays. |
| `warnMinutes` | `5` | How many minutes before a window the yellow reminder banner appears. |
| `windows` | `[]` | Array of `{ pauseAt, resumeAt, days?, timezone? }`; times are `HH:mm`, `days` are ISO weekdays 1–7. Overnight windows are supported. |
| `reconcileOnStart` | `true` | Reconcile paused goals on startup. |
| `lang` | `auto` | UI language: `auto`, `zh`, `zh-TW`, `en`, `de`, `fr`, `es`, `it`, `pt`, `ja`, `ko`. |
| `showBalance` | `false` | Show the official DeepSeek account balance in the session header and sample spend history. |
| `modelApply` | official tiers `true`, other tiers `false` | Map of `official-flash`, `official-pro`, `official-vision`, `other-flash`, `other-pro`, `other-vision`. Checked = pause that tier inside windows. |
| `activeDays` | `[1,2,3,4,5]` | Global weekday switch (ISO 1–7). An empty array excludes ordinary days, but not explicit custom workdays. Composed with each window's `days` (both must match). |
| `holidayCalendar` | `"CN"` | `"CN"` skips Chinese statutory holidays and weekends (including makeup workdays) in Beijing time; `"none"` disables this automatic rule. |
| `customHolidays` | `[]` | Extra `YYYY-MM-DD` days off; they never pause and override other sources. |
| `customWorkdays` | `[]` | Explicit `YYYY-MM-DD` workdays; override the automatic holiday rule, `activeDays` and per-window `days`. |
| `holidayAutoUpdate` | `true` | Download the yearly official holiday schedule and cache it. |
| `holidayUpdateUrl` | `""` | Optional http(s) URL template using `{year}` for holiday-cn-style JSON; empty uses built-in mirrors. A URL without `{year}` is only used for the current year. |

Invalid dates, a date listed in both custom lists, invalid URLs, bad timezones and malformed windows are rejected by validation.

### Statutory holidays

With `holidayCalendar: "CN"` (default):

- **Computed festivals** for 2025–2099: New Year's Day, Spring Festival Eve + lunar 1/1–1/3, Qingming, Labour Day (May 1–2), Dragon Boat (lunar 5/5), Mid-Autumn (lunar 8/15), National Day (Oct 1–3).
- **Precedence**, highest first: custom dates > downloaded official schedule > built-in 2025–2027 seed > computed festival days.
- Under [DeepSeek’s peak pricing rules](https://api-docs.deepseek.com/zh-cn/quick_start/pricing), holidays and weekends (**including makeup workdays**) are off-peak all day in Beijing time. They do not automatically pause or warn, even if the weekday is selected. User-configured window times and timezones remain unchanged.
- Custom dates override everything; custom holidays win over custom workdays if the same date appears in both (validation rejects such duplicates anyway).

Online schedule sync (`holidayAutoUpdate`, default on):

- Data comes from the holiday-cn JSON mirrors; use `holidayUpdateUrl` for your own `{year}` template.
- Cache: `~/.dsh/dsh-save-money-holidays.json`. At most the latest **two years** are kept; older years are trimmed on load/merge and the trimmed cache is rewritten.
- Cached years are never re-fetched. A missing current year is fetched immediately; next year's data is requested only from **Dec 21–31**. A failed attempt retries after **24 hours + 0–6 hours of random jitter**, up to **7 retries per year** per plugin run. Startup sync is delayed by **0–30 seconds**, and each 60-second check fetches at most one due year.
- Sync status is shown in settings and in `save_money_status.holidaySync` (`status`, `years`, `updatedAt`, `source`, `error`). Failures keep the built-in seed and computed festivals in effect.

### Persistence and local data

- **Configuration** lives in the active profile's DSH patch — the plugin row in `~/.dsh/profiles/<profile>/cordis.patch.yml` (or `~/.dsh/cordis.patch.yml` when a home override owns the row). The UI applies changes immediately, coalesces rapid edits and writes through DSH's `configEditor`. Every field is volatile, so updates do not remount the plugin — timers, routes and in-memory pause state stay alive. Failures roll the UI back to Host state and show the error.
- **No configEditor?** The plugin still runs from the row config/defaults (`configEditorAvailable: false`, `configPath: null`), but configure requests return `{ ok: false, error }`.
- **Legacy files** `save-money.config.json` and `~/.dsh/save-money-config-path.json` are no longer read or written. Re-apply settings once in the UI or via `save_money_configure`.
- **Rows added by a home patch or command-line overlay** cannot be edited through `configEditor` (a DSH limitation); the editor returns an error and the patch stays unchanged.
- **Balance history**: `~/.dsh/dsh-save-money-balance.json` — account-level, shared across projects, keyed by an API-key fingerprint (changing the key discards the old history), sampled every 5 minutes (288 points for 24 hours).

## How it works

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Disabled

    Disabled : Disabled ⚪ — nothing pauses, no money saved
    Working : Working 🟢 — normal use, requests flow
    Pausing : Pausing soon 🟡 — yellow banner reminder
    Paused : Paused 🔴 — requests suspended, no cost

    Disabled --> Working : check "Enable"
    Working --> Pausing : a window starts within 5 minutes
    Pausing --> Paused : pause time reached
    Paused --> Working : window ends, auto-resumes
    Paused --> Working : "End this save mode" — resume now
    Pausing --> Working : "End this save mode" — cancel this pause
    Working --> Disabled : uncheck "Enable"
    Pausing --> Disabled : uncheck "Enable"
    Paused --> Disabled : uncheck "Enable"
```

- When a pause window starts, running tasks are frozen (progress preserved) and the AI stops replying. **No new model requests are sent during the window**, so no cost is incurred. This is expected — the machine is saving money. Everything resumes automatically when the window ends.
- Want to continue inside a window? Click **End this save mode** in the banner or settings popover. It cancels/ends only the current window (or calls `save_money_end_window`). The persistent Enable flag is never changed, and the next window still applies.
- Nothing running? Nothing is paused, and manual interaction always flows — only automatic goal continuation is paused.

## Tools

| Tool | Purpose |
| --- | --- |
| `save_money_status` | Current state, gate state, windows, pause record, UTC projection, holiday sync and full config. |
| `save_money_configure` | Apply a partial config patch (all fields in [Config fields](#config-fields)); validates and persists through `configEditor`. |
| `save_money_end_window` | One-shot, in-memory end of the current window: resume now or cancel an upcoming pause; future windows still apply. |
| `save_money_debug_tick` | Development tool: advance the state machine one tick. |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| AI does not reply inside a window | Expected: requests are gated while saving. Click **End this save mode** to resume now, or wait for the window to end. |
| Installed, but no **Save** badge appears | Fully restart DSH (not just reload the page) and hard-refresh the browser. Confirm you are running v1.7.0+; check `save_money_status` from a conversation. |
| Settings do not save / controls have no effect | Check `save_money_status`: `configEditorAvailable` must be true and the row must be editable (rows from a home patch or `--patch` overlay are not). Update to v1.7.0+; older builds predate the profile `configEditor` integration. |
| `dsh: command not found` | You are running DSH from source. Use `pnpm dsh ...` (or `./node_modules/.bin/dsh ...`) inside the `deepseek-harness` directory, or use `npx @deepseek-ai/dsh ...`. |
| Where is the config file? | In the active profile patch; `save_money_status` reports the exact `configPath` / `configDir`. Old `save-money.config.json` / pointer files are ignored. |
| Holiday schedule did not update | Check network/proxy, `holidayAutoUpdate`, `holidayUpdateUrl` and `save_money_status.holidaySync.error`. Built-in 2025–2027 data and computed festivals remain available offline. |

## Development

Requirements: Node.js 20+ and npm.

```sh
npm install
npm run typecheck       # type-check src/*.ts
npm test                # builds plugin/ + runs unit tests
npm run prepare         # src/*.ts -> dist/*.js -> plugin/index.js + plugin/client.js
```

Project layout:

| Path | Contents |
| --- | --- |
| `src/` | TypeScript plugin sources: `core.ts` / `state.ts` / `config.ts` (pure logic), `holidays.ts` / `holiday-sync.ts` (holiday computation and sync), balance modules, `host*.ts`, `client.ts`, `i18n/*` (10 locales + auto-detect), `ui/*` (settings, header popup, banner, chart). |
| `tests/` | Node test suite (`node --test`). |
| `scripts/` | `build.js` (TS → plugin bodies), `typecheck.js`, `make-plugin.js` (official bundle), `release.js`. |
| `plugin/` | Distributable bundle: `package.json`, `cordis.patch.yml`, generated `index.js`, `client.js`, `schema.js`. |
| `dist/` | Build output, gitignored. |

Settings are stored in the active profile patch — never in a workspace JSON file. UI strings live in `src/i18n/*.ts`; add new keys to `types.ts` and all dictionaries.

## Credits and license

- **Original project**: [zhu168/dsh-save-money](https://github.com/zhu168/dsh-save-money) by happy.cat. **This fork**: [Dinosaur-MC/dsh-save-money](https://github.com/Dinosaur-MC/dsh-save-money).
- **Holiday data**: lunar month table from [solarlunar](https://github.com/yize/solarlunar) (ISC, Copyright (c) 2015 yize); annual schedule JSON from [holiday-cn](https://github.com/NateScarlet/holiday-cn) (MIT, Copyright (c) 2019 NateScarlet), generated from State Council notices.
- **License**: MIT — see [LICENSE](./LICENSE). Full third-party license texts are in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
