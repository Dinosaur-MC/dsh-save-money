/**
 * dsh-save-money — Config controller (single source of truth for settings).
 *
 * Settings live in the active profile's patch YAML (the Loader row config).
 * The Host plugin receives that row config through apply(ctx, config) and
 * persists edits through DSH's optional configEditor service
 * (ctx.configEditor.edit -> current profile's cordis.patch.yml, or the home
 * patch when a home override owns the row). No workspace JSON file and no
 * pointer file are read or written: profiles are isolated by construction.
 *
 * Extracted from src/host.ts so the validation/merge helpers are independently
 * testable. Inlined into the Host plugin body at build time (scripts/build.js)
 * — exports factories and plain functions only; host.ts calls createConfig().
 */

/** Language choice: 'auto' follows the browser; the rest are explicit locales. */
type LangChoice = 'auto' | 'zh' | 'zh-TW' | 'en' | 'de' | 'fr' | 'es' | 'it' | 'pt' | 'ja' | 'ko'

/** Per-model-tier save-mode toggles (v1.4.4). Checked = paused in windows.
 * Groups: official (deepseek-official) and "other" (EVERY non-official
 * provider: opencode go/zen, relays, …), each with flash / pro / vision. */
export interface ModelApply {
  'official-flash': boolean
  'official-pro': boolean
  'official-vision': boolean
  'other-flash': boolean
  'other-pro': boolean
  'other-vision': boolean
}

export interface SaveMoneyConfig {
  enabled: boolean
  timezone: string
  warnMinutes: number
  windows: TimeWindow[]
  reconcileOnStart: boolean
  lang: LangChoice
  showBalance: boolean
  modelApply: ModelApply
  /** Global weekday switch (ISO 1-7): saving only applies on these days.
   * Default Mon–Fri (weekends are off-peak all day under the 2026-08-23
   * pricing rule, so no window pauses on Sat/Sun). */
  activeDays: number[]
  /** Built-in statutory holiday calendar: 'none' or 'CN'. 'CN' skips China
   * statutory holidays and weekends (including makeup workdays) in Beijing time. */
  holidayCalendar: HolidayCalendar
  /** Extra holiday dates (YYYY-MM-DD): skip saving on these days. */
  customHolidays: string[]
  /** Extra adjusted workdays (YYYY-MM-DD): count as working days. */
  customWorkdays: string[]
  /** Whether to fetch the yearly official holiday schedule (holiday-cn) and cache it. */
  holidayAutoUpdate: boolean
  /** Optional custom URL/template for the yearly schedule JSON ({year} placeholder). Empty = built-in mirrors. */
  holidayUpdateUrl: string
}

/** Defaults: official flash/pro/vision apply (paused); other tiers exempt;
 * Mon–Fri active. */
export const CONFIG_DEFAULTS: SaveMoneyConfig = {
  enabled: false,
  timezone: 'Asia/Shanghai',
  warnMinutes: 5,
  windows: [],
  reconcileOnStart: true,
  lang: 'auto',
  showBalance: false,
  modelApply: {
    'official-flash': true,
    'official-pro': true,
    'official-vision': true,
    'other-flash': false,
    'other-pro': false,
    'other-vision': false,
  },
  activeDays: [1, 2, 3, 4, 5],
  holidayCalendar: 'CN',
  customHolidays: [],
  customWorkdays: [],
  holidayAutoUpdate: true,
  holidayUpdateUrl: '',
}

export const LANGS: LangChoice[] = ['auto', 'zh', 'zh-TW', 'en', 'de', 'fr', 'es', 'it', 'pt', 'ja', 'ko']
export const MODEL_APPLY_KEYS = ['official-flash', 'official-pro', 'official-vision', 'other-flash', 'other-pro', 'other-vision'] as const
/** Legacy v1.4.1-1.4.3 keys migrated to the new "other" group (v1.4.4). */
export const LEGACY_APPLY_KEYS: Record<string, keyof ModelApply> = {
  'opencode-flash': 'other-flash',
  'opencode-pro': 'other-pro',
}

/** All weekdays (ISO 1-7) for validation/UI. */
export const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

