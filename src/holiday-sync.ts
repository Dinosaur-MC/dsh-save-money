/**
 * dsh-save-money — Dynamic holiday schedule sync helpers.
 *
 * The extended days off and adjusted workdays are announced yearly by the
 * State Council; holiday-cn (NateScarlet, MIT) republishes them as one JSON
 * file per year. These pure helpers parse, validate, merge and cache that
 * official annual data (host.ts owns network fetch + disk cache + scheduling).
 *
 * Inlined into the Host plugin body at build time (scripts/build.js); dist/
 * holiday-sync.js stays a runnable ESM module for the unit tests.
 */

import { isValidDateKey } from './holidays.js'

declare const fetch: any
declare const setTimeout: any
declare const clearTimeout: any
declare const AbortController: any

export interface HolidayYearData {
  year: number
  papers: string[]
  /** YYYY-MM-DD -> holiday name (isOffDay: true) */
  holidays: Record<string, string>
  /** YYYY-MM-DD -> adjusted working day name (isOffDay: false) */
  workdays: Record<string, string>
}

export interface HolidayCache {
  version: 1
  updatedAt: string | null
  years: Record<string, HolidayYearData>
  sources?: Record<string, string>
}

export interface HolidaySource {
  url: string
  expectedYear?: number
}

export interface HolidaySyncResult {
  data?: HolidayYearData
  source?: string
  error?: string
}

/** Retry interval after a failed fetch of a missing year (24 hours). */
export const HOLIDAY_RETRY_MS = 24 * 60 * 60 * 1000

/** Maximum number of retries after the initial failed attempt for one year. */
export const HOLIDAY_MAX_RETRIES = 7

/** Extra random spread added to each retry interval (0-6 hours). */
export const HOLIDAY_RETRY_JITTER_MS = 6 * 60 * 60 * 1000

/** Random delay applied before the first startup sync (0-30 seconds). */
export const HOLIDAY_BOOT_JITTER_MS = 30 * 1000

/** Maximum number of years kept in the holiday cache (the latest two). */
export const HOLIDAY_MAX_YEARS = 2

function clampRandom(random: () => number): number {
  const value = Number(typeof random === 'function' ? random() : Math.random())
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

/**
 * Delay before the next retry: 24 hours plus a random 0-6 hour jitter so
 * retries do not pile up at the same instant across runs. `failures` is the
 * number of failed attempts so far (1 after the initial attempt failed).
 */
export function holidayRetryDelayMs(failures: number, random: () => number = Math.random): number {
  const spread = Math.floor(clampRandom(random) * HOLIDAY_RETRY_JITTER_MS)
  return HOLIDAY_RETRY_MS + spread
}

/** Random startup delay (0-30 seconds) so clients do not all fetch at once. */
export function holidayBootDelayMs(random: () => number = Math.random): number {
  return Math.floor(clampRandom(random) * HOLIDAY_BOOT_JITTER_MS)
}

/**
 * Which years may be requested at the given wall-clock date. The current year
 * is always allowed (the Host fetches it immediately when missing). The next
 * year is only pre-fetched in late December (Dec 21-31). A fixed custom URL
 * without {year} serves one dataset, so only the current year is requested.
 */
export function holidayFetchYears(clock: { y: number; mo: number; d: number }, customUrl?: string): number[] {
  const years = [clock.y]
  const custom = typeof customUrl === 'string' ? customUrl.trim() : ''
  if (custom && !custom.includes('{year}')) return years
  if (clock.mo === 12 && clock.d >= 21) years.push(clock.y + 1)
  return years
}

/** Default public dataset mirrors (holiday-cn, generated from State Council notices). */
export const HOLIDAY_SOURCE_TEMPLATES = [
  'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json',
  'https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json',
  'https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json',
]

export function defaultHolidaySourceTemplates(): string[] {
  return HOLIDAY_SOURCE_TEMPLATES.slice()
}

/**
 * Build the fetch sources for one year. A custom URL may contain the
 * `{year}` placeholder; without it the URL is fetched once and its dataset's
 * own year is used.
 */
export function holidaySources(customUrl: any, year: number): HolidaySource[] {
  const custom = typeof customUrl === 'string' ? customUrl.trim() : ''
  if (custom) {
    if (custom.includes('{year}')) return [{ url: custom.split('{year}').join(String(year)), expectedYear: year }]
    return [{ url: custom }]
  }
  return HOLIDAY_SOURCE_TEMPLATES.map((template) => ({
    url: template.split('{year}').join(String(year)),
    expectedYear: year,
  }))
}

/** Parse + validate one holiday-cn year file. Malformed input returns null. */
export function parseHolidayYearDataset(json: any, expectedYear?: number): HolidayYearData | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const year = Number(json.year)
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null
  if (expectedYear !== undefined && year !== expectedYear) return null
  if (!Array.isArray(json.days)) return null
  const holidays: Record<string, string> = {}
  const workdays: Record<string, string> = {}
  let valid = 0
  for (const row of json.days) {
    if (!row || typeof row !== 'object') continue
    const date = typeof row.date === 'string' ? row.date.trim() : ''
    if (!isValidDateKey(date)) continue
    const dayYear = Number(date.slice(0, 4))
    if (dayYear < year - 1 || dayYear > year + 1) continue
    if (typeof row.isOffDay !== 'boolean') continue
    const rawName = typeof row.name === 'string' ? row.name.trim() : ''
    if (row.isOffDay) {
      holidays[date] = rawName || '节假日'
    } else {
      workdays[date] = rawName ? (rawName.endsWith('调休') ? rawName : rawName + '调休') : '调休上班日'
    }
    valid++
  }
  if (valid === 0) return null
  const papers = Array.isArray(json.papers) ? json.papers.filter((p: any) => typeof p === 'string') : []
  return { year, papers, holidays, workdays }
}

