/**
 * dsh-save-money — Host half (single source for both the dynamic-plugin
 * code.host and the official plugin/index.js bundle form).
 *
 * Time-window scheduling + goal freeze/resume + PauseRecord + tools + RPC.
 * Dependencies: timer service (std:timer on 0.4-alpha.2+, timer on <=0.3),
 * agents / goals / fs (optional via ctx.get).
 * The request-level gate (user requirement: "paused = no API requests at
 * all") lives in src/gate.ts; Goals.pause is the second layer (turn-boundary
 * freeze, state preserved).
 *
 * Config: the Loader hands the row config to apply(ctx, config). Saves go
 * through DSH's optional configEditor service (ctx.configEditor.edit), which
 * writes the active profile's patch YAML (cordis.patch.yml) or its home
 * override — per-profile and without workspace JSON/pointer files. The
 * service is optional: without it the plugin still runs with the row config
 * and reports a clear save error.
 */

// --- Type-only declarations (erased at build time) ---
// `harness` is injected as a global ONLY in the dynamic-plugin sandbox
// (cordis-host-runner); the official module form (plugin/index.js, mounted via
// --patch or a bundle) has no harness global and registers tools through the
// ctx.tools service instead. Runtime detection keeps one source working in
// both forms. (The `harness` declaration itself comes from the typecheck
// wrapper; see scripts/typecheck.js.)
interface TimeWindow {
  pauseAt: string
  resumeAt: string
  days?: number[]
  timezone?: string
}
interface WallClock {
  y: number
  mo: number
  d: number
  weekday: number
  minutes: number
}
interface RawState {
  name: 'NORMAL' | 'WARN' | 'PAUSED'
  reason?: string
  window?: TimeWindow
  minutesToPause?: number
}
interface CtxLike {
  get(name: string): any
  on(event: string, listener: (...args: any[]) => any, opts?: any): () => void
  effect(fn: () => void | (() => void)): void
  inject?(deps: string[], callback: (ctx: any) => void): any
  fiber?: { entry?: any }
  timer?: {
    timeout(fn: () => void, ms: number): any
    interval(fn: () => void, ms: number): any
  }
}

/** Timer service key compatibility: <=0.3 uses timer, 0.4-alpha.2+ uses std:timer. */
function readTimerService(target: any, key: string): any {
  try {
    const svc = target && typeof target.get === 'function' ? target.get(key) : undefined
    if (svc) return svc
  } catch (e) { /* service lookup may be unavailable in a sandbox */ }
  try {
    if (key === 'std:timer' && target.std && target.std.timer) return target.std.timer
    if (key === 'timer' && target.timer) return target.timer
  } catch (e) { /* direct service reads require inject on newer Cordis */ }
  return undefined
}

/** Run start() now if a timer service is ready, otherwise when either key appears. */
function waitForTimerService(rootCtx: any, start: (ctx: any, timer: any) => void): boolean {
  const direct = readTimerService(rootCtx, 'std:timer') || readTimerService(rootCtx, 'timer')
  if (direct) {
    start(rootCtx, direct)
    return true
  }
  if (!rootCtx || typeof rootCtx.inject !== 'function') return false
  let started = false
  const ready = (sub: any, key: string) => {
    if (started) return
    const timer = readTimerService(sub, key)
    if (!timer) return
    started = true
    start(sub, timer)
  }
  rootCtx.inject(['std:timer'], (sub: any) => ready(sub, 'std:timer'))
  rootCtx.inject(['timer'], (sub: any) => ready(sub, 'timer'))
  return true
}