// Pure time helpers inlined from src/core.ts at build time — the `import`
// below keeps dist/config.js a runnable ESM module for the unit tests; the
// inline pass strips the import line (scripts/build.js stripExports) so the
// same-scope core helpers resolve at runtime inside the plugin body.
import { isValidTz, validateWindows } from './core.js'
import type { TimeWindow } from './core.js'
import { isValidDateKey, normalizeDateList } from './holidays.js'
import type { HolidayCalendar } from './holidays.js'

declare const console: any
declare const process: any

/** DSH user dir (~/.dsh): exists on Windows / macOS / Linux (balance history lives here). */
export function dshHome(): string {
  try {
    const h = (typeof process !== 'undefined' && process && process.env)
      ? (process.env.DSH_HOME || process.env.USERPROFILE || process.env.HOME)
      : ''
    return typeof h === 'string' && h.length > 0 ? h.replace(/[\\/]+$/, '') : ''
  } catch (e) { return '' }
}

/** Fresh deep copy of the defaults (never share mutable arrays/objects). */
export function cloneDefaults(): SaveMoneyConfig {
  return {
    ...CONFIG_DEFAULTS,
    windows: [],
    modelApply: { ...CONFIG_DEFAULTS.modelApply },
    activeDays: [...CONFIG_DEFAULTS.activeDays],
    customHolidays: [],
    customWorkdays: [],
  }
}

function isVolatileRef(value: any): boolean {
  return !!value && typeof value === 'object' && typeof value.get === 'function'
}

/** True when the Loader handed us a schema-parsed config with volatile refs. */
export function hasVolatileConfig(raw: any): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  for (const key of Object.keys(raw)) {
    if (isVolatileRef((raw as any)[key])) return true
  }
  return false
}

/**
 * Read config values for one operation from either a plain config object
 * (dynamic-plugin / tests) or the Loader's parsed volatile references. Never
 * retain these values across operations when the input is volatile.
 */
export function readConfigInput(raw: any): any {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const out: any = {}
  for (const key of Object.keys(raw)) {
    const value = (raw as any)[key]
    out[key] = isVolatileRef(value) ? value.get() : value
  }
  return out
}

/** Deep-copy one config so callers can never mutate the live object. */
export function cloneConfig(c: SaveMoneyConfig): SaveMoneyConfig {
  return {
    enabled: c.enabled,
    timezone: c.timezone,
    warnMinutes: c.warnMinutes,
    reconcileOnStart: c.reconcileOnStart,
    lang: c.lang,
    showBalance: c.showBalance,
    modelApply: { ...c.modelApply },
    activeDays: [...c.activeDays],
    holidayCalendar: c.holidayCalendar,
    customHolidays: [...c.customHolidays],
    customWorkdays: [...c.customWorkdays],
    holidayAutoUpdate: c.holidayAutoUpdate,
    holidayUpdateUrl: c.holidayUpdateUrl,
    windows: c.windows.map((w) => ({ ...w, ...(w.days !== undefined ? { days: [...w.days] } : {}) })),
  }
}

/**
 * Tolerant read of a row config (preserves the old load semantics: each
 * malformed field is ignored and keeps its default while valid fields are
 * adopted). Used for the config handed to apply(ctx, config); strict writes go
 * through applyConfigPatch.
 */