/**
 * Keep at most the latest `maxYears` years in the cache, dropping older year
 * entries and their source records. Returns a new cache object.
 */
export function trimHolidayCache(cache: HolidayCache, maxYears: number = HOLIDAY_MAX_YEARS): HolidayCache {
  const limit = Math.max(1, Math.floor(Number(maxYears) || HOLIDAY_MAX_YEARS))
  const keys = Object.keys(cache.years || {}).sort((a, b) => Number(b) - Number(a))
  const keep = keys.slice(0, limit)
  if (keep.length === keys.length) return cache
  const years: Record<string, HolidayYearData> = {}
  for (const key of keep) years[key] = cache.years[key]
  const trimmed: HolidayCache = { version: 1, updatedAt: cache.updatedAt ?? null, years }
  if (cache.sources) {
    const sources: Record<string, string> = {}
    for (const key of keep) if (typeof cache.sources[key] === 'string') sources[key] = cache.sources[key]
    trimmed.sources = sources
  }
  return trimmed
}

/** Return a new cache with one year's data merged (keeps at most the latest two years). */
export function mergeHolidayYear(cache: HolidayCache | null | undefined, data: HolidayYearData, source?: string, at?: string): HolidayCache {
  const base: HolidayCache = cache && cache.version === 1 && cache.years ? cache : { version: 1, updatedAt: null, years: {} }
  const years: Record<string, HolidayYearData> = { ...base.years }
  years[String(data.year)] = {
    year: data.year,
    papers: data.papers.slice(),
    holidays: { ...data.holidays },
    workdays: { ...data.workdays },
  }
  const sources: Record<string, string> = { ...(base.sources || {}) }
  if (typeof source === 'string' && source.length > 0) sources[String(data.year)] = source
  return trimHolidayCache({
    version: 1,
    updatedAt: typeof at === 'string' ? at : base.updatedAt,
    years,
    sources,
  })
}

