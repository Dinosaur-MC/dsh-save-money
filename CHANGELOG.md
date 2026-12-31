# Changelog

All notable changes to **dsh-save-money**, described by what you get and how your usage changes.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- The default China calendar skips automatic pauses and warnings on Beijing public holidays and weekends, including weekend makeup workdays. Explicit custom dates and configured pause windows retain their behavior.

## [1.7.0] — 2026-12-30

### Added

- **Statutory holiday support — computed dates + dynamic official schedule**: statutory festival days (New Year's Day, Spring Festival Eve + lunar 1/1–1/3, Qingming, Labour Day May 1–2, Dragon Boat lunar 5/5, Mid-Autumn lunar 8/15, National Day Oct 1–3) are computed from the lunar calendar and the Qingming solar-term formula for any year 2025–2099 (offline coverage beyond the bundled years). The extended days off and adjusted weekend workdays (调休上班日) are fetched from the official annual schedule (holiday-cn JSON mirrors), cached in `~/.dsh/dsh-save-money-holidays.json` (at most the latest two years are kept; older years are trimmed on load/merge and the trimmed cache is rewritten); cached years are never re-fetched — a missing current year is fetched immediately, next year's data is requested only from late December (Dec 21–31), and failed attempts retry every 24 hours plus up to 6 hours of random jitter, at most 7 retries per year (per plugin run), with a random startup delay and at most one year fetched per 60-second check; a built-in official seed for 2025–2027 remains as fallback. Precedence: custom dates > dynamic schedule > built-in seed > computed statutory days. Statutory holidays never pause, even on checked weekdays (`reason: holiday-off`); adjusted workdays count as working days and override the global weekday switch and per-window `days`, including the WARN look-ahead.
- **Holiday settings + config fields**: settings adds "Follow China statutory holidays" (on by default), "Auto-update holiday schedule (online)" (on by default), an optional update source URL template (`{year}`), custom holiday / working-day date lists (`YYYY-MM-DD`) and the sync status. `holidayCalendar` (`CN`/`none`), `customHolidays`, `customWorkdays`, `holidayAutoUpdate`, `holidayUpdateUrl` are all volatile (hot reload without remount) and accepted by `save_money_configure`; `save_money_status` adds `holidaySync` (status, years, updatedAt, source, error). Validation rejects malformed dates, a date listed in both custom lists, and invalid update URLs.
- **Header popovers**: the save-money settings popover and the balance spend-chart popover are now mutually exclusive, close on outside click / Escape / window resize, anchor under their trigger and stay inside the viewport, refresh status when opened, and their triggers are keyboard-accessible buttons with expanded state.

### Changed

- **DSH compatibility range**: `engines.dsh` is now `>=0.2.2-alpha.3` with no upper bound. Runtime probes across DSH 0.2.2-alpha.3, 0.2.2-rc.1, 0.2.2-rc.5, 0.2.3-alpha.2, 0.2.3-alpha.3, 0.3.0-alpha.1, 0.3.0-rc.2, 0.4.0-alpha.1, 0.4.0-rc.1, 0.4.0-rc.2 and 0.4.1-alpha.1 all passed plugin load, status, config save and client bundle checks; 0.2.2-alpha.2 fails config save (`next is not a function`) and is excluded.

## [1.6.0] — 2026-12-30

### Changed

- **Configuration changes update in place — no plugin remount**: `plugin/index.js` now exports a schemastery `Config` schema (shipped as `plugin/schema.js` with `@deepseek-ai/schemastery` as a runtime dependency). Every runtime field — `enabled`, `timezone`, `warnMinutes`, `windows`, `reconcileOnStart`, `lang`, `showBalance`, `modelApply`, `activeDays` — is declared `.volatile()`. A profile-patch save now commits new values into stable references and emits `loader/volatile-update` instead of unmounting and remounting the plugin; timers, HTTP routes and in-memory pause/end-window state stay alive.
- **Live runtime sync**: the Host reads volatile values through the config controller, listens for `loader/volatile-update`, and immediately re-evaluates gate waiters and goal freeze/unfreeze state (including unfreezing when disabled). Saves still return the validated effective config; unchanged values still skip the editor.
- **Loader validation**: the schema validates field types when the plugin loads/saves and fills defaults; semantic validation (IANA timezone, window overlap, weekday ranges, ...) remains in the config controller.
- **Diagnostics**: `save_money_status` adds `instanceId` (stable for one `apply` instance) and `configVolatile` (whether the Loader-supplied config uses volatile references).

### Fixed

- **Reload-gap 405 at the source**: eliminating the remount removes the `/save-money/*` route gap during normal config saves. The client retry added in 1.5.2 remains as a fallback for other reload causes.

## [1.5.2] — 2026-12-30

### Fixed

- **Save 405 during a profile reload**: after a confirmed save, `configEditor.edit` remounts the plugin row and its `/save-money/*` route is briefly unregistered; the DSH static-resource fallback answers the next queued POST with 405, which previously rolled the newer optimistic config back. The client now retries transient reload-window failures (404/405/408/425/502/503/504, network failures, fallback HTML/JSON parse failures and loader entry-replacement errors) with backoff (about 9.5 s total) before reporting failure and rolling back.

## [1.5.1] — 2026-12-29

### Changed

- **Instant configuration feedback**: switches, balance display, model-tier toggles and selectors update the UI optimistically. Rapid edits coalesce in a 120 ms debounce window and are sent through a serialized background queue, so the page no longer waits for `configEditor.edit`'s profile reconciles and plugin remount on every click.
- **Failure rollback and visibility**: a rejected or failed save resolves the queued batch with the same error, re-reads the Host snapshot to roll back optimistic state, and displays the error in the settings panel (localized `saveFailed` string in all 10 locales).
- **No-op saves skipped**: patches that would not change the current configuration return immediately without calling `configEditor.edit`.

### Added

- Unit tests for optimistic snapshot merging, patch coalescing, request serialization, failure handling and disposal.

## [1.5.0] — 2026-12-29

### Changed

- **Configuration now lives in the active profile's patch** (via DSH `configEditor` / `ctx.configEditor.edit`) instead of a workspace `save-money.config.json` and a `~/.dsh/save-money-config-path.json` pointer. `apply(ctx, config)` reads the Loader row config directly; profiles are isolated by construction and no session/cwd/process directory scanning is performed. Saving validates first, serializes writes, re-resolves the own row (bundle id `save-money`, name `dsh-save-money`, or `.../plugin/index.js`) on every attempt, and handles Loader reload/entry replacement races without lost updates or reload loops.
- **No automatic JSON/pointer migration**: the legacy files are no longer read or written and cannot affect the plugin; re-apply settings once in the UI or via `save_money_configure`. `save_money_status` now reports `configPath` / `configDir` (the real profile patch path, or `null`) and `configEditorAvailable`; the old `workspaceRoot` field is gone.
- **Graceful optional `configEditor`**: it is NOT in the main `inject` list (it is acquired/listened to through `ctx.inject(['configEditor']) + ctx.get`). Without it the plugin still runs from the row config/defaults, while configure returns `{ ok: false, error }` instead of pretending to save.
- **DSH 0.3/0.4.x timer compatibility**: the timer service supports both the `std:timer` (0.4-alpha.2+) and `timer` (<=0.3) keys via optional inject while keeping the main `inject` empty; `engines.dsh` originally declared `>=0.3.0-0 <0.5.0-0`, widened in 1.7.0 (see above).

### Fixed

- **DSH 0.4.1-alpha.1 fs API compatibility**: `fs.writeText` / `fs.writeBytes` now receive the required `FsWriteOptions` object (`{ createMode }`) as the third argument. The only remaining fs write (balance history in `~/.dsh/dsh-save-money-balance.json`) uses `0o600` and keeps its `sandboxPolicy` (`workspace-write` with the `~/.dsh` root); older 0.4/0.3 providers ignore the extra option field as before.
- **Configuration saves no longer fail silently** after the DSH fs API change (the old config write is gone; balance history saves keep working and report errors in logs).

### Added

- **Regression tests** for configEditor roundtrip, two-profile/documentPath isolation, row matching variants, missing/ambiguous rows, missing/late configEditor degradation, validation (`modelApply` merge, legacy keys, windows/activeDays), serialized saves and reload-entry races, and the `FsWriteOptions` third-argument contract.

## [1.4.4] — 2026-08-23

### Added

- **Vision model tier**: `deepseek-v4-flash-vision-exp` gets its own checkbox (its name also contains "flash", so vision is classified first). Both the **Official API** and **Other API** rows now have **flash / pro / vision** toggles (six total).
- **"Other API" group replaces "opencode"**: any request whose provider is not the official DeepSeek API (opencode go/zen, relays, SiliconFlow, …) belongs to the "other" group; checked = paused inside windows, unchecked = exempt (all three default exempt, so third parties never block you unless you opt in). Legacy `opencode-flash` / `opencode-pro` config values **migrate automatically** to `other-flash` / `other-pro`.
- **Global weekday switch**: a row above the window list — 一 ☑️ 二 ☑️ 三 ☑️ 四 ☑️ 五 ☑️ 六 ⬜ 日 ⬜ — saving applies only on the checked days, **default Mon–Fri**. Under DeepSeek's 2026-08-23 pricing rule weekends are off-peak all day, so nothing pauses on Sat/Sun. Composed with each window's own per-weekday filter; an empty selection means never pause.

### Changed

- Default `modelApply` now includes `official-vision: true`; the weekday default is `activeDays: [1,2,3,4,5]`.

## [1.4.3] — 2026-08-18

### Added

- **Automated release script** (`scripts/release.js`, zero dependencies): one command handles every version touchpoint — in-app version (root `package.json`, injected into the client footer at build), `plugin/package.json`, the `dsh-save-money-<x.y.z>.tgz` examples in both READMEs, the test assertion, the `v<version>` tag, push, and `npm publish`. Rehearse with `--dry-run`, pass your proxy with `--proxy http://host:port`.
- **README now ships in the npm package**: the publish step temporarily copies the root `README.md` into `plugin/README.md` (npm only packs files inside `plugin/`) and removes it right after — the repo keeps exactly one README, at the root.

### Changed

- `plugin/package.json` `files` cleaned: the ineffective `"../README.md"` / `"../README.zh.md"` entries (npm ignores paths outside the package dir) were removed; `plugin/README.md` is gitignored.

## [1.4.2] — 2026-08-18

### Changed

- **Codebase refactor (internal, no behavior change)**: the oversized single files were split into small, focused modules — `src/client.ts` (1730 → 259 lines) now only wires the data layer and slots, with the UI in `src/ui/*` (badge / banner / settings / bar chart / header entry + composition root); `src/host.ts` (1234 → 400 lines) now wires sub-modules (`host-goals` / `gate` / `balance-tracker` / `host-http` / `host-tools`); the balance logic moved to `balance-history` / `balance-bars` / `balance-host` (transport); the config controller and the pure state machine live in `config.ts` / `state.ts`; the UI dictionary moved to per-language files in `src/i18n/*` (10 files + types + aggregator). Every source file stays ≤ 400 lines and all comments are in English (user-facing i18n strings excepted). 105 unit tests still pass.
- **Settings panel layout, more compact**: "Enable" and "Show balance" now share one row; the model-tier toggles are two rows — **Official API: flash / pro** and **opencode go·zen API: flash / pro** — instead of four stacked rows (translated in all 10 languages).

### Fixed

- **Balance top-ups no longer distort the spend chart**: a top-up (recharge/refund) window is no longer drawn as a negative bar and no longer stretches the Y axis — the axis stays positive-only (spend), and the hidden top-up window shows a "balance recovered (recharge/refund), not counted in spend analysis" note on hover.
- **Balance history is actually persisted (regression)**: the 5-minute write throttle and the unload flush used to gate on a dirty flag that was never set, so the sampled history lived only in memory and was lost on every restart. The flag now lives on the shared plugin state; it is cleared only after a successful write, and a failed write keeps the marker for the next cycle.
- **A transient credential failure no longer wipes the persisted history**: if the API key cannot be resolved at startup, the loaded history is kept and re-checked later; the file is never overwritten with a placeholder fingerprint.
- **Saving settings no longer strips `days` and per-window timezones**: the settings UI now carries those fields through the window rows; the dropdown timezone applies only to windows without an explicit one.
- **Config validation hardened**: `enabled` / `reconcileOnStart` are type-checked (a truthy string like `"yes"` is rejected) and unknown patch keys are dropped instead of being merged into the live config.
- **Config changes wake suspended requests immediately**: disabling or changing windows now releases gate waiters at once (previously they could stay suspended until the 60 s tick).
- **Re-enabling the plugin resets the skipped window**: unchecking and re-checking "Enable" clears the one-shot "end this save mode" state, so every window takes effect again.
- **Gate double-release guarded**: an abort signal and the wake loop hitting the same suspended request in the same instant could invoke the downstream chain twice; a once-guard now prevents it.
- **Client polling deduplicated**: one 30 s status loop per mounted component instead of an extra apply-level loop (fewer redundant requests).
- **i18n consistency enforced**: a new test asserts every locale exports the same key set and no duplicates, so a missing translation can never silently fall back to English.

## [1.4.1] — 2026-08-18

### Added

- **Per-model-tier save mode (apply only to the models you want)**: the settings panel now has an "Apply to models" section with four independent toggles — official flash / official pro / opencode go·zen flash / opencode go·zen pro. A checked tier is paused inside windows (saving money); an unchecked tier is **exempt** (requests flow normally even during a pause window). Requests are classified at runtime by provider route (`deepseek-official` vs any provider whose name contains `opencode`) and model name (`flash` / `pro`).
- **Sensible defaults + respect user choice**: on a fresh install the official flash and pro tiers are checked (paused), while opencode go/zen tiers are unchecked (exempt — OpenCode is a subscription, you opt in when you want it paused). Once you change any toggle, your persisted choice is honored and never reset.
- **Safe fallback**: any model that cannot be recognized as official flash/pro or opencode flash/pro — legacy names (`deepseek-chat` / `deepseek-reasoner`), other third parties, or any other model — is always **exempt** (never paused), so an unrecognized provider can never block your requests.
- The **One-click DeepSeek preset** button moved just above the pause-window list (it is a shortcut for the windows, not general settings).

## [1.4.0] — 2026-08-18

### Added

- **Spend bar chart (last 8 hours, per 10 minutes)**: click the balance in the header to open a popup chart. 48 bars, positive = spent (red, up), negative = top-up/recovery (green, down), 0 = neutral, unsampled = faint. Zero chart-library dependency, theme tokens only. 10 languages. Includes **X axis** (8 whole-hour ticks in the configured timezone) and **Y axis** (1/2/5×10ⁿ key-point ticks, ≤5, with dashed gridlines; the axis top sits slightly above the tallest bar for readability).
- **Time-aligned sampling and windows**: sample points are aligned to whole 5-minute boundaries and bar windows to whole 10-minute boundaries **in the configured timezone** (DST-aware, incl. non-whole-hour offsets like Asia/Kathmandu +5:45) — matching how the official console bills by local whole hours, so the chart compares cleanly with official records. The hover spend card shows the exact window range (e.g. `近1h消费 07:00–08:00 ¥1.25`), consistent with the bar chart.
- **Balance history is now persisted** to `~/.dsh/dsh-save-money-balance.json` (account-level, shared across projects): the plugin no longer loses sampled history on update / restart / disable-re-enable. The file is keyed by a fingerprint of the DeepSeek API key — **changing the key (= changing the account) automatically discards the old history**, so one account's balance trajectory never bleeds into another's.
- **External-spend attribution (no more "1-second spend explosion" scare)**: the plugin records whether the local environment actually made model requests (`llm/stream` activity) per sample. On the bar chart, a window where the balance dropped **without any local activity** is rendered as a **warning-colored bar** with a hover note "no local activity in this window; change may come from elsewhere" — instead of being reported as local consumption.
- **Chart footer disclaimer**: "data is estimated from sampling and is for reference only; official records take precedence" (10 languages).

### Fixed

- **False-zero bars in the spend chart**: a window whose both ends resolve to the same sample (insufficient coverage) is now `null` (faint), never a fabricated `0` that would look like "no spend".
- **Bar chart interaction**: clicking the balance now toggles the popup and clears the hover card; truly-zero bars use a neutral color instead of red; the title is no longer duplicated; opening the chart forces a refresh so it always shows the latest sample.
- **Unified window clock**: the 1h/10m/24h spend stats now share the same aligned clock basis as the bar chart, so the hover card and the chart refer to the same time windows (previously they could disagree by a few minutes).

## [1.3.3] — 2026-08-17

### Fixed

- **Balance visibility now follows the actual model in use (multi-provider setups)**: with several model sources configured (official DeepSeek + SiliconFlow / relays / …), the balance used to disappear whenever the session's default model was not the official one. The plugin now reads the **provider of the most recent real model request** (`llm/stream`); the balance is shown while the latest request ran on `deepseek-official` and hidden otherwise. Hiding does **not** clear the sampled spend history, so switching back to DeepSeek re-shows the balance (and its spend stats) immediately.
- **The official-API gate no longer depends on the default model**: previously the gate rejected when `agentDefaultModel.currentSelection()` was not `deepseek-official` — a wrong signal, because the balance is a property of the official account, not of the current default selection. Only the `llm-deepseek` baseURL override to a non-official endpoint (a relay without `/user/balance`) disables it.

## [1.3.2] — 2026-08-17

### Added

- **Plugin name + version in the settings popover**: the settings footer now shows `save-money v1.3.2` on the left of the Save button (the version is injected at build time from `package.json`, so it always matches the shipped manifest).

### Fixed

- **Config persistence no longer depends on activation order**: on machines where the plugin row activates before the harness's `fs` service (a different load order than the developer machine), a one-shot `ctx.get('fs')` at startup used to be `undefined`, so settings were never saved or loaded — saved settings "silently disappeared" after restart. The host now reads `fs` dynamically on every use and waits for the service via `ctx.inject(['fs'])`, so a late `fs` is picked up the moment it exists.

## [1.3.1] — 2026-08-17

### Fixed

- **Config file location resolution is now robust**: no longer relies on a session whose workspace happens to point at this repo. The plugin walks a candidate list (pointer file → current session workspace → repo-named session workspaces → DSH startup dir → a `dsh-save-money` dir sibling to the startup dir → final fallback) and **the first directory that actually contains a config file wins**; after writing it records a pointer in `~/.dsh/` so a restart loads the same file.
- **A fresh install no longer writes the config into the DSH install dir**: when no config exists anywhere, the plugin prefers the repo directory (the README quick-install `~/app/` side-by-side layout is matched too) instead of polluting the harness dir — fixing "settings changed but nowhere to be found / config lost after restart".

## [1.3.0] — 2026-08-17

### Added

- **Account balance display** (official DeepSeek API): your current balance appears next to the status text in the header, with automatic currency symbol (¥ / $ / €…) and theme-adaptive color. Off by default — tick "Show balance" in settings to enable.
- **Balance auto-refresh**: refreshed immediately every time you send a message, and automatically every 5 minutes.
- **Spend statistics**: the backend samples the balance every 5 minutes (288 points covering the last 24 hours); hovering the balance shows how much was spent in the last 1 hour / 10 minutes / 24 hours; balance increases (e.g. top-ups, refunds) show as "+amount".
- **Custom hover card**: balance details and spend statistics are now a multi-line card that follows the mouse, extends left from the cursor and never leaves the viewport (replacing the native browser tooltip, which got clipped at the screen edge).

## [Unreleased] — 1.2.5

### Fixed

- **The Enable checkbox (and every other setting) now works in the official install form**: on some deployments the plugin started before the Web server service was ready, so the interface's requests could not reach it and clicks appeared to do nothing. The plugin now waits for the Web server to be available before registering its endpoints — same behaviour as the dynamic-plugin form.

## [Unreleased] — 1.2.4

### Fixed

- The official install bundle now loads its browser UI correctly: v1.2.3's package manifest omitted the `./package.json` export entry, so DSH could not discover the bundled Client half and no status text / banner / settings page appeared after install. From v1.2.4 the UI loads automatically (refresh the browser page once after installing).

## [Unreleased] — 1.2.3

### Added

- **The official install form now includes the full interface** (status text, floating banner, settings page) right in the installation package: the browser loads the plugin UI automatically on startup, so installing with `dsh plugin add` (or `--patch`) gives you the complete plugin — no dynamic-plugin step or AI-assisted setup needed anymore. The dynamic-plugin form keeps working exactly as before.

## [Unreleased] — 1.2.2

### Fixed

- The official install form (`--patch` / bundle) no longer fails to start on machines without the dynamic-plugin sandbox: it now registers its tools through DSH's standard mechanism, so the plugin loads and works on any deployment (e.g. Raspberry Pi). The dynamic-plugin form is unchanged.

## [Unreleased] — 1.2.1

### Added

- **Timezone switching converts your windows**: change the timezone dropdown and every window time converts automatically (real timezone rules, daylight-saving aware; Beijing 08:58 becomes London 01:58 in summer / 00:58 in winter). It is saved together with the Save button.
- **24 whole-hour timezones** in the dropdown (UTC-11 … UTC+12), one representative per offset, each showing its current UTC offset — no more 400-entry list.
- **10 languages**: 简体中文, 繁體中文, English, Deutsch, Français, Español, Italiano, Português, 日本語, 한국어 — detected from your browser automatically, or chosen manually in settings.

### Fixed

- Corrected timezone offset math, including the ±12/13-hour boundary (e.g. New Zealand), so every timezone shows and converts accurately.

## [1.2.0] — 2026-08-16

### Added

- **"End this save mode" button** (on both the floating banner and the settings panel): ends only the **current** pause window —
  - if paused: work resumes immediately;
  - if a pause is upcoming: it is cancelled;
  - only the current window is skipped; the next window (today or later) still takes effect;
  - the **Enable** switch is never turned off — you cannot accidentally stop saving money for good.
- **Reset anytime**: toggle the Enable switch off and back on and every window takes effect again (previously skipped windows are re-armed too).
- **Green status line in settings**: while a window is being skipped, a green line tells you which window was skipped, when saving resumes, and how to reset it.
- **Default schedule pre-filled**: fresh installs and empty window lists show the DeepSeek peak schedule (**08:58–12:02, 13:58–18:02**, with a 2-minute margin at both boundaries).
- **One-click DeepSeek works on what you see**: it upgrades the window list currently shown in the settings UI (unsaved edits are respected) and shows the result immediately.
- **Version number on the plugin panel** (`save-money v1.2.0`); a plain-language "how it works" diagram added to the README.

### Improved

- The button no longer says "Disable save mode" — skipping one window and disabling the feature are now clearly separate actions.
- Cancelling an upcoming pause no longer leaves a stale yellow "pausing soon" reminder.
- Settings are always saved to the project directory you are currently working in.

### Fixed

- Fixed an edge case where, after skipping a window, requests could slip through while another overlapping window (in a different timezone) was active — windows that should pause still pause.

## [1.1.0] — 2026-08-15

### Added

- **No cost inside a pause window**: the AI sends no new requests while paused; everything resumes automatically when the window ends, with conversation context and in-flight tasks unaffected (the AI not replying during a window is expected).
- **Automatic pause on schedule**: running tasks are safely frozen at pause time (progress preserved) and resume automatically at window end; **nothing is paused when nothing is running**.
- **Multiple time windows**: freely add/remove pause-resume windows; midnight-crossing (23:00–08:00) and per-weekday filtering supported.
- **UI reminders**: a top floating banner (light yellow for an upcoming pause / light red while paused) plus a persistent colored status entry in the session header, following the state in real time.
- **One-click DeepSeek peak/off-peak savings**: adds the peak windows with a 2-minute boundary margin (08:58–12:02, 13:58–18:02); does not auto-enable — your call; legacy no-margin windows are upgraded automatically.
- **Timezone support**: browser auto-detection with manual override (Beijing time default).
- **Persistent settings**: everything is saved automatically and survives browser refresh and restarts.
- **Chinese/English UI**: follows the browser language automatically, with a manual override.
- **Three install options**: quick try, official package, developer/debug form.

### Notes

- First release recorded in git; earlier versions have no commit history.

## [1.0.x] — before git history

- Initial implementation (developer/debug form): time-window auto pause/resume; "Disable save mode" button and skip-pause behavior (replaced by "End this save mode" in 1.2.0); no-margin DeepSeek windows (auto-upgraded to the margin version by the one-click preset).