export function coerceConfig(raw: any): SaveMoneyConfig {
  raw = readConfigInput(raw)
  const next = cloneDefaults()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return next
  if (typeof raw.enabled === 'boolean') next.enabled = raw.enabled
  if (typeof raw.timezone === 'string' && isValidTz(raw.timezone)) next.timezone = raw.timezone
  if (typeof raw.warnMinutes === 'number' && Number.isFinite(raw.warnMinutes) && raw.warnMinutes >= 0) next.warnMinutes = raw.warnMinutes
  if (typeof raw.reconcileOnStart === 'boolean') next.reconcileOnStart = raw.reconcileOnStart
  if (typeof raw.showBalance === 'boolean') next.showBalance = raw.showBalance
  if (LANGS.includes(raw.lang)) next.lang = raw.lang
  if (Array.isArray(raw.windows)) {
    const v = validateWindows(raw.windows, next.timezone)
    if (v.ok) {
      next.windows = raw.windows.map((w: TimeWindow) => {
        const out: any = { ...w }
        if (Array.isArray(w && (w as any).days)) out.days = [...(w as any).days]
        return out
      })
    }
  }
  // modelApply: only adopt tiers the user actually saved (boolean per tier;
  // broken/missing tiers keep the default). Legacy v1.4.1-1.4.3 keys
  // (opencode-*) migrate to the new "other" group so choices survive.
  if (raw.modelApply && typeof raw.modelApply === 'object') {
    const ma: any = { ...next.modelApply }
    for (const key of MODEL_APPLY_KEYS) {
      if (typeof raw.modelApply[key] === 'boolean') ma[key] = raw.modelApply[key]
    }
    for (const legacy of Object.keys(LEGACY_APPLY_KEYS)) {
      const target = LEGACY_APPLY_KEYS[legacy]
      if (typeof raw.modelApply[legacy] === 'boolean' && typeof raw.modelApply[target] !== 'boolean') {
        ma[target] = raw.modelApply[legacy]
      }
    }
    next.modelApply = ma
  }
  // Global weekday switch: valid 1-7 ints; empty array is allowed (= never
  // pause); invalid entries are dropped (old load semantics).
  if (Array.isArray(raw.activeDays)) {
    next.activeDays = raw.activeDays.filter((d: any) => Number.isInteger(d) && d >= 1 && d <= 7)
  }
  if (raw.holidayCalendar === 'none' || raw.holidayCalendar === 'CN') next.holidayCalendar = raw.holidayCalendar
  if (Array.isArray(raw.customHolidays)) next.customHolidays = normalizeDateList(raw.customHolidays)
  if (Array.isArray(raw.customWorkdays)) next.customWorkdays = normalizeDateList(raw.customWorkdays)
  if (typeof raw.holidayAutoUpdate === 'boolean') next.holidayAutoUpdate = raw.holidayAutoUpdate
  if (typeof raw.holidayUpdateUrl === 'string' && isHolidayUpdateUrl(raw.holidayUpdateUrl)) {
    next.holidayUpdateUrl = raw.holidayUpdateUrl.trim()
  }
  return next
}

/** A holiday update URL: empty (built-in mirrors) or an http(s) URL template with optional {year}. */
export function isHolidayUpdateUrl(value: any): boolean {
  if (typeof value !== 'string') return false
  const v = value.trim()
  if (v === '') return true
  if (v.length > 500 || /\s/.test(v)) return false
  return /^https?:\/\/\S+$/i.test(v)
}

export interface ConfigPatchResult {
  ok: boolean
  error?: string
  config?: SaveMoneyConfig
}

/**
 * Strictly apply a partial config patch to a base config with full
 * validation. Unknown patch keys are whitelisted away; modelApply merges per
 * tier (and migrates legacy opencode-* keys, new key winning when both are
 * present); windows/activeDays/timezone/warnMinutes are validated exactly as
 * the old JSON persistence path did.
 */
