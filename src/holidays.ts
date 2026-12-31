/**
 * dsh-save-money — Statutory holiday calendar helpers (pure, testable).
 *
 * Built-in China (CN) statutory holiday schedule from the State Council
 * notices for 2025, 2026 and 2027: official days off (holidays) and adjusted
 * weekend workdays (调休上班日). Users can add custom dates on top; custom
 * dates override the built-in calendar, and custom holidays take precedence
 * over custom workdays.
 *
 * Inlined into the Host plugin body at build time (scripts/build.js); dist/
 * holidays.js stays a runnable ESM module for the unit tests. No imports.
 */

export type HolidayCalendar = 'none' | 'CN'

/** Supported built-in calendar years (State Council notices). */
export const CN_CALENDAR_YEARS = [2025, 2026, 2027] as const

type HolidaySpan = readonly [start: string, end: string, name: string]
type WorkdayEntry = readonly [date: string, name: string]

/** Official CN days off, inclusive ranges YYYY-MM-DD. */
const CN_HOLIDAY_SPANS: readonly HolidaySpan[] = [
  // 2025 (国办发明电〔2024〕12号)
  ['2025-01-01', '2025-01-01', '元旦'],
  ['2025-01-28', '2025-02-04', '春节'],
  ['2025-04-04', '2025-04-06', '清明节'],
  ['2025-05-01', '2025-05-05', '劳动节'],
  ['2025-05-31', '2025-06-02', '端午节'],
  ['2025-10-01', '2025-10-08', '国庆节、中秋节'],
  // 2026 (国办发明电〔2025〕7号)
  ['2026-01-01', '2026-01-03', '元旦'],
  ['2026-02-15', '2026-02-23', '春节'],
  ['2026-04-04', '2026-04-06', '清明节'],
  ['2026-05-01', '2026-05-05', '劳动节'],
  ['2026-06-19', '2026-06-21', '端午节'],
  ['2026-09-25', '2026-09-27', '中秋节'],
  ['2026-10-01', '2026-10-07', '国庆节'],
  // 2027 (国办发明电〔2026〕10号)
  ['2027-01-01', '2027-01-03', '元旦'],
  ['2027-02-05', '2027-02-13', '春节'],
  ['2027-04-03', '2027-04-05', '清明节'],
  ['2027-05-01', '2027-05-05', '劳动节'],
  ['2027-06-09', '2027-06-09', '端午节'],
  ['2027-09-15', '2027-09-15', '中秋节'],
  ['2027-10-01', '2027-10-07', '国庆节'],
]

/** Official CN adjusted workdays (weekend days that are working days). */
const CN_WORKDAY_ENTRIES: readonly WorkdayEntry[] = [
  // 2025
  ['2025-01-26', '春节调休'],
  ['2025-02-08', '春节调休'],
  ['2025-04-27', '劳动节调休'],
  ['2025-09-28', '国庆节、中秋节调休'],
  ['2025-10-11', '国庆节、中秋节调休'],
  // 2026
  ['2026-01-04', '元旦调休'],
  ['2026-02-14', '春节调休'],
  ['2026-02-28', '春节调休'],
  ['2026-05-09', '劳动节调休'],
  ['2026-09-20', '国庆节调休'],
  ['2026-10-10', '国庆节调休'],
  // 2027
  ['2027-01-31', '春节调休'],
  ['2027-02-14', '春节调休'],
  ['2027-05-08', '劳动节调休'],
  ['2027-09-26', '国庆节调休'],
  ['2027-10-09', '国庆节调休'],
]

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Format a wall-clock date as YYYY-MM-DD. */
export function dateKey(wc: { y: number; mo: number; d: number }): string {
  return String(wc.y).padStart(4, '0') + '-' + pad2(wc.mo) + '-' + pad2(wc.d)
}

