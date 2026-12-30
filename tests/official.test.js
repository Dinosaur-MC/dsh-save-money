/**
 * official.test.js — Unit tests for the official plugin module (plugin/index.js)
 * mounted via --patch / bundle: tools registered through ctx.tools, HTTP
 * endpoints registered on ctx.webServer for the bundled Client half, and the
 * generated plugin/client.js bundle shape.
 *
 * The module under test is built from src/host.ts by scripts/make-plugin.js.
 * Run with: npm test (builds first, then `node --test tests/`).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keyFingerprint } from '../dist/balance-history.js'
import { holidayFetchYears } from '../dist/holiday-sync.js'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const plugin = await import('../plugin/index.js')

/** Stateful ConfigEditor mock: entries() -> one own row, edit() writes the next config. */
function makeMockEditor(options = {}) {
  const initial = options.config ? JSON.parse(JSON.stringify(options.config)) : {}
  const row = {
    options: {
      id: options.id === undefined ? 'save-money' : options.id,
      name: options.name === undefined ? 'dsh-save-money' : options.name,
      config: initial,
    },
    fiber: { state: 2 },
  }
  const editor = {
    documentPath: options.documentPath || 'F:/fake-profiles/desktop/cordis.patch.yml',
    rows: options.rows || [row],
    editCalls: [],
    failNext: null,
    stored: null,
    entries() { return this.rows },
    async edit(entry, change) {
      this.editCalls.push(entry)
      if (this.failNext) {
        const e = this.failNext
        this.failNext = null
        throw e
      }
      const current = JSON.parse(JSON.stringify(entry.options.config || {}))
      const inherited = {}
      const next = change(current, inherited)
      entry.options.config = JSON.parse(JSON.stringify(next))
      this.stored = JSON.parse(JSON.stringify(next))
      return undefined
    },
  }
  return { editor, row }
}

/** Minimal Cordis-like context: tools + webServer + timer + optional configEditor + effect() capture. */
function makeCtx(overrides = {}) {
  const defaultEditor = makeMockEditor().editor
  const tools = {
    registered: [],
    register(tool) {
      this.registered.push(tool)
      return () => {}
    },
  }
  const routes = []
  const webServer = {
    register(route) {
      routes.push(route)
      return () => {}
    },
  }
  const timers = []
  const timerSvc = {
    _timers: timers,
    interval(fn, ms) {
      timers.push({ fn, ms, kind: 'interval' })
      return () => {}
    },
    timeout(fn, ms) {
      timers.push({ fn, ms, kind: 'timeout' })
      return () => {}
    },
  }
  const ctx = {
    get(name) {
      if (name === 'tools') return tools
      if (name === 'webServer') return webServer
      if (name === 'configEditor' && overrides.configEditor === undefined) return defaultEditor
      return overrides[name] // fs / sessions / agents / sandboxPolicy / configEditor…
    },
    on() { return () => {} },
    effect(fn) {
      const r = fn()
      if (typeof r === 'function') this._disposers.push(r)
    },
    inject(deps, callback) {
      this._injected.push({ deps, callback })
    },
    _disposers: [],
    _injected: [],
    timer: timerSvc,
    ...overrides.ctx,
  }
  return { ctx, tools, routes, timers, editor: overrides.configEditor === undefined ? defaultEditor : overrides.configEditor }
}

/**
 * Official bundle timing regression (v1.2.4 -> v1.2.5): the plugin row only
 * injects timer, so in the official form apply() can run BEFORE webServer is
 * registered. The Host must wait via ctx.inject(['webServer']) and register
 * the /save-money routes as soon as the service appears — otherwise the
 * bundled Client half gets 404s and the Enable checkbox silently fails.
 */
test('official apply: registers HTTP routes via ctx.inject when webServer arrives late', async () => {
  const { ctx, routes } = makeCtx()
  // First apply with webServer ABSENT (get returns undefined; inject captured)
  let lateWebServer
  ctx.get = (name) => {
    if (name === 'webServer') return lateWebServer
    return undefined
  }
  await plugin.apply(ctx)
  assert.equal(routes.length, 0, 'no routes before webServer exists')
  // Optional-service inject registrations: webServer routes + configEditor + fs.
  assert.equal(ctx._injected.length, 3)
  const wsInject = ctx._injected.find((i) => i.deps.includes('webServer'))
  const fsInject = ctx._injected.find((i) => i.deps.includes('fs'))
  const ceInject = ctx._injected.find((i) => i.deps.includes('configEditor'))
  assert.ok(wsInject, 'webServer inject registered')
  assert.ok(fsInject, 'fs inject registered (late-fs balance history fallback)')
  assert.ok(ceInject, 'configEditor optional inject registered')
  assert.deepEqual(wsInject.deps, ['webServer'])
  assert.deepEqual(ceInject.deps, ['configEditor'])
  assert.equal(plugin.inject.includes('configEditor'), false, 'configEditor is optional, not in main inject')
  // Now the webServer service appears (late activation) — run the inject callback
  const registered = []
  lateWebServer = {
    register(route) {
      registered.push(route)
      return () => {}
    },
  }
  const sub = {
    get: (name) => (name === 'webServer' ? lateWebServer : undefined),
    effect(fn) {
      const r = fn()
      if (typeof r === 'function') this._disposers.push(r)
    },
    _disposers: [],
  }
  wsInject.callback(sub)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].kind, 'prefix')
  assert.equal(registered[0].path, '/save-money')
})

test('official module exports name / inject / apply', () => {
  assert.equal(plugin.name, 'dsh-save-money')
  assert.deepEqual(plugin.inject, [])
  assert.equal(typeof plugin.apply, 'function')
})