export function applyConfigPatch(base: SaveMoneyConfig, patch: any): ConfigPatchResult {
  const p: any = (patch && typeof patch === 'object' && !Array.isArray(patch)) ? patch : {}
  const next: any = cloneConfig(base)
  for (const key of ['enabled', 'timezone', 'warnMinutes', 'windows', 'reconcileOnStart', 'lang', 'showBalance', 'modelApply', 'activeDays', 'holidayCalendar', 'customHolidays', 'customWorkdays', 'holidayAutoUpdate', 'holidayUpdateUrl'] as const) {
    if (p[key] !== undefined) next[key] = p[key]
  }
  if (next.windows === undefined) next.windows = []
  if (next.enabled !== undefined && typeof next.enabled !== 'boolean') {
    return { ok: false, error: 'enabled must be a boolean' }
  }
  if (next.reconcileOnStart !== undefined && typeof next.reconcileOnStart !== 'boolean') {
    return { ok: false, error: 'reconcileOnStart must be a boolean' }
  }
  if (next.activeDays !== undefined) {
    if (!Array.isArray(next.activeDays) ||
        !next.activeDays.every((d: any) => Number.isInteger(d) && d >= 1 && d <= 7)) {
      return { ok: false, error: 'activeDays must be an array of 1-7 (may be empty = never pause)' }
    }
  }
  if (next.holidayCalendar !== undefined && next.holidayCalendar !== 'none' && next.holidayCalendar !== 'CN') {
    return { ok: false, error: "holidayCalendar must be 'none' or 'CN'" }
  }
  for (const key of ['customHolidays', 'customWorkdays'] as const) {
    if (next[key] === undefined) continue
    if (!Array.isArray(next[key])) {
      return { ok: false, error: key + ' must be an array of YYYY-MM-DD dates' }
    }
    const seen = new Set<string>()
    const list: string[] = []
    for (const item of next[key]) {
      const value = typeof item === 'string' ? item.trim() : item
      if (!isValidDateKey(value)) {
        return { ok: false, error: key + ' must contain valid YYYY-MM-DD dates' }
      }
      if (!seen.has(value)) {
        seen.add(value)
        list.push(value)
      }
    }
    list.sort()
    next[key] = list
  }
  if (Array.isArray(next.customHolidays) && Array.isArray(next.customWorkdays)) {
    const workdays = new Set<string>(next.customWorkdays)
    const conflict = next.customHolidays.find((d: string) => workdays.has(d))
    if (conflict) {
      return { ok: false, error: 'date is in both customHolidays and customWorkdays: ' + conflict }
    }
  }
  if (next.holidayAutoUpdate !== undefined && typeof next.holidayAutoUpdate !== 'boolean') {
    return { ok: false, error: 'holidayAutoUpdate must be a boolean' }
  }
  if (next.holidayUpdateUrl !== undefined) {
    if (!isHolidayUpdateUrl(next.holidayUpdateUrl)) {
      return { ok: false, error: 'holidayUpdateUrl must be empty or an http(s) URL (optional {year} placeholder)' }
    }
    next.holidayUpdateUrl = next.holidayUpdateUrl.trim()
  }
  const v = validateWindows(next.windows, next.timezone)
  if (!v.ok) return { ok: false, error: v.error }
  if (next.timezone !== undefined && (typeof next.timezone !== 'string' || !isValidTz(next.timezone))) {
    return { ok: false, error: 'invalid IANA timezone: ' + next.timezone }
  }
  if (next.warnMinutes !== undefined && (!Number.isFinite(next.warnMinutes) || next.warnMinutes < 0)) {
    return { ok: false, error: 'warnMinutes must be >= 0' }
  }
  if (next.showBalance !== undefined && typeof next.showBalance !== 'boolean') {
    return { ok: false, error: 'showBalance must be a boolean' }
  }
  if (next.modelApply !== undefined) {
    if (!next.modelApply || typeof next.modelApply !== 'object') {
      return { ok: false, error: 'modelApply must be an object' }
    }
    for (const key of MODEL_APPLY_KEYS) {
      if (next.modelApply[key] !== undefined && typeof next.modelApply[key] !== 'boolean') {
        return { ok: false, error: 'modelApply.' + key + ' must be a boolean' }
      }
    }
  }
  if (next.lang !== undefined && !LANGS.includes(next.lang)) {
    return { ok: false, error: 'lang must be one of auto/zh/zh-TW/en/de/fr/es/it/pt/ja/ko' }
  }
  // modelApply per-tier merge: a patch only overrides the tiers it names, so
  // { modelApply: { 'other-pro': true } } keeps the official tiers.
  if (p.modelApply && typeof p.modelApply === 'object') {
    const merged: Record<string, boolean> = { ...base.modelApply }
    for (const key of MODEL_APPLY_KEYS) {
      if (typeof p.modelApply[key] === 'boolean') merged[key] = p.modelApply[key]
    }
    for (const legacy of Object.keys(LEGACY_APPLY_KEYS)) {
      const target = LEGACY_APPLY_KEYS[legacy]
      if (typeof p.modelApply[legacy] === 'boolean' && typeof p.modelApply[target] !== 'boolean') {
        merged[target] = p.modelApply[legacy]
      }
    }
    next.modelApply = merged
  }
  return { ok: true, config: cloneConfig(next) }
}

/** Normalized slash path for row-name matching (Windows/Linux/URL-ish forms). */
function normalizeRowName(name: any): string {
  return typeof name === 'string' ? name.replace(/\\/g, '/') : ''
}