/** Strict YYYY-MM-DD real calendar date check. */
export function isValidDateKey(value: any): boolean {
  if (typeof value !== 'string') return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return false
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (y < 1900 || y > 2200) return false
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

/** Tolerant read: keep valid dates, drop malformed/duplicate entries, sort. */
export function normalizeDateList(raw: any): string[] {
  if (!Array.isArray(raw)) return []
  const set = new Set<string>()
  for (const item of raw) {
    const value = typeof item === 'string' ? item.trim() : item
    if (isValidDateKey(value)) set.add(value)
  }
  return [...set].sort()
}

function expandSpans(spans: readonly HolidaySpan[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [start, end, name] of spans) {
    let t = Date.parse(start + 'T00:00:00Z')
    const last = Date.parse(end + 'T00:00:00Z')
    while (t <= last) {
      const d = new Date(t)
      out[dateKey({ y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() })] = name
      t += 86400000
    }
  }
  return out
}

/** Built-in CN statutory holidays: date -> holiday name. */
export const CN_HOLIDAYS: Record<string, string> = expandSpans(CN_HOLIDAY_SPANS)

/** Built-in CN adjusted workdays: date -> notice label. */
export const CN_WORKDAYS: Record<string, string> = (() => {
  const out: Record<string, string> = {}
  for (const [date, name] of CN_WORKDAY_ENTRIES) out[date] = name
  return out
})()

export interface HolidayConfigInput {
  holidayCalendar?: string
  customHolidays?: string[]
  customWorkdays?: string[]
  /** Online annual schedule maps (holiday-cn) overriding the built-in data. */
  dynamicHolidays?: Record<string, string>
  dynamicWorkdays?: Record<string, string>
}

export interface DayInfo {
  kind: 'holiday' | 'workday' | 'normal'
  name?: string
  source?: 'custom' | 'CN' | 'dynamic' | 'computed'
}

export interface LunarDate {
  lYear: number
  lMonth: number
  lDay: number
  isLeap: boolean
}

/** Lunar month-length table 1900-2100. Source: solarlunar (ISC, Copyright (c) 2015 yize), originally Ajing (jjonline). */
const LUNAR_INFO: readonly number[] = [0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x092e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a4d0, 0x0d150, 0x0f252,
  0x0d520];

function lunarYearDays(y: number): number {
  let sum = 348
  const info = LUNAR_INFO[y - 1900]
  for (let i = 0x8000; i > 0x8; i >>= 1) {
    if (info & i) sum += 1
  }
  return sum + lunarLeapDays(y)
}

function lunarLeapMonth(y: number): number {
  return LUNAR_INFO[y - 1900] & 0xf
}

function lunarLeapDays(y: number): number {
  if (lunarLeapMonth(y)) return LUNAR_INFO[y - 1900] & 0x10000 ? 30 : 29
  return 0
}

function lunarMonthDays(y: number, m: number): number {
  return LUNAR_INFO[y - 1900] & (0x10000 >> m) ? 30 : 29
}

/**
 * Convert a Gregorian date to the Chinese lunar calendar (1900-01-31 .. 2100).
 * Pure table-based conversion; returns null outside the supported range.
 */
export function solarToLunar(y: number, m: number, d: number): LunarDate | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const ms = Date.UTC(y, m - 1, d)
  const dt = new Date(ms)
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  if (y === 1900 && m === 1 && d < 31) return null
  let offset = Math.round((ms - Date.UTC(1900, 0, 31)) / 86400000)
  let i: number
  let temp = 0
  for (i = 1900; i < 2101 && offset > 0; i++) {
    temp = lunarYearDays(i)
    offset -= temp
  }
  if (offset < 0) {
    offset += temp
    i--
  }
  const lunarYear = i
  const leapMonth = lunarLeapMonth(lunarYear)
  let isLeap = false
  for (i = 1; i < 13 && offset > 0; i++) {
    if (leapMonth > 0 && i === leapMonth + 1 && isLeap === false) {
      --i
      isLeap = true
      temp = lunarLeapDays(lunarYear)
    } else {
      temp = lunarMonthDays(lunarYear, i)
    }
    if (isLeap === true && i === leapMonth + 1) isLeap = false
    offset -= temp
  }
  if (offset === 0 && leapMonth > 0 && i === leapMonth + 1) {
    if (isLeap) isLeap = false
    else {
      isLeap = true
      --i
    }
  }
  if (offset < 0) {
    offset += temp
    --i
  }
  return { lYear: lunarYear, lMonth: i, lDay: offset + 1, isLeap }
}

/**
 * Qingming (清明) day of April for a Gregorian year (1900-2100). Uses the
 * standard century formula [Y*0.2422+C]-[Y/4] (C=5.59 for 1900s, 4.81 for
 * 2000s; 2100 corrected to April 5).
 */
export function qingmingDay(year: number): number | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return null
  if (year === 2100) return 5
  const yy = year % 100
  const c = year <= 1999 ? 5.59 : 4.81
  return Math.floor(yy * 0.2422 + c) - Math.floor(yy / 4)
}