/** Parse a persisted cache file; malformed entries are dropped defensively. */
export function parseHolidayCache(text: any): HolidayCache | null {
  if (typeof text !== 'string' || text.length === 0) return null
  let json: any
  try {
    json = JSON.parse(text)
  } catch (e) {
    return null
  }
  if (!json || typeof json !== 'object' || json.version !== 1 || !json.years || typeof json.years !== 'object') return null
  const years: Record<string, HolidayYearData> = {}
  for (const key of Object.keys(json.years)) {
    const year = Number(key)
    if (!Number.isInteger(year) || year < 1900 || year > 2200) continue
    const raw = json.years[key]
    if (!raw || typeof raw !== 'object') continue
    const holidays: Record<string, string> = {}
    const workdays: Record<string, string> = {}
    if (raw.holidays && typeof raw.holidays === 'object') {
      for (const date of Object.keys(raw.holidays)) {
        if (isValidDateKey(date) && typeof raw.holidays[date] === 'string') holidays[date] = raw.holidays[date]
      }
    }
    if (raw.workdays && typeof raw.workdays === 'object') {
      for (const date of Object.keys(raw.workdays)) {
        if (isValidDateKey(date) && typeof raw.workdays[date] === 'string') workdays[date] = raw.workdays[date]
      }
    }
    if (Object.keys(holidays).length === 0 && Object.keys(workdays).length === 0) continue
    years[String(year)] = {
      year,
      papers: Array.isArray(raw.papers) ? raw.papers.filter((p: any) => typeof p === 'string') : [],
      holidays,
      workdays,
    }
  }
  if (Object.keys(years).length === 0) return null
  const cache: HolidayCache = {
    version: 1,
    updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : null,
    years,
  }
  if (json.sources && typeof json.sources === 'object') {
    const sources: Record<string, string> = {}
    for (const key of Object.keys(json.sources)) {
      if (typeof json.sources[key] === 'string') sources[key] = json.sources[key]
    }
    cache.sources = sources
  }
  return cache
}

export function serializeHolidayCache(cache: HolidayCache): string {
  return JSON.stringify({
    version: 1,
    updatedAt: cache.updatedAt ?? null,
    years: cache.years || {},
    ...(cache.sources ? { sources: cache.sources } : {}),
  }, null, 2) + '\n'
}

/** Flatten all cached years into date -> name maps for the state machine. */
export function flattenHolidayCache(cache: HolidayCache | null | undefined): { holidays: Record<string, string>; workdays: Record<string, string> } {
  const holidays: Record<string, string> = {}
  const workdays: Record<string, string> = {}
  if (!cache || !cache.years) return { holidays, workdays }
  const years = Object.keys(cache.years).sort()
  for (const key of years) {
    const yearData = cache.years[key]
    if (!yearData) continue
    if (yearData.holidays) for (const d of Object.keys(yearData.holidays)) holidays[d] = yearData.holidays[d]
    if (yearData.workdays) for (const d of Object.keys(yearData.workdays)) workdays[d] = yearData.workdays[d]
  }
  return { holidays, workdays }
}

/**
 * Fetch one year's official schedule, trying each source in order. Network
 * errors, non-2xx responses, invalid JSON and invalid datasets fall through
 * to the next source; never throws.
 */
export async function fetchHolidayYear(
  year: number,
  sources: HolidaySource[],
  fetchImpl?: any,
  timeoutMs: number = 8000,
): Promise<HolidaySyncResult> {
  const f = typeof fetchImpl === 'function' ? fetchImpl : (typeof fetch === 'function' ? fetch : undefined)
  if (typeof f !== 'function') return { error: 'fetch unavailable' }
  let lastError = ''
  for (const source of sources) {
    let controller: any = null
    let timer: any = null
    try {
      controller = typeof AbortController === 'function' ? new AbortController() : null
      if (controller && typeof setTimeout === 'function') {
        timer = setTimeout(() => {
          try { controller.abort() } catch (e) { /* ignore */ }
        }, timeoutMs)
      }
      let res: any
      try {
        res = await f(source.url, {
          signal: controller ? controller.signal : undefined,
          headers: { accept: 'application/json' },
        })
      } finally {
        if (timer !== null) {
          try { clearTimeout(timer) } catch (e) { /* ignore */ }
        }
      }
      if (!res || !res.ok) {
        lastError = 'HTTP ' + String(res && res.status !== undefined ? res.status : '?')
        continue
      }
      let json: any
      try {
        json = await res.json()
      } catch (e) {
        lastError = 'invalid JSON from ' + source.url
        continue
      }
      const data = parseHolidayYearDataset(json, source.expectedYear)
      if (!data) {
        lastError = 'invalid holiday dataset from ' + source.url
        continue
      }
      return { data, source: source.url }
    } catch (e: any) {
      lastError = String((e && e.message) || e)
    }
  }
  return { error: lastError || 'holiday schedule fetch failed' }
}