// --- Pure helpers inlined from src/core.ts, src/balance-history.ts,
// src/balance-bars.ts, src/balance-host.ts, src/config.ts and src/state.ts at
// build time (scripts/build.js) — declared below to keep this file
// type-checked; the real implementations are unit-tested in the modules.
declare function wallClock(tz: string, date: Date): WallClock
declare function parseHHMM(s: string): number | null
declare function wallToUTC(tz: string, y: number, mo: number, d: number, hhmm: number): number
declare function createConfig(initialRaw: any, deps: any): any
declare function dshHome(): string
declare function computeRawState(now: Date, input: any): RawState
declare function windowKey(w: TimeWindow, tz: string): string
declare function parseHolidayCache(text: any): any
declare function serializeHolidayCache(cache: any): string
declare function mergeHolidayYear(cache: any, data: any, source?: string, at?: string): any
declare function flattenHolidayCache(cache: any): { holidays: Record<string, string>; workdays: Record<string, string> }
declare function holidaySources(customUrl: any, year: number): any[]
declare function fetchHolidayYear(year: number, sources: any[], fetchImpl?: any, timeoutMs?: number): Promise<any>
declare function holidayFetchYears(clock: { y: number; mo: number; d: number }, customUrl?: string): number[]
declare const HOLIDAY_MAX_RETRIES: number
declare function holidayRetryDelayMs(failures: number, random?: () => number): number
declare function holidayBootDelayMs(random?: () => number): number
declare function trimHolidayCache(cache: any, maxYears?: number): any
// Host sub-modules (inlined at build time; factories share the state object
// `S` and receive the live config via getCfg).
declare function createGoalManager(ctx: any, S: any, getCfg: () => any): {
  collectTasks(): { ok: boolean; tasks: { agent: any; sessionId: string; goalId: string; revision: number; phase: string }[]; reason?: string }
  freeze(window: TimeWindow | undefined): { frozen: number; record: any }
  unfreeze(): { resumed: number; record: any }
  reconcile(): { restored: number; reason?: string }
}
declare function createGate(deps: any): any
declare function createBalanceTracker(ctx: any, S: any, deps: { getFs: () => any; getCfg: () => any; sandbox: boolean }): any
declare function registerHttpEndpoints(ws: any, deps: any): (() => void) | void
declare function createToolRegistrar(deps: any): void

return {
  inject: [],
  apply(rootCtx: CtxLike, config?: any) {
    // Volatile config changes are instance-local Loader events. Register the
    // listener as soon as apply runs (even if the timer service arrives late),
    // and forward to the running instance's config controller + state machine.
    let onVolatileUpdate: ((paths?: any) => void) | undefined
    const listener = (paths?: any) => {
      if (!onVolatileUpdate) return
      try { onVolatileUpdate(paths) } catch (e: any) {
        console.error('[save-money] volatile update handler failed: ' + String((e && e.message) || e))
      }
    }
    try {
      if (typeof rootCtx.on === 'function') {
        if (typeof rootCtx.effect === 'function') {
          rootCtx.effect(() => rootCtx.on('loader/volatile-update', listener))
        } else {
          rootCtx.on('loader/volatile-update', listener)
        }
      }
    } catch (e: any) {
      console.error('[save-money] could not subscribe to volatile config updates: ' + String((e && e.message) || e))
    }
    const start = (ctx: any, timer: any) => applyWithTimer(ctx, timer, config, (handler: any) => { onVolatileUpdate = handler })
    if (!waitForTimerService(rootCtx, start)) {
      console.error('[save-money] host apply aborted: timer service unavailable')
    }
  },
}