const STATUTORY_CACHE: Record<number, Record<string, string>> = {}

/**
 * Mathematically computed statutory holiday days for one year (from 2025,
 * when the revised national holiday rules took effect): New Year's Day,
 * Spring Festival Eve + lunar 1/1..1/3, Qingming, Labour Day (May 1-2),
 * Dragon Boat (lunar 5/5), Mid-Autumn (lunar 8/15), National Day (Oct 1-3).
 * This covers festival days only; the extended days off and adjusted
 * workdays come from the official annual schedule (built-in/dynamic).
 */
export function statutoryHolidaysForYear(year: number): Record<string, string> {
  if (Object.prototype.hasOwnProperty.call(STATUTORY_CACHE, year)) return STATUTORY_CACHE[year]
  const map: Record<string, string> = {}
  if (!Number.isInteger(year) || year < 2025 || year > 2100) {
    STATUTORY_CACHE[year] = map
    return map
  }
  map[year + '-01-01'] = '元旦'
  map[year + '-05-01'] = '劳动节'
  map[year + '-05-02'] = '劳动节'
  map[year + '-10-01'] = '国庆节'
  map[year + '-10-02'] = '国庆节'
  map[year + '-10-03'] = '国庆节'
  const q = qingmingDay(year)
  if (q !== null) map[year + '-04-' + pad2(q)] = '清明节'
  const start = Date.UTC(year, 0, 1)
  const end = Date.UTC(year, 11, 31)
  for (let t = start; t <= end; t += 86400000) {
    const dt = new Date(t)
    const gy = dt.getUTCFullYear(), gm = dt.getUTCMonth() + 1, gd = dt.getUTCDate()
    const lunar = solarToLunar(gy, gm, gd)
    if (!lunar || lunar.isLeap) continue
    const key = dateKey({ y: gy, mo: gm, d: gd })
    if (lunar.lMonth === 1 && lunar.lDay === 1) {
      for (const off of [-1, 0, 1, 2]) {
        const n = new Date(t + off * 86400000)
        map[dateKey({ y: n.getUTCFullYear(), mo: n.getUTCMonth() + 1, d: n.getUTCDate() })] = '春节'
      }
    } else if (lunar.lMonth === 5 && lunar.lDay === 5) {
      map[key] = '端午节'
    } else if (lunar.lMonth === 8 && lunar.lDay === 15) {
      map[key] = '中秋节'
    }
  }
  STATUTORY_CACHE[year] = map
  return map
}



/**
 * Classify one YYYY-MM-DD date. Precedence: custom holidays, custom workdays,
 * built-in CN calendar (when holidayCalendar === 'CN'), then normal weekday
 * handling by the caller. The official date may differ from the configured-zone
 * date used for custom overrides.
 */
export function classifyDay(customDate: string, input: HolidayConfigInput, date = customDate): DayInfo {
  if (Array.isArray(input.customHolidays) && input.customHolidays.includes(customDate)) {
    return { kind: 'holiday', name: '自定义节假日', source: 'custom' }
  }
  if (Array.isArray(input.customWorkdays) && input.customWorkdays.includes(customDate)) {
    return { kind: 'workday', name: '自定义调休上班日', source: 'custom' }
  }
  if (input.holidayCalendar === 'CN') {
    // Dynamic official schedule (holiday-cn) overrides the built-in table.
    if (input.dynamicHolidays && input.dynamicHolidays[date] !== undefined) {
      return { kind: 'holiday', name: input.dynamicHolidays[date], source: 'dynamic' }
    }
    if (input.dynamicWorkdays && input.dynamicWorkdays[date] !== undefined) {
      return { kind: 'workday', name: input.dynamicWorkdays[date], source: 'dynamic' }
    }
    const h = CN_HOLIDAYS[date]
    if (h !== undefined) return { kind: 'holiday', name: h, source: 'CN' }
    const w = CN_WORKDAYS[date]
    if (w !== undefined) return { kind: 'workday', name: w, source: 'CN' }
    // Mathematically computed statutory festival days for any year (2025+).
    const computed = statutoryHolidaysForYear(Number(date.slice(0, 4)))
    if (computed[date] !== undefined) {
      return { kind: 'holiday', name: computed[date], source: 'computed' }
    }
  }
  return { kind: 'normal' }
}