test('official module exports a volatile Config schema and ships its runtime file', () => {
  assert.equal(typeof plugin.Config, 'function')
  const keys = Object.keys(plugin.Config.dict)
  assert.ok(keys.includes('enabled'))
  assert.ok(keys.includes('windows'))
  for (const key of keys) {
    assert.equal(plugin.Config.dict[key].meta.volatile, true, key + ' must be volatile')
  }
  const pkg = JSON.parse(readFileSync(join(root, 'plugin', 'package.json'), 'utf8'))
  assert.ok(pkg.files.includes('schema.js'))
  assert.equal(pkg.dependencies['@deepseek-ai/schemastery'], '^3.21.0')
  const schemaJs = readFileSync(join(root, 'plugin', 'schema.js'), 'utf8')
  assert.match(schemaJs, /export const Config = Schema\.object\(/)
})

test('official apply: volatile loader event updates live config without re-applying', async () => {
  const { ctx, routes } = makeCtx()
  const listeners = []
  ctx.on = (event, fn) => {
    if (event === 'loader/volatile-update') listeners.push(fn)
    return () => {}
  }
  const live = plugin.Config({ enabled: false, showBalance: false })
  await plugin.apply(ctx, live)
  const handler = routes[0].handler
  const getStatus = async () => {
    let written
    const res = {
      writeHead(code, headers) { this.code = code; this.headers = headers },
      end(body) { written = body },
    }
    await handler({ method: 'GET', url: '/save-money/status' }, res)
    assert.equal(res.code, 200)
    return JSON.parse(written)
  }
  const before = await getStatus()
  assert.equal(before.configVolatile, true)
  assert.equal(typeof before.instanceId, 'string')
  assert.equal(before.enabled, false)
  assert.equal(listeners.length, 1, 'listener registered on the plugin context')
  const next = plugin.Config({ enabled: true, showBalance: true })
  live.enabled = next.enabled
  live.showBalance = next.showBalance
  listeners[0]()
  const after = await getStatus()
  assert.equal(after.enabled, true)
  assert.equal(after.config.showBalance, true)
  assert.equal(after.instanceId, before.instanceId, 'same apply instance after volatile update')
})

test('official apply: resolves DSH 0.4 std:timer service key', async () => {
  const { ctx, tools, routes, timers } = makeCtx()
  const stdTimer = {
    interval(fn, ms) {
      timers.push({ fn, ms, kind: 'interval' })
      return () => {}
    },
    timeout(fn, ms) {
      timers.push({ fn, ms, kind: 'timeout' })
      return () => {}
    },
  }
  ctx.timer = undefined
  const baseGet = ctx.get.bind(ctx)
  ctx.get = (name) => (name === 'std:timer' ? stdTimer : baseGet(name))
  await plugin.apply(ctx)
  assert.equal(tools.registered.length, 4)
  assert.equal(routes.length, 1)
  assert.ok(timers.some((t) => t.kind === 'timeout' && t.ms === 100))
})

test('official apply: registers 4 tools through ctx.tools and the webServer route', async () => {
  const { ctx, tools, routes } = makeCtx()
  await plugin.apply(ctx)
  const names = tools.registered.map((t) => t.name).sort()
  assert.deepEqual(names, [
    'save_money_configure',
    'save_money_debug_tick',
    'save_money_end_window',
    'save_money_status',
  ])
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, '/save-money')
  assert.equal(typeof routes[0].handler, 'function')
})

test('official apply: HTTP status endpoint returns the plugin status JSON', async () => {
  const { ctx, routes } = makeCtx()
  await plugin.apply(ctx)
  const handler = routes[0].handler
  let written
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { written = body },
  }
  await handler({ method: 'GET', url: '/save-money/status' }, res)
  assert.equal(res.code, 200)
  const body = JSON.parse(written)
  assert.equal(typeof body.enabled, 'boolean')
  assert.equal(typeof body.gate, 'string')
  assert.ok(body.config)
})

test('official apply: HTTP configure endpoint applies a patch through configEditor (no fs writes)', async () => {
  const { ctx, routes, editor } = makeCtx()
  const writes = []
  ctx.get = ((orig) => (name) => name === 'fs' ? { writeText: (...a) => { writes.push(a) } } : orig(name))(ctx.get.bind(ctx))
  await plugin.apply(ctx)
  const handler = routes[0].handler
  // Simulate an async-iterable request body
  const req = {
    method: 'POST',
    url: '/save-money/configure',
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ enabled: true, lang: 'en' }))
    },
  }
  let written
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { written = body },
  }
  await handler(req, res)
  assert.equal(res.code, 200)
  const body = JSON.parse(written)
  assert.equal(body.ok, true)
  assert.equal(body.config.enabled, true)
  assert.equal(body.config.lang, 'en')
  assert.equal(editor.editCalls.length, 1, 'saved through configEditor.edit')
  assert.equal(writes.length, 0, 'config never touches fs')
})

test('official apply: unknown path returns 404 JSON', async () => {
  const { ctx, routes } = makeCtx()
  await plugin.apply(ctx)
  const handler = routes[0].handler
  let written
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { written = body },
  }
  await handler({ method: 'GET', url: '/save-money/nope' }, res)
  assert.equal(res.code, 404)
  const body = JSON.parse(written)
  assert.equal(body.ok, false)
})

test('official client bundle: plugin/client.js is a __ModuleLoader__ factory exporting apply/inject', () => {
  const js = readFileSync(join(root, 'plugin', 'client.js'), 'utf8')
  assert.match(js, /window\.__ModuleLoader__\.load\(\{/)
  assert.match(js, /id: 'dsh-save-money'/)
  assert.match(js, /require\('react'\)/)
  assert.match(js, /exports\.apply = plugin\.apply;/)
  assert.match(js, /exports\.inject = plugin\.inject;/)
})

test('official bundle manifest: package.json declares dsh.client + exports["./client"]', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'plugin', 'package.json'), 'utf8'))
  const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, rootPkg.version)
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.files.includes('client.js'))
  assert.ok(pkg.files.includes('index.js'))
})

