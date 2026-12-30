/**
 * holidays.test.js — Unit tests for the built-in CN statutory holiday
 * calendar, date validation and custom date classification (src/holidays.ts,
 * built to dist/holidays.js).
 *
 * Built-in data comes from the State Council notices:
 *   2025: 国办发明电〔2024〕12号
 *   2026: 国办发明电〔2025〕7号
 *   2027: 国办发明电〔2026〕10号
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CN_CALENDAR_YEARS,
  CN_HOLIDAYS,
  CN_WORKDAYS,
  classifyDay,
  dateKey,
  isValidDateKey,
  normalizeDateList,
  qingmingDay,
  solarToLunar,
  statutoryHolidaysForYear,
} from '../dist/holidays.js'

test('holidays: built-in CN calendar matches the 2025-2027 official notices', () => {
  assert.deepEqual([...CN_CALENDAR_YEARS], [2025, 2026, 2027])
  const counts = {}
  for (const key of Object.keys(CN_HOLIDAYS)) {
    const year = key.slice(0, 4)
    counts[year] = (counts[year] || 0) + 1
  }
  assert.deepEqual(counts, { 2025: 28, 2026: 33, 2027: 29 })
  assert.equal(Object.keys(CN_WORKDAYS).length, 16)

  // 2025
  assert.equal(CN_HOLIDAYS['2025-01-01'], '元旦')
  assert.equal(CN_HOLIDAYS['2025-01-28'], '春节')
  assert.equal(CN_HOLIDAYS['2025-02-04'], '春节')
  assert.equal(CN_HOLIDAYS['2025-02-05'], undefined)
  assert.equal(CN_HOLIDAYS['2025-10-08'], '国庆节、中秋节')
  assert.equal(CN_WORKDAYS['2025-01-26'], '春节调休')
  assert.equal(CN_WORKDAYS['2025-09-28'], '国庆节、中秋节调休')

  // 2026
  assert.equal(CN_HOLIDAYS['2026-01-03'], '元旦')
  assert.equal(CN_HOLIDAYS['2026-02-15'], '春节')
  assert.equal(CN_HOLIDAYS['2026-02-23'], '春节')
  assert.equal(CN_HOLIDAYS['2026-06-19'], '端午节')
  assert.equal(CN_HOLIDAYS['2026-09-25'], '中秋节')
  assert.equal(CN_HOLIDAYS['2026-10-01'], '国庆节')
  assert.equal(CN_HOLIDAYS['2026-10-07'], '国庆节')
  assert.equal(CN_HOLIDAYS['2026-10-08'], undefined)
  assert.equal(CN_WORKDAYS['2026-01-04'], '元旦调休')
  assert.equal(CN_WORKDAYS['2026-05-09'], '劳动节调休')
  assert.equal(CN_WORKDAYS['2026-09-20'], '国庆节调休')
  assert.equal(CN_WORKDAYS['2026-10-10'], '国庆节调休')

  // 2027 (with the published correction: 2027-02-05 is Friday)
  assert.equal(CN_HOLIDAYS['2027-01-03'], '元旦')
  assert.equal(CN_HOLIDAYS['2027-02-05'], '春节')
  assert.equal(CN_HOLIDAYS['2027-02-13'], '春节')
  assert.equal(CN_HOLIDAYS['2027-02-14'], undefined)
  assert.equal(CN_HOLIDAYS['2027-06-09'], '端午节')
  assert.equal(CN_HOLIDAYS['2027-09-15'], '中秋节')
  assert.equal(CN_HOLIDAYS['2027-10-07'], '国庆节')
  assert.equal(CN_WORKDAYS['2027-01-31'], '春节调休')
  assert.equal(CN_WORKDAYS['2027-02-14'], '春节调休')
  assert.equal(CN_WORKDAYS['2027-05-08'], '劳动节调休')
  assert.equal(CN_WORKDAYS['2027-09-26'], '国庆节调休')
  assert.equal(CN_WORKDAYS['2027-10-09'], '国庆节调休')

  for (const key of Object.keys(CN_HOLIDAYS)) assert.ok(isValidDateKey(key), key)
  for (const key of Object.keys(CN_WORKDAYS)) {
    assert.ok(isValidDateKey(key), key)
    assert.equal(CN_HOLIDAYS[key], undefined, key + ' must not be both holiday and workday')
  }
})

test('holidays: date key validation, formatting and tolerant normalization', () => {
  assert.equal(isValidDateKey('2026-02-28'), true)
  assert.equal(isValidDateKey('2028-02-29'), true)
  assert.equal(isValidDateKey('2026-02-30'), false)
  assert.equal(isValidDateKey('2026-2-3'), false)
  assert.equal(isValidDateKey(20260203), false)
  assert.equal(dateKey({ y: 2026, mo: 2, d: 3 }), '2026-02-03')
  assert.deepEqual(
    normalizeDateList([' 2026-02-03 ', 'bad', '2026-02-03', null, '2025-12-31']),
    ['2025-12-31', '2026-02-03'],
  )
  assert.deepEqual(normalizeDateList('2026-01-01'), [])
})

test('holidays: classifyDay precedence (custom holiday > custom workday > CN > normal)', () => {
  assert.equal(classifyDay('2026-10-01', { holidayCalendar: 'CN' }).kind, 'holiday')
  assert.equal(classifyDay('2026-10-01', { holidayCalendar: 'none' }).kind, 'normal')
  assert.equal(classifyDay('2026-10-10', { holidayCalendar: 'CN' }).kind, 'workday')
  assert.equal(classifyDay('2026-10-10', { holidayCalendar: 'CN' }).name, '国庆节调休')
  assert.equal(classifyDay('2026-08-18', {}).kind, 'normal')
  assert.equal(classifyDay('2026-08-18', { customHolidays: ['2026-08-18'] }).kind, 'holiday')
  assert.equal(classifyDay('2026-08-22', { customWorkdays: ['2026-08-22'] }).kind, 'workday')
  // A custom date overrides the built-in calendar.
  assert.equal(classifyDay('2026-10-10', { holidayCalendar: 'CN', customHolidays: ['2026-10-10'] }).kind, 'holiday')
  assert.equal(classifyDay('2026-10-01', { holidayCalendar: 'CN', customWorkdays: ['2026-10-01'] }).kind, 'workday')
})

test('holidays: lunar conversion + Qingming are mathematically accurate', () => {
  // 2027-02-05 is lunar 12/29 (除夕), 2027-02-06 is 正月初一 (matches notices).
  assert.deepEqual(solarToLunar(2027, 2, 5), { lYear: 2026, lMonth: 12, lDay: 29, isLeap: false })
  assert.deepEqual(solarToLunar(2027, 2, 6), { lYear: 2027, lMonth: 1, lDay: 1, isLeap: false })
  assert.deepEqual(solarToLunar(2028, 1, 26), { lYear: 2028, lMonth: 1, lDay: 1, isLeap: false })
  assert.deepEqual(solarToLunar(2028, 5, 28), { lYear: 2028, lMonth: 5, lDay: 5, isLeap: false })
  assert.deepEqual(solarToLunar(2028, 10, 3), { lYear: 2028, lMonth: 8, lDay: 15, isLeap: false })
  assert.equal(solarToLunar(2027, 2, 30), null)
  assert.equal(solarToLunar(1899, 12, 31), null)
  assert.equal(qingmingDay(2026), 5)
  assert.equal(qingmingDay(2027), 5)
  assert.equal(qingmingDay(2028), 4)
  assert.equal(qingmingDay(2100), 5)
})

test('holidays: statutory festival days are computed for future years (2028+)', () => {
  const h = statutoryHolidaysForYear(2028)
  assert.equal(h['2028-01-01'], '元旦')
  assert.equal(h['2028-01-25'], '春节') // 除夕
  assert.equal(h['2028-01-26'], '春节')
  assert.equal(h['2028-01-28'], '春节')
  assert.equal(h['2028-01-29'], undefined)
  assert.equal(h['2028-04-04'], '清明节')
  assert.equal(h['2028-05-01'], '劳动节')
  assert.equal(h['2028-05-02'], '劳动节')
  assert.equal(h['2028-05-28'], '端午节')
  assert.equal(h['2028-10-01'], '国庆节')
  assert.equal(h['2028-10-02'], '国庆节')
  assert.ok(h['2028-10-03']) // 中秋节 (merged with National Day in 2028)
  // Outside the supported / post-2024 statutory range.
  assert.deepEqual(statutoryHolidaysForYear(2024), {})
  assert.deepEqual(statutoryHolidaysForYear(2101), {})
  // The 2025-2027 official seed still covers full holiday spans (e.g. 2026-10-05).
  assert.equal(classifyDay('2026-10-05', { holidayCalendar: 'CN' }).source, 'CN')
})

test('holidays: dynamic official data overrides built-in/computed; custom overrides all', () => {
  // 2028-01-26 computed as 春节; an online dataset can override it to a workday.
  const computed = classifyDay('2028-01-26', { holidayCalendar: 'CN' })
  assert.equal(computed.kind, 'holiday')
  assert.equal(computed.source, 'computed')
  const onlineWorkday = classifyDay('2028-01-26', {
    holidayCalendar: 'CN',
    dynamicWorkdays: { '2028-01-26': '春节调休' },
  })
  assert.equal(onlineWorkday.kind, 'workday')
  assert.equal(onlineWorkday.source, 'dynamic')
  const onlineHoliday = classifyDay('2028-02-01', {
    holidayCalendar: 'CN',
    dynamicHolidays: { '2028-02-01': '春节' },
  })
  assert.equal(onlineHoliday.kind, 'holiday')
  assert.equal(onlineHoliday.source, 'dynamic')
  // Custom dates override dynamic and built-in data.
  assert.equal(classifyDay('2028-02-01', {
    holidayCalendar: 'CN',
    dynamicHolidays: { '2028-02-01': '春节' },
    customWorkdays: ['2028-02-01'],
  }).kind, 'workday')
  assert.equal(classifyDay('2028-01-26', {
    holidayCalendar: 'CN',
    dynamicWorkdays: { '2028-01-26': '春节调休' },
    customHolidays: ['2028-01-26'],
  }).kind, 'holiday')
  // Calendar off ignores all CN/dynamic data.
  assert.equal(classifyDay('2028-01-26', {
    holidayCalendar: 'none',
    dynamicHolidays: { '2028-01-26': '春节' },
  }).kind, 'normal')
})