/**
 * Recognize this plugin's Loader row across install forms:
 *   - bundle patch id "save-money" (options.id)
 *   - link / --patch name "dsh-save-money"
 *   - absolute or relative path ".../dsh-save-money/plugin/index.js"
 *   - the exact Loader entry handed to this plugin instance (ctx.fiber.entry)
 *     when its name is a plugin/index.js path under an arbitrary directory.
 */
export function isSaveMoneyRow(entry: any, hint?: any): boolean {
  const options = entry && entry.options
  if (!options) return false
  if (options.id === 'save-money') return true
  const name = normalizeRowName(options.name)
  if (name === 'dsh-save-money' || name === 'save-money') return true
  if (/(^|\/)dsh-save-money(\/|$)/i.test(name)) return true
  if (entry === hint && /(^|\/)plugin\/index\.js$/i.test(name)) return true
  return false
}

/**
 * Locate the single addressable config row for this plugin. Missing or
 * ambiguous rows are reported as errors so a write never guesses a profile
 * row and never touches another plugin's configuration.
 */
export function findSaveMoneyEntry(entries: any[], hint?: any): { ok: true; entry: any } | { ok: false; error: string } {
  const list = Array.isArray(entries) ? entries : []
  const matches = list.filter((entry) => isSaveMoneyRow(entry, hint))
  if (matches.length === 1) return { ok: true, entry: matches[0] }
  if (matches.length === 0) {
    return { ok: false, error: 'save-money configuration row was not found in this profile (cannot save)' }
  }
  return { ok: false, error: 'save-money configuration row is ambiguous: ' + matches.length + ' matching rows in this profile (cannot save)' }
}

/** Directory part of a path without importing node:path (sandbox-safe). */
export function dirOfPath(p: string): string {
  const s = String(p || '').replace(/[\\/]+$/, '')
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  return i > 0 ? s.slice(0, i) : ''
}

export interface ConfigDeps {
  /** DSH optional configEditor service (may be absent / late). */
  getConfigEditor(): any
  /** Loader entry of this plugin instance (ctx.fiber.entry), if exposed. */
  getEntry?(): any
  /** Called after a successful save that may open the gate. */
  onConfigOpened?: () => void
}

/** True for errors caused by the row being replaced while a save was in flight. */
export function isRetryableEntryError(message: string): boolean {
  return /no longer available|changed during reload|changed during the edit/i.test(String(message || ''))
}

/**
 * Create the config controller bound to one plugin instance.
 *
 * `initialRaw` is the row config Cordis/Loader handed to apply(ctx, config).
 * The returned controller owns the mutable live config and the validated save
 * path through configEditor.edit. Saves are serialized per instance and
 * re-resolved through editor.entries() on every attempt so a Loader reload
 * that replaces the entry object cannot wedge or target a stale row.
 */