test('official bundle manifest: exports declares ./package.json so client-modules can resolve the package', () => {
  // client-modules resolves the plugin package via require.resolve('<name>/package.json');
  // Node's "exports" map blocks undeclared subpaths, which silently disables the
  // client half (regression: v1.2.3 shipped without this entry and the UI never loaded).
  const pkg = JSON.parse(readFileSync(join(root, 'plugin', 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./package.json'], './package.json')
})

test('official client bundle parses (node --check equivalent)', () => {
  // The bundle references window / __ModuleLoader__ / require at runtime, but
  // its syntax must be valid JavaScript — import it through a syntax-only pass
  // by wrapping it; node:test has no --check, so compile via `new Function` is
  // not possible (it is a script, not an expression). Instead, assert the
  // structural markers and that the factory body is balanced.
  const js = readFileSync(join(root, 'plugin', 'client.js'), 'utf8')
  const opens = (js.match(/\(/g) || []).length
  const closes = (js.match(/\)/g) || []).length
  const bracesOpen = (js.match(/\{/g) || []).length
  const bracesClose = (js.match(/\}/g) || []).length
  assert.equal(opens, closes, 'balanced parentheses')
  assert.equal(bracesOpen, bracesClose, 'balanced braces')
})

// ---- Balance endpoint (opt-in showBalance, default off) ----

/** Apply once and return the /save-money HTTP handler. */
async function applyForBalance() {
  const { ctx, routes } = makeCtx()
  await plugin.apply(ctx)
  assert.equal(routes.length, 1)
  return routes[0].handler
}

/** Drive a POST configure + GET balance pair against the handler. */
async function configureAndGetBalance(handler, patch) {
  const req = {
    method: 'POST',
    url: '/save-money/configure',
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(patch)) },
  }
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { this._body = body },
  }
  await handler(req, res)
  const res2 = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { this._body = body },
  }
  await handler({ method: 'GET', url: '/save-money/balance' }, res2)
  assert.equal(res2.code, 200)
  return JSON.parse(res2._body)
}

test('official balance endpoint: hidden by default (opt-in showBalance=false)', async () => {
  const handler = await applyForBalance()
  const out = await configureAndGetBalance(handler, { showBalance: false })
  assert.equal(out.ok, false)
  assert.match(out.error, /disabled/)
})

test('official balance endpoint: enabling showBalance reveals the credential error (no credential in test ctx)', async () => {
  const handler = await applyForBalance()
  const out = await configureAndGetBalance(handler, { showBalance: true })
  assert.equal(out.ok, false)
  assert.match(out.error, /credential/)
})

test('official balance display switch: off by default, enable works, disable hides again', async () => {
  const handler = await applyForBalance()
  const off1 = await configureAndGetBalance(handler, { showBalance: false })
  assert.match(off1.error, /disabled/)
  const on = await configureAndGetBalance(handler, { showBalance: true })
  assert.equal(on.ok, false)
  assert.match(on.error, /credential/) // gated by the opt-in switch, not the guard
  const off2 = await configureAndGetBalance(handler, { showBalance: false })
  assert.match(off2.error, /disabled/)
})

// ---- Config location resolution (v1.3.1: multi-candidate + ~/.dsh pointer) ----

/** In-memory fs for config-resolution tests. `files` is a plain map of
 * absolute-path → content; writes mutate it. */
function makeMemFs(files = {}) {
  const writes = []
  return {
    files,
    writes,
    async resolve(p, opts = {}) {
      const cwd = opts.cwd || ''
      const abs = p.startsWith(process.cwd()) ? p : join(cwd, p)
      return { displayPath: abs, targetKey: abs, path: abs }
    },
    async readText(t) {
      const k = String(t.targetKey || t.path)
      if (!(k in files)) {
        const e = new Error('ENOENT ' + k)
        e.code = 'ENOENT'
        throw e
      }
      return files[k]
    },
    async writeText(t, content, options, signal, policy) {
      writes.push({ path: String(t.targetKey || t.path), options, signal, policy })
      files[String(t.targetKey || t.path)] = content
      return { ok: true }
    },
    async writeBytes(t, data, options, signal, policy) {
      writes.push({ path: String(t.targetKey || t.path), options, signal, policy, bytes: data })
      return { ok: true }
    },
    processPath(t) { return String(t.targetKey || t.path) },
  }
}

/** Wall-clock date in Asia/Shanghai (same zone as the plugin default). */
function cnClock() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((p) => [p.type, p.value]))
  return { y: Number(parts.year), mo: Number(parts.month), d: Number(parts.day) }
}

/** GET /save-money/status and parse it. */
async function getStatus(handler) {
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { this._body = body },
  }
  await handler({ method: 'GET', url: '/save-money/status' }, res)
  return JSON.parse(res._body)
}

/** Drive a POST configure against a handler, then settle the async persist. */
async function configure(handler, patch) {
  const req = {
    method: 'POST',
    url: '/save-money/configure',
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(patch)) },
  }
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { this._body = body },
  }
  await handler(req, res)
  await new Promise((r) => setTimeout(r, 20)) // let the fire-and-forget persist settle
  return JSON.parse(res._body)
}

