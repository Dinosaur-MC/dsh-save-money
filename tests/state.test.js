/**
 * state.test.js — Unit tests for the pure state machine (src/state.ts,
 * built to dist/state.js): the global weekday switch (v1.4.4) composed with
 * the per-window `days` filter.
 *
 * Test dates (all in the configured Asia/Shanghai timezone):
 *   Tue 2026-08-18 10:00 CST  → ISO weekday 2
 *   Sat 2026-08-22 10:00 CST  → ISO weekday 6
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeRawState } from '../dist/state.js'

const base = {
  enabled: true,
  timezone: 'Asia/Shanghai',
  warnMinutes: 5,
  windows: [{ pauseAt: '09:00', resumeAt: '12:00' }],
  endWindowUntil: 0,
  endWindowKey: null,
}
const tue10 = new Date('2026-08-18T02:00:00Z') // Tuesday 10:00 CST
const sat10 = new Date('2026-08-22T02:00:00Z') // Saturday 10:00 CST

test('state: inside a window on an active day → PAUSED', () => {
  assert.equal(computeRawState(tue10, { ...base, activeDays: [1, 2, 3, 4, 5] }).name, 'PAUSED')
})

test('state: inside a window but the day is NOT active → NORMAL (weekday-off)', () => {
  const st = computeRawState(sat10, { ...base, activeDays: [1, 2, 3, 4, 5] })
  assert.equal(st.name, 'NORMAL')
  assert.equal(st.reason, 'weekday-off')
})

test('state: empty activeDays = never pause (all days off)', () => {
  const st = computeRawState(tue10, { ...base, activeDays: [] })
  assert.equal(st.name, 'NORMAL')
  assert.equal(st.reason, 'weekday-off')
})

test('state: absent activeDays = every day applies (backward compatible)', () => {
  assert.equal(computeRawState(sat10, base).name, 'PAUSED')
})

test('state: weekend explicitly active → window applies on Saturday', () => {
  assert.equal(computeRawState(sat10, { ...base, activeDays: [6] }).name, 'PAUSED')
})

test('state: global weekday switch composes with the per-window days filter', () => {
  // Window only on weekdays + global weekdays → both must match (Tuesday: ok)
  const win = { ...base, windows: [{ pauseAt: '09:00', resumeAt: '12:00', days: [1, 2, 3, 4, 5] }] }
  assert.equal(computeRawState(tue10, { ...win, activeDays: [1, 2, 3, 4, 5] }).name, 'PAUSED')
  // Window only on Sundays + global weekdays → window's own days never match
  const winSun = { ...base, windows: [{ pauseAt: '09:00', resumeAt: '12:00', days: [7] }] }
  assert.equal(computeRawState(tue10, { ...winSun, activeDays: [1, 2, 3, 4, 5] }).name, 'NORMAL')
})

test('state: disabled stays NORMAL regardless of the weekday switch', () => {
  const st = computeRawState(tue10, { ...base, enabled: false, activeDays: [1, 2, 3, 4, 5] })
  assert.equal(st.name, 'NORMAL')
  assert.equal(st.reason, 'disabled')
})

// --- Statutory holidays (CN built-in calendar + custom dates) ---------------
const thuHoliday10 = new Date('2026-10-01T02:00:00Z') // Thursday 10:00 CST (National Day)
const satMakeup10 = new Date('2026-10-10T02:00:00Z') // Saturday 10:00 CST (adjusted workday)
const friSep24 = new Date('2026-09-24T08:00:00Z') // Thursday 16:00 CST (before Mid-Autumn holiday)

test('state: CN statutory holiday on a weekday → NORMAL (holiday-off)', () => {
  const st = computeRawState(thuHoliday10, { ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN' })
  assert.equal(st.name, 'NORMAL')
  assert.equal(st.reason, 'holiday-off')
})

test('state: holidayCalendar none keeps the weekday window on a CN holiday', () => {
  const st = computeRawState(thuHoliday10, { ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'none' })
  assert.equal(st.name, 'PAUSED')
})

test('state: CN adjusted workday overrides the weekday switch and window days', () => {
  const win = { ...base, windows: [{ pauseAt: '09:00', resumeAt: '12:00', days: [1, 2, 3, 4, 5] }] }
  const st = computeRawState(satMakeup10, { ...win, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN' })
  assert.equal(st.name, 'PAUSED')
  // Without the holiday calendar the same Saturday is still weekday-off.
  const off = computeRawState(satMakeup10, { ...win, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'none' })
  assert.equal(off.name, 'NORMAL')
  assert.equal(off.reason, 'weekday-off')
})

test('state: custom holidays/workdays override built-in and weekday rules', () => {
  const customOff = computeRawState(tue10, {
    ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'none', customHolidays: ['2026-08-18'],
  })
  assert.equal(customOff.name, 'NORMAL')
  assert.equal(customOff.reason, 'holiday-off')
  const customOn = computeRawState(sat10, {
    ...base, activeDays: [1, 2], holidayCalendar: 'none', customWorkdays: ['2026-08-22'],
  })
  assert.equal(customOn.name, 'PAUSED')
  // Custom holiday beats a built-in adjusted workday.
  const override = computeRawState(satMakeup10, {
    ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN', customHolidays: ['2026-10-10'],
  })
  assert.equal(override.name, 'NORMAL')
  assert.equal(override.reason, 'holiday-off')
})

test('state: WARN look-ahead skips statutory holidays', () => {
  // Thursday 16:00: tomorrow (Friday 09:00) is Mid-Autumn holiday, next active
  // day is Monday 09:00 — far beyond warnMinutes, so no WARN.
  const at = new Date('2026-09-24T08:00:00Z')
  const withHolidays = computeRawState(at, {
    ...base, warnMinutes: 1100, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN',
  })
  assert.equal(withHolidays.name, 'NORMAL')
  assert.equal(withHolidays.reason, 'no-window')
  const withoutHolidays = computeRawState(at, {
    ...base, warnMinutes: 1100, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'none',
  })
  assert.equal(withoutHolidays.name, 'WARN')
  assert.equal(withoutHolidays.minutesToPause, 1020)
})

const wedCny2028 = new Date('2028-01-26T02:00:00Z') // Wednesday 10:00 CST (CNY 2028)

test('state: computed statutory holidays work without built-in/dynamic data (2028+)', () => {
  const st = computeRawState(wedCny2028, {
    ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN',
  })
  assert.equal(st.name, 'NORMAL')
  assert.equal(st.reason, 'holiday-off')
})

test('state: dynamic official workday overrides computed statutory holiday', () => {
  const st = computeRawState(wedCny2028, {
    ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN',
    dynamicWorkdays: { '2028-01-26': '春节调休' },
  })
  assert.equal(st.name, 'PAUSED')
})

test('state: dynamic official holiday overrides a normal weekday', () => {
  const st = computeRawState(tue10, {
    ...base, activeDays: [1, 2, 3, 4, 5], holidayCalendar: 'CN',
    dynamicHolidays: { '2026-08-18': '临时假日' },
  })
  assert.equal(st.name, 'NORMAL')
  assert.equal(st.reason, 'holiday-off')
})
