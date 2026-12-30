/**
 * client.test.js — Tests for the optimistic config helpers and save queue
 * (dist/config-client.js). No React/browser globals are needed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyOptimisticPatch, createConfigureQueue, isRetryableRequestError, mergeConfigPatches, withRequestRetry } from '../dist/config-client.js'

const baseStatus = () => ({
  enabled: false,
  state: 'NORMAL',
  config: {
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
  },
  balance: null,
})

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('client: optimistic patch updates config immediately without mutating the old snapshot', () => {
  const before = baseStatus()
  const next = applyOptimisticPatch(before, {
    enabled: true,
    showBalance: true,
    modelApply: { 'other-pro': true },
    lang: 'ja',
  })
  assert.equal(next.enabled, true)
  assert.equal(next.config.showBalance, true)
  assert.equal(next.config.lang, 'ja')
  assert.equal(next.config.modelApply['other-pro'], true)
  assert.equal(next.config.modelApply['official-flash'], true)
  assert.equal(before.enabled, false)
  assert.equal(before.config.showBalance, false)
  assert.equal(before.config.modelApply['other-pro'], false)
  assert.equal(next.state, 'NORMAL')
  assert.equal(next.balance, null)
})

test('client: mergeConfigPatches coalesces modelApply per tier and reuses the latest value', () => {
  const merged = mergeConfigPatches(
    { enabled: true, modelApply: { 'official-flash': true, 'other-pro': false }, windows: [{ pauseAt: '08:00', resumeAt: '09:00' }], holidayCalendar: 'CN', customHolidays: ['2026-01-01'] },
    { enabled: false, modelApply: { 'other-pro': true }, holidayCalendar: 'none', customHolidays: ['2026-10-01'], customWorkdays: ['2026-10-10'], holidayAutoUpdate: false, holidayUpdateUrl: 'https://example.test/{year}.json', evil: 1 },
  )
  assert.equal(merged.enabled, false)
  assert.equal(merged.modelApply['official-flash'], true)
  assert.equal(merged.modelApply['other-pro'], true)
  assert.equal(merged.windows.length, 1)
  assert.equal(merged.holidayCalendar, 'none')
  assert.deepEqual(merged.customHolidays, ['2026-10-01'])
  assert.deepEqual(merged.customWorkdays, ['2026-10-10'])
  assert.equal(merged.holidayAutoUpdate, false)
  assert.equal(merged.holidayUpdateUrl, 'https://example.test/{year}.json')
  assert.equal(merged.evil, undefined)
})

test('client: configure queue debounces and coalesces rapid edits into one request', async () => {
  const sends = []
  const scheduled = []
  const waiters = []
  const queue = createConfigureQueue({
    send: (patch) => {
      sends.push(patch)
      return new Promise((resolve) => { waiters.push(resolve) })
    },
    schedule: (fn, ms) => { scheduled.push({ fn, ms }) },
    debounceMs: 120,
  })
  const first = queue.push({ enabled: true })
  const second = queue.push({ showBalance: true, modelApply: { 'other-pro': true } })
  assert.equal(sends.length, 0, 'not sent synchronously')
  assert.equal(scheduled.length, 1, 'one debounce timer')
  assert.equal(scheduled[0].ms, 120)
  scheduled.shift().fn()
  await tick()
  assert.equal(sends.length, 1)
  assert.deepEqual(sends[0], { enabled: true, showBalance: true, modelApply: { 'other-pro': true } })
  waiters.shift()({ ok: true })
  assert.deepEqual(await first, { ok: true })
  assert.deepEqual(await second, { ok: true })
})

test('client: configure queue serializes requests and merges edits made during a save', async () => {
  const sends = []
  const scheduled = []
  const resolvers = []
  const queue = createConfigureQueue({
    send: (patch) => {
      sends.push(patch)
      return new Promise((resolve) => { resolvers.push(resolve) })
    },
    schedule: (fn) => { scheduled.push(fn) },
  })
  const p1 = queue.push({ enabled: true })
  scheduled.shift()()
  await tick()
  assert.equal(sends.length, 1)
  const p2 = queue.push({ lang: 'ko' })
  const p3 = queue.push({ showBalance: true })
  assert.equal(sends.length, 1, 'second batch waits for the in-flight save')
  resolvers.shift()({ ok: true })
  assert.deepEqual(await p1, { ok: true })
  await tick()
  scheduled.shift()()
  await tick()
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[1], { lang: 'ko', showBalance: true })
  resolvers.shift()({ ok: true })
  assert.deepEqual(await p2, { ok: true })
  assert.deepEqual(await p3, { ok: true })
})

test('client: queue failure resolves current and pending waiters and does not send the dropped batch', async () => {
  const sends = []
  const scheduled = []
  let resolveFirst
  const queue = createConfigureQueue({
    send: (patch) => {
      sends.push(patch)
      return new Promise((resolve) => { resolveFirst = resolve })
    },
    schedule: (fn) => { scheduled.push(fn) },
  })
  const p1 = queue.push({ enabled: true })
  scheduled.shift()()
  await tick()
  const p2 = queue.push({ showBalance: true })
  assert.equal(sends.length, 1)
  resolveFirst({ ok: false, error: 'configEditor unavailable' })
  const failure = { ok: false, error: 'configEditor unavailable' }
  assert.deepEqual(await p1, failure)
  assert.deepEqual(await p2, failure, 'queued edits report the same failure instead of being silently lost')
  assert.equal(sends.length, 1)
  await tick()
  assert.equal(scheduled.length, 0, 'no follow-up send after failure')
  assert.equal(queue.isPending(), false)
})

test('client: a throwing send is normalized to ok:false and dispose cancels pending work', async () => {
  const scheduled = []
  const queue = createConfigureQueue({
    send: async () => { throw new Error('network down') },
    schedule: (fn) => { scheduled.push(fn) },
    debounceMs: 1,
  })
  const p = queue.push({ enabled: true })
  scheduled.shift()()
  assert.deepEqual(await p, { ok: false, error: 'network down' })

  const scheduled2 = []
  let sent2 = 0
  const queue2 = createConfigureQueue({
    send: async () => { sent2++; return { ok: true } },
    schedule: (fn) => { scheduled2.push(fn) },
    debounceMs: 1,
  })
  const pending = queue2.push({ enabled: true })
  assert.equal(scheduled2.length, 1, 'one debounce timer was scheduled')
  queue2.dispose()
  assert.deepEqual(await pending, { ok: false, error: 'configure queue disposed' })
  scheduled2.shift()()
  await tick()
  assert.equal(sent2, 0, 'disposed queue never sends')
})

test('client: retry predicate covers route-gap 405/404 and JSON fallbacks but not app rejections', () => {
  const err = (status, message = 'http') => Object.assign(new Error(message), status === undefined ? {} : { status })
  assert.equal(isRetryableRequestError(err(405, 'save-money http 405')), true)
  assert.equal(isRetryableRequestError(err(404)), true)
  assert.equal(isRetryableRequestError(err(503)), true)
  assert.equal(isRetryableRequestError(new SyntaxError('Unexpected token < in JSON at position 0')), true)
  assert.equal(isRetryableRequestError(new TypeError('Failed to fetch')), true)
  assert.equal(isRetryableRequestError(err(400, 'enabled must be a boolean')), false)
  assert.equal(isRetryableRequestError(err(500, 'internal error')), false)
  assert.equal(isRetryableRequestError({ ok: false, error: 'validation' }), false)
  assert.equal(isRetryableRequestError({ ok: false, error: 'Configuration entry is no longer available' }), true)
})
test('client: withRequestRetry retries reload-window 405 then succeeds, and does not retry validation failures', async () => {
  let attempts = 0
  const waits = []
  const result = await withRequestRetry(
    async () => {
      attempts++
      if (attempts < 3) throw Object.assign(new Error('save-money http 405'), { status: 405 })
      return { ok: true }
    },
    [150, 300, 600],
    async (ms) => { waits.push(ms) },
  )
  assert.deepEqual(result, { ok: true })
  assert.equal(attempts, 3)
  assert.deepEqual(waits, [150, 300])

  let rejected = 0
  await assert.rejects(() => withRequestRetry(
    async () => { rejected++; throw Object.assign(new Error('bad patch'), { status: 400 }) },
    [150, 300],
    async () => {},
  ), /bad patch/)
  assert.equal(rejected, 1, 'non-retryable rejection is attempted once')
})
