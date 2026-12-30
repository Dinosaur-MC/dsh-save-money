/**
 * holiday-sync.test.js — Unit tests for the dynamic official holiday
 * schedule helpers (dist/holiday-sync.js): dataset parsing/validation,
 * source URL templates, cache merge/persistence and fetch fallback.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HOLIDAY_BOOT_JITTER_MS,
  HOLIDAY_MAX_YEARS,
  HOLIDAY_MAX_RETRIES,
  HOLIDAY_RETRY_MS,
  HOLIDAY_RETRY_JITTER_MS,
  HOLIDAY_SOURCE_TEMPLATES,
  fetchHolidayYear,
  flattenHolidayCache,
  holidayBootDelayMs,
  holidayFetchYears,
  holidayRetryDelayMs,
  holidaySources,
  mergeHolidayYear,
  parseHolidayCache,
  parseHolidayYearDataset,
  serializeHolidayCache,
  trimHolidayCache,
} from '../dist/holiday-sync.js'

const sample = {
  year: 2028,
  papers: ['https://www.gov.cn/example-2028'],
  days: [
    { name: '元旦', date: '2028-01-01', isOffDay: true },
    { name: '春节', date: '2028-01-25', isOffDay: true },
    { name: '春节', date: '2028-01-29', isOffDay: false },
    { name: '元旦', date: '2027-12-31', isOffDay: true }, // adjacent notice year is allowed
    { name: 'bad', date: '2028-02-30', isOffDay: true },
    { name: 'bad', date: '2028-01-02', isOffDay: 'yes' },
    { name: 'bad', date: '2030-01-01', isOffDay: true },
  ],
}

test('holiday-sync: parses and validates holiday-cn datasets', () => {
  const data = parseHolidayYearDataset(sample, 2028)
  assert.ok(data)
  assert.equal(data.year, 2028)
  assert.deepEqual(data.papers, ['https://www.gov.cn/example-2028'])
  assert.deepEqual(data.holidays, {
    '2028-01-01': '元旦',
    '2028-01-25': '春节',
    '2027-12-31': '元旦',
  })
  assert.deepEqual(data.workdays, { '2028-01-29': '春节调休' })
  assert.equal(parseHolidayYearDataset(sample, 2027), null, 'expected year mismatch')
  assert.equal(parseHolidayYearDataset({ year: 2028, days: [] }), null, 'empty days')
  assert.equal(parseHolidayYearDataset(null), null)
  assert.equal(parseHolidayYearDataset({ year: 'x', days: sample.days }), null)
  assert.equal(parseHolidayYearDataset({ year: 2028, days: 'nope' }), null)
  // already suffixed workday names are not doubled
  const suffixed = parseHolidayYearDataset({
    year: 2028,
    days: [{ name: '春节调休', date: '2028-01-29', isOffDay: false }],
  })
  assert.equal(suffixed.workdays['2028-01-29'], '春节调休')
})

test('holiday-sync: source templates and custom URLs', () => {
  assert.ok(HOLIDAY_SOURCE_TEMPLATES.every((u) => u.includes('{year}')))
  const defaults = holidaySources('', 2026)
  assert.equal(defaults.length, HOLIDAY_SOURCE_TEMPLATES.length)
  assert.ok(defaults[0].url.endsWith('/2026.json'))
  assert.equal(defaults[0].expectedYear, 2026)
  const custom = holidaySources(' https://example.test/data/{year}.json ', 2029)
  assert.deepEqual(custom, [{ url: 'https://example.test/data/2029.json', expectedYear: 2029 }])
  const fixed = holidaySources('https://example.test/all.json', 2029)
  assert.deepEqual(fixed, [{ url: 'https://example.test/all.json' }])
})

test('holiday-sync: cache merge, flatten, serialize and parse roundtrip', () => {
  const a = parseHolidayYearDataset(sample, 2028)
  const b = parseHolidayYearDataset({
    year: 2029,
    days: [
      { name: '元旦', date: '2029-01-01', isOffDay: true },
      { name: '春节', date: '2029-02-12', isOffDay: true },
    ],
  }, 2029)
  const c1 = mergeHolidayYear(null, a, 'https://src/a', '2026-12-30T00:00:00.000Z')
  assert.equal(c1.version, 1)
  assert.equal(c1.updatedAt, '2026-12-30T00:00:00.000Z')
  assert.equal(c1.sources['2028'], 'https://src/a')
  const c2 = mergeHolidayYear(c1, b, 'https://src/b', '2026-12-31T00:00:00.000Z')
  assert.deepEqual(Object.keys(c2.years).sort(), ['2028', '2029'])
  assert.equal(c2.years['2028'].holidays['2028-01-01'], '元旦')
  assert.equal(c2.years['2029'].holidays['2029-02-12'], '春节')
  assert.equal(c2.updatedAt, '2026-12-31T00:00:00.000Z')
  assert.equal(c1.updatedAt, '2026-12-30T00:00:00.000Z', 'merge returns a new cache')

  const parsed = parseHolidayCache(serializeHolidayCache(c2))
  assert.deepEqual(parsed, c2)
  const flat = flattenHolidayCache(parsed)
  assert.equal(flat.holidays['2028-01-01'], '元旦')
  assert.equal(flat.holidays['2029-01-01'], '元旦')
  assert.equal(flat.workdays['2028-01-29'], '春节调休')
  // Defensive parsing drops malformed cache files/entries.
  assert.equal(parseHolidayCache('not json'), null)
  assert.equal(parseHolidayCache('{}'), null)
  assert.equal(parseHolidayCache(JSON.stringify({ version: 1, years: {} })), null)
  const dirty = parseHolidayCache(JSON.stringify({
    version: 1,
    years: { 2028: { holidays: { '2028-01-01': '元旦', nope: 'x' }, workdays: { '2028-02-30': 'bad' } } },
  }))
  assert.deepEqual(dirty.years['2028'].holidays, { '2028-01-01': '元旦' })
  assert.deepEqual(dirty.years['2028'].workdays, {})
})

test('holiday-sync: cache keeps at most the latest two years', () => {
  const yearData = (year) => parseHolidayYearDataset({
    year,
    days: [{ name: '元旦', date: year + '-01-01', isOffDay: true }],
  }, year)
  assert.equal(HOLIDAY_MAX_YEARS, 2)
  const y2027 = yearData(2027)
  const y2028 = yearData(2028)
  const y2029 = yearData(2029)
  let cache = mergeHolidayYear(null, y2027, 'https://src/2027', '2027-01-01T00:00:00.000Z')
  cache = mergeHolidayYear(cache, y2028, 'https://src/2028', '2028-01-01T00:00:00.000Z')
  assert.deepEqual(Object.keys(cache.years).sort(), ['2027', '2028'])
  cache = mergeHolidayYear(cache, y2029, 'https://src/2029', '2029-01-01T00:00:00.000Z')
  assert.deepEqual(Object.keys(cache.years).sort(), ['2028', '2029'], 'older year dropped on merge')
  assert.equal(cache.years['2027'], undefined)
  assert.equal(cache.sources['2027'], undefined, 'dropped year source removed')
  assert.equal(cache.sources['2028'], 'https://src/2028')
  assert.equal(cache.sources['2029'], 'https://src/2029')
  // Merging an older year never evicts the newer ones.
  const older = mergeHolidayYear(cache, y2027, 'https://src/2027')
  assert.deepEqual(Object.keys(older.years).sort(), ['2028', '2029'])
  // Loading a legacy cache with more than two years is trimmed by the caller.
  const legacy = parseHolidayCache(JSON.stringify({
    version: 1,
    updatedAt: '2025-01-01T00:00:00.000Z',
    years: {
      2025: { holidays: { '2025-01-01': '元旦' }, workdays: {} },
      2026: { holidays: { '2026-01-01': '元旦' }, workdays: {} },
      2027: { holidays: { '2027-01-01': '元旦' }, workdays: {} },
    },
    sources: { 2025: 'a', 2026: 'b', 2027: 'c' },
  }))
  const trimmed = trimHolidayCache(legacy)
  assert.deepEqual(Object.keys(trimmed.years).sort(), ['2026', '2027'])
  assert.deepEqual(trimmed.sources, { 2026: 'b', 2027: 'c' })
  assert.equal(Object.keys(legacy.years).length, 3, 'trim returns a new cache')
  assert.equal(trimHolidayCache(trimmed), trimmed, 'already trimmed cache is unchanged')
})

test('holiday-sync: fetchHolidayYear tries sources in order and falls back on errors', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (calls.length === 1) return { ok: false, status: 503 }
    if (calls.length === 2) return { ok: true, status: 200, json: async () => ({ bad: true }) }
    return { ok: true, status: 200, json: async () => sample }
  }
  const result = await fetchHolidayYear(2028, holidaySources('', 2028), fetchImpl, 1000)
  assert.equal(calls.length, 3)
  assert.equal(result.data.year, 2028)
  assert.equal(result.source, calls[2])
  assert.equal(result.error, undefined)
  // All sources failing returns an error, never throws.
  const failed = await fetchHolidayYear(2028, [{ url: 'https://a.test/2028.json', expectedYear: 2028 }], async () => {
    throw new Error('socket hang up')
  }, 1000)
  assert.equal(failed.data, undefined)
  assert.match(failed.error, /socket hang up/)
  const rejected = await fetchHolidayYear(2028, [{ url: 'https://a.test/2028.json' }], async () => ({ ok: false, status: 404 }), 1000)
  assert.match(rejected.error, /HTTP 404/)
})

test('holiday-sync: fetch years policy and retry interval', () => {
  // Before late December only the current year is eligible.
  assert.deepEqual(holidayFetchYears({ y: 2026, mo: 12, d: 20 }), [2026])
  assert.deepEqual(holidayFetchYears({ y: 2026, mo: 6, d: 15 }), [2026])
  // Late December (21-31) may prefetch next year.
  assert.deepEqual(holidayFetchYears({ y: 2026, mo: 12, d: 21 }), [2026, 2027])
  assert.deepEqual(holidayFetchYears({ y: 2026, mo: 12, d: 31 }), [2026, 2027])
  // New year: the former next year is now the current year; the new next year waits.
  assert.deepEqual(holidayFetchYears({ y: 2027, mo: 1, d: 1 }), [2027])
  // A {year} template follows the same rule; a fixed URL serves only the current year.
  assert.deepEqual(holidayFetchYears({ y: 2026, mo: 12, d: 25 }, 'https://example.test/{year}.json'), [2026, 2027])
  assert.deepEqual(holidayFetchYears({ y: 2026, mo: 12, d: 25 }, 'https://example.test/all.json'), [2026])
  assert.equal(HOLIDAY_RETRY_MS, 24 * 60 * 60 * 1000)
  assert.equal(HOLIDAY_MAX_RETRIES, 7)
  assert.equal(HOLIDAY_RETRY_JITTER_MS, 6 * 60 * 60 * 1000)
  assert.equal(HOLIDAY_BOOT_JITTER_MS, 30 * 1000)
})

test('holiday-sync: retry and startup delays add bounded random spread', () => {
  const HOUR = 60 * 60 * 1000
  assert.equal(holidayRetryDelayMs(1, () => 0), 24 * HOUR)
  assert.equal(holidayRetryDelayMs(1, () => 0.5), 27 * HOUR)
  assert.equal(holidayRetryDelayMs(3, () => 1), 30 * HOUR)
  assert.equal(holidayRetryDelayMs(1, () => 5), 30 * HOUR, 'random values above 1 are clamped')
  assert.equal(holidayRetryDelayMs(1, () => Number.NaN), 24 * HOUR, 'invalid random falls back to no spread')
  assert.ok(holidayRetryDelayMs(2, () => 0.25) >= 24 * HOUR)
  assert.equal(holidayBootDelayMs(() => 0), 0)
  assert.equal(holidayBootDelayMs(() => 0.5), 15 * 1000)
  assert.equal(holidayBootDelayMs(() => 1), 30 * 1000)
  assert.equal(holidayBootDelayMs(() => -1), 0)
})