export function createConfig(initialRaw: any, deps: ConfigDeps) {
  const liveRaw = initialRaw
  const cfgRef: { cfg: SaveMoneyConfig } = { cfg: coerceConfig(liveRaw) }
  let configLoaded = !!(liveRaw && typeof liveRaw === 'object' && !Array.isArray(liveRaw) && Object.keys(liveRaw).length > 0)
  let queue: Promise<any> = Promise.resolve()

  const getEditor = (): any => {
    try {
      const ed = deps.getConfigEditor && deps.getConfigEditor()
      return ed || undefined
    } catch (e) { return undefined }
  }
  const editorInfo = () => {
    const editor = getEditor()
    const path = editor && typeof editor.documentPath === 'string' ? editor.documentPath : ''
    return { editor, path, dir: path ? dirOfPath(path) : '' }
  }
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }
  const snapshotOf = (c: SaveMoneyConfig) => cloneConfig(c)
  const snapshot = () => snapshotOf(cfgRef.cfg)

  /**
   * Re-read the Loader's volatile references after a volatile-only patch
   * update. Returns true when the effective config changed. Plain configs
   * (dynamic-plugin form / tests without a volatile schema) return false.
   */
  function syncFromLive(): boolean {
    if (!hasVolatileConfig(liveRaw)) return false
    const next = coerceConfig(liveRaw)
    if (JSON.stringify(next) === JSON.stringify(cfgRef.cfg)) return false
    Object.assign(cfgRef.cfg, next)
    return true
  }

  async function saveWithEditor(patch: any): Promise<any> {
    let lastError: any = null
    for (let attempt = 0; attempt < 2; attempt++) {
      const editor = getEditor()
      if (!editor || typeof editor.edit !== 'function' || typeof editor.entries !== 'function') {
        return {
          ok: false,
          error: 'configEditor service is unavailable; configuration cannot be saved in this profile',
        }
      }
      let entries: any[]
      try { entries = editor.entries() } catch (e: any) {
        return { ok: false, error: 'cannot read profile configuration rows: ' + String((e && e.message) || e) }
      }
      const located = findSaveMoneyEntry(entries, deps.getEntry ? deps.getEntry() : undefined)
      if (!located.ok) {
        console.error('[save-money] ' + located.error)
        return { ok: false, error: located.error }
      }
      const entry = located.entry
      let saved: SaveMoneyConfig | null = null
      let validationError = ''
      try {
        await editor.edit(entry, (current: any, inherited: any) => {
          // current = the row's live composed config; fall back to the
          // inherited layer when the row override is empty.
          const baseRaw = (current && typeof current === 'object' && !Array.isArray(current) && Object.keys(current).length > 0)
            ? current
            : inherited
          const result = applyConfigPatch(coerceConfig(baseRaw), patch)
          if (!result.ok || !result.config) {
            validationError = result.error || 'invalid configuration'
            const err: any = new Error(validationError)
            err.code = 'CONFIG_INVALID'
            throw err
          }
          saved = result.config
          return snapshotOf(saved)
        })
      } catch (e: any) {
        const msg = String((e && e.message) || e)
        if (validationError) return { ok: false, error: validationError }
        if ((e && e.code) === 'CONFIG_INVALID') return { ok: false, error: msg }
        lastError = e
        if (attempt === 0 && isRetryableEntryError(msg)) continue
        console.error('[save-money] config save failed: ' + msg)
        return { ok: false, error: 'configuration save failed: ' + msg }
      }
      if (!saved) return { ok: false, error: 'configuration save did not produce a config' }
      // With a volatile schema the Loader committed the new values into the
      // running references during reconcile; read those back. Plain configs
      // (dynamic-plugin form / mocks) use the validated save result.
      Object.assign(cfgRef.cfg, hasVolatileConfig(liveRaw) ? coerceConfig(liveRaw) : snapshotOf(saved))
      configLoaded = true
      if (deps.onConfigOpened) {
        try { deps.onConfigOpened() } catch (e) { /* gate wake must never fail a save */ }
      }
      console.log('[save-money] config saved to ' + (typeof editor.documentPath === 'string' && editor.documentPath ? editor.documentPath : 'profile patch'))
      return { ok: true, config: snapshotOf(saved) }
    }
    return { ok: false, error: 'configuration save failed: ' + String((lastError && lastError.message) || lastError) }
  }

  /** Validate + persist a partial config patch. Serialized; never writes JSON. */
  async function applyPatchToConfig(patch: any): Promise<any> {
    const p: any = (patch && typeof patch === 'object' && !Array.isArray(patch)) ? patch : {}
    // Fast rejection before touching the editor; validated again under the
    // editor's lock against the live row config.
    const pre = applyConfigPatch(cfgRef.cfg, p)
    if (!pre.ok) return { ok: false, error: pre.error }
    // No-op edits (e.g. clicking a switch that is already in that state) must
    // not pay for the costly configEditor reconcile/reload.
    if (pre.config && JSON.stringify(pre.config) === JSON.stringify(snapshot())) {
      return { ok: true, config: snapshot(), unchanged: true }
    }
    return enqueue(() => saveWithEditor(p))
  }

  return {
    get cfg(): SaveMoneyConfig { return cfgRef.cfg },
    get configLoaded(): boolean { return configLoaded },
    get configPath(): string { return editorInfo().path },
    get configDir(): string { return editorInfo().dir },
    get configEditorAvailable(): boolean { return !!editorInfo().editor },
    get hasLiveConfig(): boolean { return hasVolatileConfig(liveRaw) },
    syncFromLive,
    apply: applyPatchToConfig,
    snapshot,
  }
}