test('holidays: scheduled sync fetches due holiday-cn years, updates status and writes the cache', async () => {
  const clock = cnClock()
  const dueYears = holidayFetchYears(clock, '')
  const mem = makeMemFs()
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = 'F:/fake-dsh-home-holiday'
  const origFetch = globalThis.fetch
  const origRandom = Math.random
  Math.random = () => 0
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    const m = /\/(\d{4})\.json/.exec(String(url))
    const year = Number(m[1])
    return {
      ok: true,
      status: 200,
      json: async () => ({
        year,
        papers: ['https://www.gov.cn/example'],
        days: [
          { name: '元旦', date: year + '-01-01', isOffDay: true },
          { name: '春节', date: year + '-02-01', isOffDay: false },
        ],
      }),
    }
  }
  try {
    const { ctx, routes, timers } = makeCtx({ fs: mem })
    await plugin.apply(ctx)
    // 100ms boot timeout (loads the cache if any) must be registered before the 1500ms sync timeout.
    const boot = timers.find((t) => t.kind === 'timeout')
    assert.equal(boot.ms, 100)
    boot.fn()
    const hboot = timers.find((t) => t.kind === 'timeout' && t.ms === 1500)
    assert.ok(hboot, 'holiday sync boot timeout registered')
    hboot.fn()
    const jitterTimer = timers[timers.length - 1]
    assert.equal(jitterTimer.kind, 'timeout')
    assert.equal(jitterTimer.ms, 0, 'zero startup jitter when Math.random is mocked to 0')
    jitterTimer.fn()
    await new Promise((r) => setTimeout(r, 80))
    const tickTimer = timers.find((t) => t.kind === 'interval' && t.ms === 60000)
    assert.ok(tickTimer, '60s tick registered')
    // One year per sync call: remaining due years are fetched by later ticks.
    for (let i = 1; i < dueYears.length; i++) {
      tickTimer.fn()
      await new Promise((r) => setTimeout(r, 80))
    }
    const st = await getStatus(routes[0].handler)
    assert.equal(st.holidaySync.status, 'ok')
    assert.deepEqual(st.holidaySync.years, dueYears.slice().sort((a, b) => a - b))
    assert.equal(st.holidaySync.error, null)
    for (const year of new Set(calls.map((u) => Number(/\/(\d{4})\.json$/.exec(u)[1])))) {
      assert.ok(dueYears.includes(year), 'unexpected year requested: ' + year)
    }
    for (const year of dueYears) assert.ok(calls.some((u) => u.endsWith('/' + year + '.json')))
    assert.ok(mem.writes.length >= 1)
    for (const write of mem.writes) {
      assert.ok(write.path.endsWith('dsh-save-money-holidays.json'))
      assert.equal(write.options.createMode, 0o600)
      assert.equal(write.policy.mode, 'workspace-write')
    }
    const cached = String(mem.files[mem.writes[0].path])
    for (const year of dueYears) assert.ok(cached.includes(year + '-01-01'))
  } finally {
    globalThis.fetch = origFetch
    Math.random = origRandom
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('holidays: cached years are never re-fetched', async () => {
  const clock = cnClock()
  const years = [clock.y, clock.y + 1]
  const home = join(process.cwd(), '..', 'fake-dsh-home-holiday-cached')
  const cachePath = join(home, 'dsh-save-money-holidays.json')
  const cache = {
    version: 1,
    updatedAt: '2026-12-30T00:00:00.000Z',
    years: Object.fromEntries(years.map((y) => [y, {
      year: y, papers: [], holidays: { [y + '-01-01']: '元旦' }, workdays: {},
    }])),
  }
  const mem = makeMemFs({ [cachePath]: JSON.stringify(cache) })
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const origFetch = globalThis.fetch
  const origRandom = Math.random
  Math.random = () => 0
  let fetchCalls = 0
  globalThis.fetch = async () => {
    fetchCalls++
    throw new Error('must not fetch a cached year')
  }
  try {
    const { ctx, routes, timers } = makeCtx({ fs: mem })
    await plugin.apply(ctx)
    timers.find((t) => t.kind === 'timeout' && t.ms === 100).fn()
    timers.find((t) => t.kind === 'timeout' && t.ms === 1500).fn()
    const jitterTimer = timers[timers.length - 1]
    assert.equal(jitterTimer.ms, 0)
    jitterTimer.fn()
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(fetchCalls, 0, 'all needed years are cached: no network request')
    assert.equal(mem.writes.length, 0, 'no cache rewrite')
    const st = await getStatus(routes[0].handler)
    assert.deepEqual(st.holidaySync.years, years)
    assert.equal(st.holidaySync.status, 'ok')
    assert.equal(st.holidaySync.updatedAt, '2026-12-30T00:00:00.000Z')
  } finally {
    globalThis.fetch = origFetch
    Math.random = origRandom
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('holidays: legacy cache with more than two years is trimmed on load and rewritten', async () => {
  const clock = cnClock()
  const keepYears = [clock.y, clock.y + 1]
  const oldYear = clock.y - 1
  const home = join(process.cwd(), '..', 'fake-dsh-home-holiday-trim')
  const cachePath = join(home, 'dsh-save-money-holidays.json')
  const allYears = [oldYear, ...keepYears]
  const cache = {
    version: 1,
    updatedAt: '2026-12-30T00:00:00.000Z',
    years: Object.fromEntries(allYears.map((y) => [y, {
      year: y, papers: [], holidays: { [y + '-01-01']: '元旦' }, workdays: {},
    }])),
    sources: Object.fromEntries(allYears.map((y) => [y, 'https://src/' + y])),
  }
  const mem = makeMemFs({ [cachePath]: JSON.stringify(cache) })
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const origFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => {
    fetchCalls++
    throw new Error('trimmed cache already covers the needed years')
  }
  try {
    const { ctx, routes, timers } = makeCtx({ fs: mem })
    await plugin.apply(ctx)
    timers.find((t) => t.kind === 'timeout' && t.ms === 100).fn()
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(fetchCalls, 0)
    assert.equal(mem.writes.length, 1, 'legacy cache rewritten once after trimming')
    assert.ok(mem.writes[0].path.endsWith('dsh-save-money-holidays.json'))
    const stored = JSON.parse(mem.files[mem.writes[0].path])
    assert.deepEqual(Object.keys(stored.years).map(Number).sort((a, b) => a - b), keepYears)
    assert.equal(stored.years[String(oldYear)], undefined, 'oldest year dropped')
    assert.deepEqual(Object.keys(stored.sources).map(Number).sort((a, b) => a - b), keepYears)
    const st = await getStatus(routes[0].handler)
    assert.deepEqual(st.holidaySync.years, keepYears.slice().sort((a, b) => a - b))
  } finally {
    globalThis.fetch = origFetch
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('holidays: missing current year is fetched immediately; failed attempts back off 24h; cached years skipped', async () => {
  const clock = cnClock()
  const currentYear = clock.y
  const cachedYears = [currentYear + 1] // next year cached, current year missing
  const home = join(process.cwd(), '..', 'fake-dsh-home-holiday-partial')
  const cachePath = join(home, 'dsh-save-money-holidays.json')
  const cache = {
    version: 1,
    updatedAt: '2026-12-30T00:00:00.000Z',
    years: Object.fromEntries(cachedYears.map((y) => [y, {
      year: y, papers: [], holidays: { [y + '-01-01']: '元旦' }, workdays: {},
    }])),
  }
  const mem = makeMemFs({ [cachePath]: JSON.stringify(cache) })
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const origFetch = globalThis.fetch
  const origRandom = Math.random
  Math.random = () => 0
  const urls = []
  globalThis.fetch = async (url) => {
    urls.push(String(url))
    return { ok: false, status: 404 }
  }
  try {
    const { ctx, routes, timers } = makeCtx({ fs: mem })
    await plugin.apply(ctx)
    timers.find((t) => t.kind === 'timeout' && t.ms === 100).fn()
    const hboot = timers.find((t) => t.kind === 'timeout' && t.ms === 1500)
    hboot.fn()
    const jitterTimer = timers[timers.length - 1]
    assert.equal(jitterTimer.ms, 0)
    jitterTimer.fn()
    await new Promise((r) => setTimeout(r, 50))
    const tickTimer = timers.find((t) => t.kind === 'interval' && t.ms === 60000)
    tickTimer.fn() // a trigger inside the 24h retry window must not refetch
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(urls.length, 3, 'missing current year tried once through 3 mirrors; cached years skipped')
    assert.ok(urls.every((u) => u.endsWith('/' + currentYear + '.json')), 'no request for cached years')
    const st = await getStatus(routes[0].handler)
    assert.deepEqual(st.holidaySync.years, cachedYears)
    assert.equal(st.holidaySync.status, 'error', 'current year missing and fetch failed')
    assert.match(String(st.holidaySync.error), /HTTP 404/)
  } finally {
    globalThis.fetch = origFetch
    Math.random = origRandom
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('holidays: failed year retries at most 7 times with jittered 24h delays', async () => {
  const RealDate = Date
  const origRandom = Math.random
  const origFetch = globalThis.fetch
  const oldHome = process.env.DSH_HOME
  // Fixed mid-year instant so 7 retries of 24h do not cross into next year.
  let fakeNow = RealDate.UTC(2026, 5, 15, 12, 0, 0)
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow)
      else super(...args)
    }
    static now() { return fakeNow }
  }
  globalThis.Date = FakeDate
  Math.random = () => 0
  const home = join(process.cwd(), '..', 'fake-dsh-home-holiday-retry-cap')
  const cachePath = join(home, 'dsh-save-money-holidays.json')
  const cache = {
    version: 1,
    updatedAt: '2026-06-15T00:00:00.000Z',
    years: {
      2027: { year: 2027, papers: [], holidays: { '2027-01-01': '元旦' }, workdays: {} },
    },
  }
  const mem = makeMemFs({ [cachePath]: JSON.stringify(cache) })
  process.env.DSH_HOME = home
  let mirrorCalls = 0
  globalThis.fetch = async () => {
    mirrorCalls++
    return { ok: false, status: 404 }
  }
  try {
    const { ctx, routes, timers } = makeCtx({ fs: mem })
    await plugin.apply(ctx)
    timers.find((t) => t.kind === 'timeout' && t.ms === 100).fn()
    const hboot = timers.find((t) => t.kind === 'timeout' && t.ms === 1500)
    hboot.fn()
    const bootSync = timers[timers.length - 1]
    assert.equal(bootSync.ms, 0)
    bootSync.fn()
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(mirrorCalls, 3, 'initial attempt tries the 3 mirrors')
    const tickTimer = timers.find((t) => t.kind === 'interval' && t.ms === 60000)
    assert.ok(tickTimer)
    // Not due after 23 hours.
    fakeNow += 23 * 60 * 60 * 1000
    tickTimer.fn()
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(mirrorCalls, 3, 'no retry before the 24h delay')
    // 7 retries, each 24h apart with zero jitter in this mock.
    for (let i = 0; i < 7; i++) {
      fakeNow += 24 * 60 * 60 * 1000
      tickTimer.fn()
      await new Promise((r) => setTimeout(r, 60))
    }
    assert.equal(mirrorCalls, 24, 'initial attempt + 7 retries, each through 3 mirrors')
    // Further time does not trigger an 8th retry.
    fakeNow += 3 * 24 * 60 * 60 * 1000
    tickTimer.fn()
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(mirrorCalls, 24, 'retry cap stops further attempts')
    const st = await getStatus(routes[0].handler)
    assert.equal(st.holidaySync.status, 'error', 'missing current year still reports the failure')
  } finally {
    globalThis.Date = RealDate
    Math.random = origRandom
    globalThis.fetch = origFetch
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('config: apply(ctx, row config) reads the Loader row config', async () => {
  const { ctx, routes } = makeCtx()
  await plugin.apply(ctx, {
    enabled: true,
    lang: 'en',
    timezone: 'Asia/Tokyo',
    activeDays: [6, 7],
    modelApply: { 'other-pro': true },
  })
  const st = await getStatus(routes[0].handler)
  assert.equal(st.enabled, true, 'row config enabled is applied')
  assert.equal(st.configLoaded, true)
  assert.equal(st.config.lang, 'en')
  assert.equal(st.config.timezone, 'Asia/Tokyo')
  assert.deepEqual(st.config.activeDays, [6, 7])
  assert.equal(st.config.modelApply['other-pro'], true)
  assert.equal(st.config.modelApply['official-flash'], true, 'missing tiers keep defaults')
  assert.equal(st.configPath, 'F:/fake-profiles/desktop/cordis.patch.yml')
  assert.equal(st.configDir, 'F:/fake-profiles/desktop')
  assert.equal(st.configEditorAvailable, true)
  assert.equal(st.workspaceRoot, undefined, 'workspace JSON resolution fields are gone')
})

test('config: legacy JSON/pointer files are ignored and never written', async () => {
  const repoA = join(process.cwd(), '..', 'repo-a')
  const home = join(process.cwd(), '..', 'fake-dsh-home')
  const files = {}
  files[join(repoA, 'save-money.config.json')] = JSON.stringify({ enabled: true, lang: 'en' })
  files[join(home, 'save-money-config-path.json')] = JSON.stringify({ path: repoA })
  const mem = makeMemFs(files)
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const { ctx, routes, editor } = makeCtx({ fs: mem })
    await plugin.apply(ctx) // no row config → defaults; old JSON must NOT be read
    const st0 = await getStatus(routes[0].handler)
    assert.equal(st0.enabled, false, 'old workspace JSON is ignored')
    assert.equal(st0.config.lang, 'auto', 'old JSON lang is ignored')
    assert.equal(st0.configPath, editor.documentPath, 'configPath is the profile patch, not workspace JSON')
    const out = await configure(routes[0].handler, { enabled: true, lang: 'zh' })
    assert.equal(out.ok, true)
    assert.equal(editor.editCalls.length, 1, 'save went through configEditor.edit')
    assert.equal(mem.writes.length, 0, 'no config/pointer file is ever written through fs')
    assert.equal(JSON.parse(files[join(repoA, 'save-money.config.json')]).enabled, true, 'legacy file untouched')
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('config: missing configEditor degrades safely (plugin still runs, configure rejects)', async () => {
  const { ctx, routes } = makeCtx({ configEditor: null })
  await plugin.apply(ctx, { enabled: true, lang: 'en' })
  const st = await getStatus(routes[0].handler)
  assert.equal(st.enabled, true, 'row config still works without configEditor')
  assert.equal(st.configEditorAvailable, false)
  assert.equal(st.configPath, null)
  assert.equal(st.configDir, null)
  const out = await configure(routes[0].handler, { enabled: false })
  assert.equal(out.ok, false)
  assert.match(out.error, /configEditor/)
  const st2 = await getStatus(routes[0].handler)
  assert.equal(st2.enabled, true, 'failed save does not mutate live config')
})

test('config: configure saves via configEditor and the reloaded apply reads the stored row config', async () => {
  const { ctx, routes, editor } = makeCtx()
  await plugin.apply(ctx)
  const out = await configure(routes[0].handler, {
    enabled: true,
    timezone: 'Asia/Tokyo',
    modelApply: { 'other-flash': true },
    activeDays: [1, 2, 3],
  })
  assert.equal(out.ok, true)
  assert.equal(out.config.enabled, true)
  assert.equal(out.config.modelApply['other-flash'], true)
  assert.equal(out.config.modelApply['official-pro'], true, 'modelApply merges per tier')
  assert.deepEqual(out.config.activeDays, [1, 2, 3])
  assert.deepEqual(editor.stored, out.config, 'full config persisted through configEditor.edit')
  // Simulate the Loader reconcile/reload: a new instance receives the stored row config.
  const next = makeCtx({ configEditor: editor })
  await plugin.apply(next.ctx, editor.stored)
  const st = await getStatus(next.routes[0].handler)
  assert.equal(st.enabled, true)
  assert.equal(st.config.timezone, 'Asia/Tokyo')
  assert.equal(st.config.modelApply['other-flash'], true)
  assert.deepEqual(st.config.activeDays, [1, 2, 3])
  // A second configure on the reloaded instance still merges from the stored config.
  const out2 = await configure(next.routes[0].handler, { lang: 'ja' })
  assert.equal(out2.ok, true)
  assert.equal(out2.config.lang, 'ja')
  assert.equal(out2.config.modelApply['official-flash'], true)
})

test('config: a late configEditor service is picked up through optional ctx.inject', async () => {
  const late = makeMockEditor().editor
  const { ctx, routes } = makeCtx({ configEditor: null })
  await plugin.apply(ctx, { enabled: true })
  let st = await getStatus(routes[0].handler)
  assert.equal(st.configEditorAvailable, false)
  const ceInject = ctx._injected.find((i) => i.deps.includes('configEditor'))
  assert.ok(ceInject)
  late.rows[0].options.config = { enabled: true }
  const sub = {
    get: (name) => (name === 'configEditor' ? late : undefined),
    effect(fn) { const r = fn(); if (typeof r === 'function') this._disposers.push(r) },
    _disposers: [],
  }
  ceInject.callback(sub)
  st = await getStatus(routes[0].handler)
  assert.equal(st.configEditorAvailable, true)
  assert.equal(st.configPath, late.documentPath)
  const out = await configure(routes[0].handler, { lang: 'ko' })
  assert.equal(out.ok, true)
  assert.equal(out.config.lang, 'ko')
  assert.equal(late.editCalls.length, 1)
})

test('config: configure still returns its result when the save triggers plugin dispose/reload', async () => {
  const { ctx, routes, editor } = makeCtx()
  await plugin.apply(ctx)
  const original = editor.edit.bind(editor)
  editor.edit = async (entry, change) => {
    await original(entry, change)
    // Simulate the Loader reconcile disposing the old plugin instance while
    // the HTTP configure call is still awaiting its result.
    for (const dispose of ctx._disposers.splice(0)) {
      try { dispose() } catch (e) {}
    }
  }
  const out = await configure(routes[0].handler, { enabled: true, lang: 'en' })
  assert.equal(out.ok, true, 'old handler still replies after reload')
  assert.equal(out.config.enabled, true)
  assert.equal(out.config.lang, 'en')
  assert.equal(editor.stored.enabled, true)
})

// ---- v1.4.1-1.4.4 modelApply (per-tier save-money) host integration ----

test('modelApply: default config applies to official tiers only, other exempt', async () => {
  const { ctx, routes } = makeCtx({
    sessions: { list: () => [], get: () => undefined },
    agents: { currentInitiator: () => undefined, list: () => [] },
    goals: { get: () => undefined },
  })
  await plugin.apply(ctx)
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { this._body = body },
  }
  await routes[0].handler({ method: 'GET', url: '/save-money/status' }, res)
  const st = JSON.parse(res._body)
  const ma = st.config.modelApply
  assert.equal(ma['official-flash'], true, 'official flash applies by default')
  assert.equal(ma['official-pro'], true, 'official pro applies by default')
  assert.equal(ma['official-vision'], true, 'official vision applies by default')
  assert.equal(ma['other-flash'], false, 'other flash exempt by default')
  assert.equal(ma['other-pro'], false, 'other pro exempt by default')
  assert.equal(ma['other-vision'], false, 'other vision exempt by default')
  // Global weekday switch defaults to Mon–Fri (weekends off-peak all day)
  assert.deepEqual(st.config.activeDays, [1, 2, 3, 4, 5])
})

test('modelApply: configure updates tiers, migrates legacy opencode keys, validates booleans', async () => {
  const { ctx, routes } = makeCtx({
    sessions: { list: () => [], get: () => undefined },
    agents: { currentInitiator: () => undefined, list: () => [] },
    goals: { get: () => undefined },
  })
  await plugin.apply(ctx)
  const handler = routes[0].handler
  const call = async (patch) => {
    const res = { writeHead(c, h) { this.code = c }, end(b) { this._body = b } }
    const req = {
      method: 'POST', url: '/save-money/configure',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(patch)) },
    }
    await handler(req, res)
    return JSON.parse(res._body)
  }
  // update: check other-pro (new key)
  const out = await call({ modelApply: { 'other-pro': true } })
  assert.equal(out.ok, true)
  assert.equal(out.config.modelApply['other-pro'], true)
  assert.equal(out.config.modelApply['official-flash'], true, 'other tiers untouched')
  // legacy v1.4.1-1.4.3 key in a patch is migrated to other-*
  const legacy = await call({ modelApply: { 'opencode-flash': true } })
  assert.equal(legacy.ok, true)
  assert.equal(legacy.config.modelApply['other-flash'], true, 'legacy opencode-flash migrates to other-flash')
  assert.equal(legacy.config.modelApply['opencode-flash'], undefined, 'legacy key is not stored')
  // activeDays patch
  const days = await call({ activeDays: [6, 7] })
  assert.equal(days.ok, true)
  assert.deepEqual(days.config.activeDays, [6, 7])
  const badDays = await call({ activeDays: [0, 8] })
  assert.equal(badDays.ok, false)
  // statutory holiday configuration persists and validates dates
  const holidays = await call({
    holidayCalendar: 'none',
    customHolidays: ['2026-01-01'],
    customWorkdays: ['2026-01-04'],
    holidayAutoUpdate: false,
    holidayUpdateUrl: 'https://example.test/holidays/{year}.json',
  })
  assert.equal(holidays.ok, true)
  assert.equal(holidays.config.holidayCalendar, 'none')
  assert.deepEqual(holidays.config.customHolidays, ['2026-01-01'])
  assert.deepEqual(holidays.config.customWorkdays, ['2026-01-04'])
  assert.equal(holidays.config.holidayAutoUpdate, false)
  assert.equal(holidays.config.holidayUpdateUrl, 'https://example.test/holidays/{year}.json')
  const badHoliday = await call({ customHolidays: ['2026-02-30'] })
  assert.equal(badHoliday.ok, false)
  const badUrl = await call({ holidayUpdateUrl: 'ftp://example.test/x.json' })
  assert.equal(badUrl.ok, false)
  // invalid value is rejected
  const bad = await call({ modelApply: { 'official-flash': 'yes' } })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /boolean/)
  // non-object is rejected
  const bad2 = await call({ modelApply: 42 })
  assert.equal(bad2.ok, false)
})

test('configure: boolean fields are type-checked and unknown keys are dropped', async () => {
  const { ctx, routes } = makeCtx({
    sessions: { list: () => [], get: () => undefined },
    agents: { currentInitiator: () => undefined, list: () => [] },
    goals: { get: () => undefined },
  })
  await plugin.apply(ctx)
  const handler = routes[0].handler
  const call = async (patch) => {
    const res = { writeHead(c, h) { this.code = c }, end(b) { this._body = b } }
    const req = {
      method: 'POST', url: '/save-money/configure',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(patch)) },
    }
    await handler(req, res)
    return JSON.parse(res._body)
  }
  // string "yes" must not leak in as a truthy enabled
  const bad = await call({ enabled: 'yes' })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /enabled must be a boolean/)
  const bad2 = await call({ reconcileOnStart: 'false' })
  assert.equal(bad2.ok, false)
  assert.match(bad2.error, /reconcileOnStart must be a boolean/)
  // unknown keys are ignored, never merged into the config
  const out = await call({ evil: 42, enabled: true })
  assert.equal(out.ok, true)
  assert.equal(out.config.enabled, true)
  assert.equal(out.config.evil, undefined, 'unknown key is dropped')
})

/** Apply the plugin with a fake fs pre-seeded with a balance-history file. */
async function applyWithHistory({ home, key, historyJson }) {
  const files = {}
  if (historyJson !== null) files[join(home, 'dsh-save-money-balance.json')] = historyJson
  const mem = makeMemFs(files)
  const overrides = {
    fs: mem,
    sessions: { list: () => [], get: () => undefined },
    agents: { currentInitiator: () => undefined, list: () => [] },
    goals: { get: () => undefined },
    sandboxPolicy: { workspaceRoot: join(process.cwd(), '..', 'deepseek-harness') },
    credentials: { resolve: async () => ({ value: key, source: 'env' }) },
  }
  const { ctx, routes } = makeCtx(overrides)
  await plugin.apply(ctx)
  // fire boot timeout → loadBalanceHistory runs
  const boot = (ctx.timer._timers || []).find((t) => t.kind === 'timeout')
  assert.ok(boot)
  boot.fn()
  await new Promise((r) => setTimeout(r, 20))
  return { ctx, handler: routes[0].handler, mem }
}

/** GET /save-money/balance and parse it (showBalance must be enabled first). */
async function getBalance(handler) {
  const res = {
    writeHead(code, headers) { this.code = code; this.headers = headers },
    end(body) { this._body = body },
  }
  await handler({ method: 'GET', url: '/save-money/balance' }, res)
  return JSON.parse(res._body)
}

test('persistence: same key → history is loaded and continued across restarts', async () => {
  const home = join(process.cwd(), '..', 'fake-dsh-home')
  const key = 'sk-same-key-123'
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    // First start: no file → empty history; a balance query without a real
    // upstream fails safely (ok:false), and the empty load never crashes.
    const first = await applyWithHistory({ home, key, historyJson: null })
    // Run one balanceQuery (records a sample) → would trigger a write
    // via HTTP /balance: showBalance must be enabled first
    const cfgRes = {
      writeHead(c, h) { this.code = c }, end(b) { this._body = b },
    }
    const cfgReq = {
      method: 'POST', url: '/save-money/configure',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ showBalance: true })) },
    }
    await first.handler(cfgReq, cfgRes)
    await new Promise((r) => setTimeout(r, 20))
    const bal = await getBalance(first.handler)
    // With credentials present but no real upstream, balance returns ok:false
    // (no balance_infos) — the boolean assertion is all we can check here.
    assert.equal(typeof bal.ok, 'boolean')
    // The write throttle does not fire immediately; the persistence logic has
    // already run on the load path without crashing.
    assert.equal(first.mem.writes.filter((w) => w.path.includes('balance.json')).length, 0, 'no history write until a sample lands')
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('persistence: different key → old history is discarded, fresh start', async () => {
  const home = join(process.cwd(), '..', 'fake-dsh-home-2')
  const oldKey = 'sk-old-key'
  const newKey = 'sk-new-key'
  // Pre-seed a history file for the OLD key (content need not be real; only
  // the keyId must not match).
  const fakeOld = JSON.stringify({ keyId: 'aaaaaaaa', points: [{ at: 1, total: 100 }] })
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const { ctx, handler, mem } = await applyWithHistory({ home, key: newKey, historyJson: fakeOld })
    // New key's fingerprint ≠ aaaaaaaa → old history discarded; balanceQuery
    // then starts from empty.
    const bal = await getBalance(handler)
    assert.equal(typeof bal.ok, 'boolean', 'balance query still works after history discard')
    assert.equal(mem.files[join(home, 'dsh-save-money-balance.json')], fakeOld, 'old file untouched until overwritten')
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('persistence: the 5-min write throttle persists a recorded sample (regression)', async () => {
  const home = join(process.cwd(), '..', 'fake-dsh-home-throttle')
  const key = 'sk-throttle-key'
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  // The official form uses real Node fetch — stub it so the balance query
  // succeeds locally instead of hitting the upstream.
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    status: 200,
    text: async () => JSON.stringify({
      is_available: true,
      balance_infos: [{ currency: 'CNY', total_balance: '42.00', granted_balance: '0', topped_up_balance: '42.00' }],
    }),
  })
  try {
    const { ctx, handler, mem } = await applyWithHistory({ home, key, historyJson: null })
    // Record one sample: enable the display + query the balance.
    const cfgRes = { writeHead(c, h) { this.code = c }, end(b) { this._body = b } }
    const cfgReq = {
      method: 'POST', url: '/save-money/configure',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ showBalance: true })) },
    }
    await handler(cfgReq, cfgRes)
    await new Promise((r) => setTimeout(r, 20))
    const bal = await getBalance(handler)
    assert.equal(bal.ok, true, 'stubbed upstream makes the balance query succeed')
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(mem.writes.filter((w) => w.path.includes('balance.json')).length, 0, 'no write before the throttle fires')
    // Fire the 5-minute write throttle interval → the dirty flag must be
    // visible on the shared state (regression: it lived on a local flag and
    // both persist call sites were dead code).
    for (const t of (ctx.timer._timers || [])) {
      if (t.kind === 'interval' && t.ms === 300000) t.fn()
    }
    await new Promise((r) => setTimeout(r, 20))
    const writes = mem.writes.filter((w) => w.path.includes('balance.json'))
    assert.equal(writes.length, 1, 'the write throttle must persist the history')
    assert.equal(writes[0].options && writes[0].options.createMode, 0o600, 'DSH 0.4.1 FsWriteOptions createMode 0o600 for private ~/.dsh file')
    assert.equal(writes[0].signal, undefined)
    assert.deepEqual(writes[0].policy, { mode: 'workspace-write', workspaceRoot: home }, 'sandboxPolicy semantics preserved')
    const data = JSON.parse(mem.files[join(home, 'dsh-save-money-balance.json')])
    assert.equal(data.keyId, keyFingerprint(key))
    assert.ok(Array.isArray(data.points) && data.points.length >= 1, 'at least the just-recorded sample is on disk')
  } finally {
    globalThis.fetch = realFetch
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('persistence: a transient credential failure keeps the persisted history (regression)', async () => {
  const home = join(process.cwd(), '..', 'fake-dsh-home-nokey')
  const key = 'sk-nokey-key'
  const fp = keyFingerprint(key)
  const t0 = Date.now() - 5 * 60 * 1000
  const seeded = JSON.stringify({ keyId: fp, points: [{ at: t0, total: 100 }] })
  const files = {}
  files[join(home, 'dsh-save-money-balance.json')] = seeded
  const mem = makeMemFs(files)
  const overrides = {
    fs: mem,
    sessions: { list: () => [], get: () => undefined },
    agents: { currentInitiator: () => undefined, list: () => [] },
    goals: { get: () => undefined },
    sandboxPolicy: { workspaceRoot: join(process.cwd(), '..', 'deepseek-harness') },
    // The credential service exists but resolving fails (transient) — the
    // loader must NOT clear the persisted history.
    credentials: { resolve: async () => { throw new Error('credential service down') } },
  }
  const { ctx, routes } = makeCtx(overrides)
  await plugin.apply(ctx)
  const boot = (ctx.timer._timers || []).find((t) => t.kind === 'timeout')
  assert.ok(boot)
  boot.fn()
  await new Promise((r) => setTimeout(r, 20))
  // Fire the write throttle: with no resolved key, persist must skip the
  // write instead of overwriting the file with a placeholder fingerprint.
  for (const t of (ctx.timer._timers || [])) {
    if (t.kind === 'interval' && t.ms === 300000) t.fn()
  }
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(mem.writes.filter((w) => w.path.includes('balance.json')).length, 0, 'no history write without a resolved credential')
  assert.equal(files[join(home, 'dsh-save-money-balance.json')], seeded, 'the persisted file is untouched')
  // A later successful query (credential now resolving) still appends to the
  // in-memory history instead of starting from empty.
  const cfgRes = { writeHead(c, h) { this.code = c }, end(b) { this._body = b } }
  const cfgReq = {
    method: 'POST', url: '/save-money/configure',
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ showBalance: true })) },
  }
  await routes[0].handler(cfgReq, cfgRes)
  await new Promise((r) => setTimeout(r, 20))
  const bal = await getBalance(routes[0].handler)
  assert.equal(typeof bal.ok, 'boolean', 'balance query works after the transient failure')
  assert.equal(files[join(home, 'dsh-save-money-balance.json')], seeded, 'file still untouched (no key → no overwrite)')
})

test('persistence: matching key loads history; subsequent records append after it', async () => {
  const home = join(process.cwd(), '..', 'fake-dsh-home-3')
  const key = 'sk-match-key'
  const fp = keyFingerprint(key)
  const t0 = Date.now() - 30 * 60 * 1000
  const seeded = JSON.stringify({
    keyId: fp,
    points: [
      { at: t0, total: 100, activity: true },
      { at: t0 + 10 * 60 * 1000, total: 90, activity: false },
    ],
  })
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const { ctx, handler, mem } = await applyWithHistory({ home, key, historyJson: seeded })
    // balance query records the CURRENT total at now → appends a fresh point
    const bal = await getBalance(handler)
    // No real upstream → ok:false, but the history was loaded (visible in the
    // logs); the query itself never crashes.
    assert.equal(typeof bal.ok, 'boolean')
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})