function applyWithTimer(ctx: CtxLike, timer: CtxLike['timer'], initialConfig?: any, bindVolatile?: (handler: (paths?: any) => void) => void) {
    // ---- Config (src/config.ts) ----
    // The Loader passes this row's config to apply(ctx, config); the config
    // controller owns defaults/validation and saves through the optional
    // configEditor service. `cfg` below is its live config object.
    const getFs = (): any => ctx.get('fs')
    let injectedEditor: any = undefined
    const getConfigEditor = (): any => {
      try {
        const svc = ctx.get('configEditor')
        if (svc) return svc
      } catch (e) { /* optional service lookup */ }
      return injectedEditor
    }
    const getEntry = (): any => {
      try { return ctx.fiber && ctx.fiber.entry } catch (e) { return undefined }
    }
    const cfgRef = createConfig(initialConfig, {
      getConfigEditor,
      getEntry,
      // Wake suspended requests whenever a config change opens the gate
      // (disable / window change / re-enable). Late-bound: the gate is
      // created below; the callback runs at apply time, after this apply().
      onConfigOpened: () => {
        if (gate && !gate.gateClosedAt(new Date())) gate.wakeGateWaiters()
      },
    })
    const cfg = cfgRef.cfg
    // ---------- Holiday schedule sync (dynamic official annual data) ----------
    // The lunar/solar math in src/holidays.ts computes statutory festival days
    // for any year; the extended days off and adjusted workdays come from the
    // official annual schedule (holiday-cn JSON) fetched here and cached on
    // disk. Network failure falls back to the cache/built-in table/computed days.
    const HOLIDAY_FETCH_TIMEOUT_MS = 8000
    const holidayCacheFile = (() => {
      const home = dshHome()
      return home ? home + '/dsh-save-money-holidays.json' : ''
    })()
    let holidayCache: any = { version: 1, updatedAt: null, years: {} }
    let holidayFlat: { holidays: Record<string, string>; workdays: Record<string, string> } = { holidays: {}, workdays: {} }
    let holidaySyncInfo: any = { status: 'idle', error: null, source: null }
    let holidaySyncInFlight = false
    let holidayCacheLoad: Promise<void> | null = null
    let holidayResyncTimer: any = null
    // Per-year retry state (in-memory, per plugin instance):
    // failures = failed attempts so far (1 after the initial attempt), nextAt
    // = earliest time of the next attempt. After the initial failure at most
    // HOLIDAY_MAX_RETRIES retries are allowed.
    const holidayRetryState: Record<string, { failures: number; nextAt: number }> = {}
    function holidayConfigSig(): string {
      return String(cfg.holidayCalendar) + '|' + String(cfg.holidayAutoUpdate) + '|' + String(cfg.holidayUpdateUrl || '')
    }
    function rebuildHolidayFlat(): void {
      holidayFlat = flattenHolidayCache(holidayCache)
    }
    function loadHolidayCacheOnce(): Promise<void> {
      if (holidayCacheLoad) return holidayCacheLoad
      holidayCacheLoad = (async () => {
        const fs = getFs()
        if (!fs || !holidayCacheFile) return
        try {
          const text = await fs.readText(await fs.resolve(holidayCacheFile))
          const parsed = parseHolidayCache(text)
          if (parsed) {
            const trimmed = trimHolidayCache(parsed)
            holidayCache = trimmed
            rebuildHolidayFlat()
            const parsedCount = Object.keys(parsed.years).length
            const keptCount = Object.keys(trimmed.years).length
            console.log('[save-money] holiday cache loaded: ' + Object.keys(trimmed.years).sort().join(', '))
            // Old caches may hold more than HOLIDAY_MAX_YEARS years; rewrite the
            // file once so the disk copy also keeps only the latest two.
            if (keptCount !== parsedCount) await persistHolidayCache()
          }
        } catch (e) { /* no cache yet */ }
      })()
      return holidayCacheLoad
    }
    async function persistHolidayCache(): Promise<void> {
      const fs = getFs()
      if (!fs || !holidayCacheFile) return
      try {
        const target = await fs.resolve(holidayCacheFile)
        const dir = holidayCacheFile.slice(0, Math.max(holidayCacheFile.lastIndexOf('\\'), holidayCacheFile.lastIndexOf('/')))
        await fs.writeText(target, serializeHolidayCache(holidayCache), { createMode: 0o600 }, undefined,
          { mode: 'workspace-write', workspaceRoot: dir })
      } catch (e: any) {
        console.error('[save-money] holiday cache write failed: ' + String((e && e.message) || e))
      }
    }
    function holidaySyncEligible(): boolean {
      return cfg.holidayCalendar === 'CN' && cfg.holidayAutoUpdate !== false
    }
    function holidayNeededYears(now: Date): number[] {
      return holidayFetchYears(wallClock(cfg.timezone, now), cfg.holidayUpdateUrl)
    }
    async function syncHolidays(): Promise<void> {
      try { await loadHolidayCacheOnce() } catch (e) { /* ignore */ }
      if (!holidaySyncEligible()) {
        holidaySyncInfo = { status: 'off', error: null, source: null }
        return
      }
      if (holidaySyncInFlight) return
      const now = new Date()
      const cacheYears = holidayCache && holidayCache.years ? holidayCache.years : {}
      const neededYears = holidayNeededYears(now)
      const missingYears = neededYears.filter((year) => !cacheYears[String(year)])
      // Never re-fetch years already present in the cache. A missing current
      // year is fetched immediately; next year is only due from late December
      // (holidayFetchYears). Failed attempts retry after 24 hours + jitter, at
      // most HOLIDAY_MAX_RETRIES times. Only one year is fetched per call so
      // multiple missing years are spread across the 60-second checks.
      const yearsToFetch = missingYears.filter((year) => {
        const state = holidayRetryState[String(year)]
        if (!state) return true
        if (state.failures > HOLIDAY_MAX_RETRIES) return false
        return now.getTime() >= state.nextAt
      })
      if (yearsToFetch.length === 0) {
        if (missingYears.length === 0 && holidaySyncInfo.status !== 'ok') {
          holidaySyncInfo = { ...holidaySyncInfo, status: 'ok', error: null }
        }
        return
      }
      holidaySyncInFlight = true
      holidaySyncInfo = { ...holidaySyncInfo, status: 'loading', error: null }
      try {
        const custom = typeof cfg.holidayUpdateUrl === 'string' ? cfg.holidayUpdateUrl.trim() : ''
        let changed = false
        let okCount = 0
        let sourceUsed: string | null = null
        const errors: string[] = []
        for (const year of yearsToFetch.slice(0, 1)) {
          const result = await fetchHolidayYear(year, holidaySources(custom, year), undefined, HOLIDAY_FETCH_TIMEOUT_MS)
          if (result && result.data) {
            holidayCache = mergeHolidayYear(holidayCache, result.data, result.source, now.toISOString())
            okCount++
            sourceUsed = result.source || sourceUsed
            delete holidayRetryState[String(year)]
            changed = true
          } else {
            const failures = (holidayRetryState[String(year)]?.failures || 0) + 1
            holidayRetryState[String(year)] = {
              failures,
              nextAt: Date.now() + holidayRetryDelayMs(failures),
            }
            errors.push(String(year) + ': ' + String((result && result.error) || 'fetch failed'))
          }
        }
        if (changed) {
          rebuildHolidayFlat()
          await persistHolidayCache()
          // Fetched data may change today's classification: re-evaluate now.
          applyRuntimeConfigChange()
        }
        const currentYear = wallClock(cfg.timezone, now).y
        const haveCurrent = !!(holidayCache && holidayCache.years && holidayCache.years[String(currentYear)])
        holidaySyncInfo = {
          status: haveCurrent || okCount > 0 ? 'ok' : 'error',
          error: haveCurrent || okCount > 0 ? null : (errors.join('; ') || 'holiday schedule fetch failed'),
          source: sourceUsed || holidaySyncInfo.source || null,
        }
      } catch (e: any) {
        holidaySyncInfo = { status: 'error', error: String((e && e.message) || e), source: null }
      } finally {
        holidaySyncInFlight = false
      }
    }
    function scheduleHolidaySyncSoon(delayMs: number = 400): void {
      if (!holidaySyncEligible()) return
      if (holidayResyncTimer) return
      try {
        holidayResyncTimer = timer!.timeout(() => {
          holidayResyncTimer = null
          void syncHolidays()
        }, delayMs)
      } catch (e) { holidayResyncTimer = null }
    }
    // Stable identity of this apply() instance (diagnostics + hot-update
    // verification): a volatile config edit must leave it unchanged.
    const instanceId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    const applyConfig = async (patch: any) => {
      const beforeHolidaySig = holidayConfigSig()
      const r = await cfgRef.apply(patch)
      // Re-activation resets the one-shot "end this save mode" state: when
      // `enabled` goes false -> true, the user gets a deterministic way to
      // re-arm saving money (e.g. after skipping a window during a test).
      if (r && r.ok && patch && patch.enabled === true) {
        if (S.endWindowUntil > 0 || S.endWindowKey !== null) {
          S.endWindowUntil = 0
          S.endWindowKey = null
          console.log('[save-money] re-enabled: end-this-save-mode state reset')
        }
      }
      if (r && r.ok) {
        applyRuntimeConfigChange()
        if (beforeHolidaySig !== holidayConfigSig()) scheduleHolidaySyncSoon(400)
      }
      return r
    }
    const snapshot = () => cfgRef.snapshot()
    const unwrap = (args: any) => (args && typeof args === 'object' && args.arguments && typeof args.arguments === 'object' ? args.arguments : args)
    // "End this save mode" state — one-shot, in-memory only (never persisted):
    // applies to the exact window it was invoked for (matched by key), expires
    // at that window's resumeAt, and leaves the persistent `enabled` flag
    // untouched. The next window (today or later) is unaffected.
    // Shared plugin state (cross-module): consumed by the goal manager, the
    // request gate and the balance tracker.
    const S: any = {
      endWindowUntil: 0,
      endWindowKey: null,
      lastStateKey: 'NORMAL',
      pauseRecord: null,
      balanceDirty: false,
      lastRequestProvider: null,
      lastActivityAt: 0,
      historyDirty: false,
    }

    // ---------- Goals: freeze/resume/reconcile (src/host-goals.ts) ----------
    const goals = createGoalManager(ctx, S, () => cfg)

    // ---------- State computation ----------
    // Pure decision logic lives in src/state.ts (computeRawState); here we
    // wrap it to feed the live config + end-this-save-mode state.
    function computeRawStateLocal(now: Date): RawState {
      return computeRawState(now, {
        enabled: cfg.enabled,
        timezone: cfg.timezone,
        warnMinutes: cfg.warnMinutes,
        windows: cfg.windows,
        activeDays: cfg.activeDays,
        holidayCalendar: cfg.holidayCalendar,
        customHolidays: cfg.customHolidays,
        customWorkdays: cfg.customWorkdays,
        dynamicHolidays: holidayFlat.holidays,
        dynamicWorkdays: holidayFlat.workdays,
        endWindowUntil: S.endWindowUntil,
        endWindowKey: S.endWindowKey,
      })
    }
    function onTick(now: Date) {
      const raw = computeRawStateLocal(now)
      let st = raw
      if (raw.name === 'PAUSED') {
        if (!S.pauseRecord) {
          const col = goals.collectTasks()
          if (!col.ok || col.tasks.length === 0) st = { name: 'NORMAL', reason: 'no-task' }
        }
      }
      const key = st.name + (st.window ? ':' + st.window.pauseAt : '')
      if (key !== S.lastStateKey) {
        const prevName = S.lastStateKey.split(':')[0]
        S.lastStateKey = key
        if (st.name === 'PAUSED' && prevName !== 'PAUSED') {
          goals.freeze(st.window)
        } else if (st.name !== 'PAUSED' && prevName === 'PAUSED') {
          goals.unfreeze()
        }
        console.log('[save-money] state -> ' + key)
      }
    }

    // ---------- Request-level gate (src/gate.ts) ----------
    // Event-driven suspension, never throws, zero timer dependencies — full
    // implementation notes live in the module.
    const gate = createGate({
      ctx,
      getCfg: () => cfg,
      computeRawStateLocal,
      // Called for EVERY llm/stream request (also exempted tiers — real
      // usage): marks the balance stale for the client, records the last
      // provider, and timestamps local activity (feeds the spend bars).
      onRequest: (options: any) => {
        S.balanceDirty = true
        S.lastActivityAt = Date.now()
        try {
          S.lastRequestProvider = (options && typeof options.provider === 'string' && options.provider.length > 0)
            ? options.provider
            : null
        } catch (e) { S.lastRequestProvider = null }
      },
    })
    gate.install()
    /**
     * Apply a config change to the live state machine immediately: release the
     * gate when the new config leaves it open, then freeze/unfreeze goals
     * according to the new window state (also covers disable -> unfreeze).
     */
    function applyRuntimeConfigChange() {
      try {
        if (!gate.gateClosedAt(new Date())) gate.wakeGateWaiters()
        onTick(new Date())
      } catch (e: any) {
        console.error('[save-money] applying config change failed: ' + String((e && e.message) || e))
      }
    }
    if (bindVolatile) {
      bindVolatile((_paths?: any) => {
        const beforeHolidaySig = holidayConfigSig()
        let changed = false
        try {
          changed = cfgRef.syncFromLive()
        } catch (e: any) {
          console.error('[save-money] volatile config sync failed: ' + String((e && e.message) || e))
          return
        }
        if (changed) {
          applyRuntimeConfigChange()
          if (beforeHolidaySig !== holidayConfigSig()) scheduleHolidaySyncSoon(400)
        }
      })
    }
    // Unload: restore any goals this plugin froze (fail-open, never hang).
    ctx.effect(() => {
      return () => {
        if (S.pauseRecord && S.pauseRecord.paused && S.pauseRecord.paused.length > 0) {
          console.log('[save-money] plugin unloading: restoring paused goals')
          goals.unfreeze()
        }
      }
    })

    // One-shot guards shared by the boot timer and late-service callbacks.
    let historyLoadStarted = false
    let didBootReconcile = false
    function loadTrackerOnce() {
      if (historyLoadStarted) return
      historyLoadStarted = true
      void tracker.load()
    }

    // ---------- Startup reconciliation + owned timers ----------
    // timer.timeout/interval are fiber effects cleaned up automatically on
    // dispose, but hot-updates (run/update) must not rely on that: save both
    // disposers and call them explicitly in the unload effect, so a repeated
    // update can never leak a 60s tick or a boot timeout.
    ctx.effect(() => {
      const boot = timer!.timeout(() => {
        // Row config already arrived through apply(); run startup reconciliation
        // and load the account balance history (keyId-gated, independent of config).
        if (cfg.reconcileOnStart && !didBootReconcile) {
          didBootReconcile = true
          const r = goals.reconcile()
          if (r.restored > 0) console.log('[save-money] startup reconcile restored ' + r.restored + ' goal(s)')
        }
        loadTrackerOnce()
        void loadHolidayCacheOnce()
      }, 100)
      const tick = timer!.interval(() => {
        try {
          // Fallback release: whenever the gate is open (window ended /
          // disabled / end-window active) wake the waiters — this MUST run
          // before the enabled check, so disabling also releases waiters and
          // suspended requests never hang forever.
          if (!gate.gateClosedAt(new Date())) gate.wakeGateWaiters()
          // Run the state machine even while disabled so a disable during a
          // paused window still unfreezes goals instead of leaving them stuck.
          onTick(new Date())
          // Cheap due-check: fetches only a missing current year, or next
          // year during late December (Dec 21-31), respecting the 24h retry
          // backoff and never re-fetching cached years.
          void syncHolidays()
        } catch (e: any) {
          // A timer callback is a host callback: an escaping exception would
          // be an uncaughtException and crash the harness. Log and continue.
          console.error('[save-money] tick failed: ' + String((e && e.message) || e))
        }
      }, 60000)
      // Spread startup fetches by a random 0-30 seconds; the 60-second tick
      // also performs a due check, while cached years are always skipped.
      const holidayBoot = timer!.timeout(() => {
        scheduleHolidaySyncSoon(holidayBootDelayMs())
      }, 1500)
      return () => {
        for (const dispose of [boot, tick, holidayBoot]) {
          try { dispose() } catch (e) { /* unload must never throw */ }
        }
      }
    })
    // Optional services arrive late on some compositions. configEditor is
    // OPTIONAL (never in the main inject): track it when it appears so saves
    // work even if this row activated before it.
    if (typeof ctx.inject === 'function') {
      // Bind keeps `this` (the ctx) when Cordis calls the returned inject
      // function, and gives the closure a non-optional reference so the
      // strict-null check in the delayed callback is satisfied.
      const inject: (deps: string[], callback: (sub: any) => void) => any = ctx.inject.bind(ctx)
      ctx.effect(() => inject(['configEditor'], (sub: any) => {
        try { injectedEditor = sub && typeof sub.get === 'function' ? sub.get('configEditor') : undefined } catch (e) { /* optional */ }
        sub.effect(() => () => {
          if (injectedEditor) injectedEditor = undefined
        })
      }))
    }

    // ---------- Status ----------
    function status(now: Date) {
      const st = computeRawStateLocal(now)
      const col = goals.collectTasks()
      const out: any = {
        enabled: cfg.enabled,
        state: st.name,
        reason: st.reason || null,
        gate: gate.gateClosedAt(now) ? 'closed' : 'open',
        gateInstalled: gate.gateInstalled,
        // Config diagnostics: the active profile's patch path (or null when
        // the optional configEditor service is unavailable). Never a
        // workspace JSON/pointer path.
        configLoaded: cfgRef.configLoaded,
        configPath: cfgRef.configPath || null,
        configDir: cfgRef.configDir || null,
        configEditorAvailable: cfgRef.configEditorAvailable,
        instanceId,
        configVolatile: !!cfgRef.hasLiveConfig,
        nowUTC: now.toISOString(),
        nowLocal: String(now),
        busy: col.ok ? (col.tasks.length > 0) : null,
        activeGoals: col.ok ? col.tasks.filter((t) => t.phase === 'active').length : null,
      }
      // Balance staleness signal: true when a user message arrived since the
      // last balance query (the client refreshes on the next poll).
      out.balanceDirty = S.balanceDirty
      if (st.window) {
        const tz = st.window.timezone || cfg.timezone
        const wc = wallClock(tz, now)
        const pUTC = wallToUTC(tz, wc.y, wc.mo, wc.d, parseHHMM(st.window.pauseAt)!)
        const rUTC = wallToUTC(tz, wc.y, wc.mo, wc.d, parseHHMM(st.window.resumeAt)!)
        out.window = {
          pauseAt: st.window.pauseAt,
          resumeAt: st.window.resumeAt,
          timezone: tz,
          pauseUTC: new Date(pUTC).toISOString(),
          resumeUTC: new Date(rUTC).toISOString(),
        }
      }
      if (st.name === 'WARN') out.minutesToPause = st.minutesToPause
      if (S.endWindowUntil > now.getTime()) out.endWindowUntil = new Date(S.endWindowUntil).toISOString()
      out.pauseRecord = S.pauseRecord ? {
        at: S.pauseRecord.at,
        window: S.pauseRecord.window,
        pausedCount: (S.pauseRecord.paused || []).length,
        paused: (S.pauseRecord.paused || []).map((p: any) => ({ sessionId: p.sessionId, goalId: p.goalId })),
      } : null
      out.config = snapshot()
      const eligible = holidaySyncEligible()
      out.holidaySync = {
        status: eligible ? holidaySyncInfo.status : 'off',
        error: holidaySyncInfo.error || null,
        source: holidaySyncInfo.source || null,
        updatedAt: holidayCache && holidayCache.updatedAt ? holidayCache.updatedAt : null,
        years: holidayCache && holidayCache.years ? Object.keys(holidayCache.years).map(Number).sort((a: number, b: number) => a - b) : [],
      }
      return out
    }

    // ---- Host RPC (dynamic-plugin form: harness sandbox) + HTTP endpoints
    // ---- (official bundle form ONLY: same-origin webServer /save-money/*;
    //      the dynamic Client half never registers host routes).
    const harnessApi = typeof harness !== 'undefined' ? harness : null
    if (harnessApi) {
      ctx.effect(() => harnessApi.handle('save-money/status', async () => status(new Date())))
      ctx.effect(() => harnessApi.handle('save-money/configure', async (args: any) => applyConfig(unwrap(args) || {})))
    }
    const webServer = ctx.get('webServer')
    // The plugin row only injects timer, so in the official bundle form apply()
    // can run BEFORE the webServer service is registered. Register the HTTP
    // endpoints via Cordis' inject() dependency waiting — it runs the callback
    // as soon as webServer is available, so the bundled Client half never sees
    // 404s. Skipped entirely in the dynamic form (harnessApi present).
    const httpDeps = {
      status: () => status(new Date()),
      balanceQuery: () => tracker.query(),
      applyConfig,
      endWindowHandler: () => endWindowHandler(),
    }
    if (!harnessApi && webServer && typeof webServer.register === 'function') {
      ctx.effect(() => registerHttpEndpoints(webServer, httpDeps) as any)
    } else if (!harnessApi && typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (sub: any) => {
        sub.effect(() => registerHttpEndpoints(sub.get('webServer'), httpDeps) as any)
      })
    }
    // UTC instant of a window's resumeAt (handles midnight-crossing windows).
    const endWindowUntilUTC = (w: TimeWindow, tz: string, baseWc: WallClock, dayOffset: number): number => {
      const p = parseHHMM(w.pauseAt)!, r = parseHHMM(w.resumeAt)!
      const off = dayOffset + (r < p ? 1 : 0)
      const base = new Date(Date.UTC(baseWc.y, baseWc.mo - 1, baseWc.d + off))
      return wallToUTC(tz, base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), r)
    }
    // "End this save mode" — one-shot, current window only: paused →
    // immediately resumes frozen goals and clears the record; pause upcoming
    // (WARN) → cancels it; no active window → nothing happens (never touches
    // later windows). The window is skipped until its resumeAt; the persistent
    // `enabled` flag is untouched.
    const endWindowHandler = async (): Promise<any> => {
      const now = new Date()
      const raw = computeRawStateLocal(now)
      if (!raw.window) {
        console.log('[save-money] end-window: no active window')
        return { ok: false, message: 'no active pause window to end', ...status(now) }
      }
      const tz = raw.window.timezone || cfg.timezone
      const wc = wallClock(tz, now)
      S.endWindowUntil = endWindowUntilUTC(raw.window, tz, wc, 0)
      S.endWindowKey = windowKey(raw.window, tz)
      if (S.lastStateKey.split(':')[0] === 'PAUSED') {
        S.lastStateKey = 'NORMAL'
        goals.unfreeze()
      }
      gate.wakeGateWaiters() // the gate is now open (endWindowUntil), release immediately
      console.log('[save-money] ended save mode for this window until ' + new Date(S.endWindowUntil).toISOString())
      return status(new Date())
    }
    if (harnessApi) {
      ctx.effect(() => harnessApi.handle('save-money/end-window', async () => endWindowHandler()))
    }

    // ---- Account balance (src/balance-host.ts transport +
    //      src/balance-tracker.ts sampling/persist/query) ----
    // The balance display is opt-in (cfg.showBalance, persisted, default off):
    // when off, the query reports unavailable so the UI hides the balance.
    // Every failure returns ok:false and never throws.
    const tracker = createBalanceTracker(ctx, S, { getFs, getCfg: () => cfg, sandbox: !!harnessApi })
    // Pick up a late fs for the balance history (the config no longer depends
    // on fs). Registered after tracker creation so an immediately-ready fs
    // never touches tracker before initialization.
    if (typeof ctx.inject === 'function') {
      const inject: (deps: string[], callback: (sub: any) => void) => any = ctx.inject.bind(ctx)
      ctx.effect(() => inject(['fs'], (sub: any) => {
        sub.effect(() => {
          loadTrackerOnce()
          if (cfg.reconcileOnStart && !didBootReconcile) {
            didBootReconcile = true
            const r = goals.reconcile()
            if (r.restored > 0) console.log('[save-money] late-fs reconcile restored ' + r.restored + ' goal(s)')
          }
        })
      }))
    }
    // Unload: force-flush the dirty history (async best-effort).
    ctx.effect(() => {
      return () => {
        if (S.historyDirty) void tracker.persist()
      }
    })
    // Backend 5-minute sampler: only while the balance display is on
    // (skipped when off — no upstream requests are produced).
    ctx.effect(() => {
      const dispose = timer!.interval(() => {
        if (cfg.showBalance) void tracker.sample()
      }, 300000)
      return () => {
        try { dispose() } catch (e) { /* unload must never throw */ }
      }
    })
    // Write throttle: same 5-minute cadence as the sampler; only writes when
    // dirty (less disk IO).
    ctx.effect(() => {
      const dispose = timer!.interval(() => {
        if (S.historyDirty) void tracker.persist()
      }, 300000)
      return () => {
        try { dispose() } catch (e) { /* unload must never throw */ }
      }
    })
    if (harnessApi) {
      ctx.effect(() => harnessApi.handle('save-money/balance', async () => tracker.query()))
    }

    // ---- Dynamic tools (src/host-tools.ts) ----
    createToolRegistrar({
      harnessApi,
      ctx,
      status: () => status(new Date()),
      configure: (args: any) => applyConfig(unwrap(args) || {}),
      onTick: () => { onTick(new Date()) },
      endWindowHandler,
    })
}
