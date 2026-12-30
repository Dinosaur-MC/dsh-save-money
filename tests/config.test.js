/**
 * config.test.js — Unit tests for the profile-patch config controller
 * (dist/config.js built from src/config.ts) and the DSH 0.4.1 fs write API.
 *
 * Covers: configEditor roundtrip, per-profile documentPath isolation, row
 * matching variants, missing/ambiguous rows, missing configEditor, validation
 * (modelApply merge, windows, activeDays, ...), serialized saves with Loader
 * reload races, and static/runtime checks for fs FsWriteOptions.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONFIG_DEFAULTS,
  applyConfigPatch,
  cloneDefaults,
  coerceConfig,
  createConfig,
  dirOfPath,
  findSaveMoneyEntry,
  hasVolatileConfig,
  isSaveMoneyRow,
  readConfigInput,
} from '../dist/config.js'
import { Config as SaveMoneyConfigSchema } from '../dist/schema.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Stateful ConfigEditor mock backed by one profile's patch rows. */
function makeProfileEditor({ documentPath, initialConfig = {}, id = 'save-money', name = 'dsh-save-money' }) {
  const rows = [{
    options: { id, name, config: JSON.parse(JSON.stringify(initialConfig)) },
    fiber: { state: 2 },
  }]
  const editor = {
    documentPath,
    rows,
    patch: null,
    history: [],
    editCalls: [],
    active: 0,
    maxActive: 0,
    staleOnce: false,
    replaceEntryOnEdit: false,
    entries() { return rows.filter((r, i) => rows.indexOf(r) === i) },
    async edit(entry, change) {
      if (editor.failNext) {
        const e = editor.failNext
        editor.failNext = null
        throw e
      }
      if (editor.staleOnce) {
        editor.staleOnce = false
        const replacement = {
          options: { ...entry.options, config: JSON.parse(JSON.stringify(entry.options.config || {})) },
          fiber: { state: 2 },
        }
        rows[0] = replacement
        throw new Error('Configuration entry is no longer available')
      }
      if (!rows.includes(entry)) throw new Error('Configuration entry changed during reload')
      editor.editCalls.push(entry)
      editor.active++
      editor.maxActive = Math.max(editor.maxActive, editor.active)
      try {
        // Yield so an unserialized caller would overlap and be detected.
        await new Promise((r) => setImmediate(r))
        const current = JSON.parse(JSON.stringify(entry.options.config || {}))
        const inherited = {}
        const next = change(current, inherited)
        const saved = JSON.parse(JSON.stringify(next))
        editor.patch = { id: entry.options.id, name: entry.options.name, config: saved }
        editor.history.push(JSON.parse(JSON.stringify(editor.patch)))
        entry.options.config = saved
        if (editor.replaceEntryOnEdit) {
          editor.replaceEntryOnEdit = false
          rows[0] = {
            options: { ...entry.options, config: JSON.parse(JSON.stringify(saved)) },
            fiber: { state: 2 },
          }
        }
        return undefined
      } finally {
        editor.active--
      }
    },
  }
  return { editor, rows }
}

function profileDeps(editor) {
  return { getConfigEditor: () => editor, getEntry: () => editor.entries()[0] }
}

test('config: defaults are fresh objects and coerceConfig tolerates partial/malformed rows', () => {
  const a = cloneDefaults()
  const b = cloneDefaults()
  a.windows.push({ pauseAt: '08:58', resumeAt: '12:02' })
  a.modelApply['other-flash'] = true
  a.activeDays.push(6)
  a.customHolidays.push('2026-01-01')
  assert.deepEqual(b.windows, [])
  assert.equal(b.modelApply['other-flash'], false)
  assert.deepEqual(b.activeDays, [1, 2, 3, 4, 5])
  assert.deepEqual(CONFIG_DEFAULTS.activeDays, [1, 2, 3, 4, 5])
  assert.deepEqual(b.customHolidays, [])
  assert.equal(CONFIG_DEFAULTS.holidayCalendar, 'CN')
  assert.deepEqual(CONFIG_DEFAULTS.customWorkdays, [])
  assert.equal(CONFIG_DEFAULTS.holidayAutoUpdate, true)
  assert.equal(CONFIG_DEFAULTS.holidayUpdateUrl, '')
  const c = coerceConfig({
    enabled: 'yes', // invalid -> ignored
    timezone: 'Not/AZone', // invalid -> default
    warnMinutes: -5,
    reconcileOnStart: false,
    lang: 'ko',
    showBalance: true,
    modelApply: { 'other-pro': true, 'opencode-flash': true, 'official-flash': 'nope' },
    activeDays: [0, 1, 8, 6],
    holidayCalendar: 'none',
    customHolidays: ['2026-01-01', 'bad', '2026-01-01', '2026-02-30'],
    customWorkdays: ['2026-01-04'],
    holidayAutoUpdate: false,
    holidayUpdateUrl: 'https://example.test/holidays/{year}.json',
    windows: [{ pauseAt: '08:58', resumeAt: '12:02', days: [1, 2] }],
  })
  assert.equal(c.enabled, false)
  assert.equal(c.timezone, 'Asia/Shanghai')
  assert.equal(c.warnMinutes, 5)
  assert.equal(c.reconcileOnStart, false)
  assert.equal(c.lang, 'ko')
  assert.equal(c.showBalance, true)
  assert.equal(c.modelApply['official-flash'], true)
  assert.equal(c.modelApply['other-pro'], true)
  assert.equal(c.modelApply['other-flash'], true, 'legacy opencode-flash migrates')
  assert.deepEqual(c.activeDays, [1, 6], 'invalid weekday entries dropped')
  assert.equal(c.holidayCalendar, 'none')
  assert.deepEqual(c.customHolidays, ['2026-01-01'], 'invalid/duplicate custom holidays dropped')
  assert.deepEqual(c.customWorkdays, ['2026-01-04'])
  assert.equal(c.holidayAutoUpdate, false)
  assert.equal(c.holidayUpdateUrl, 'https://example.test/holidays/{year}.json')
  assert.equal(c.windows.length, 1)
})

test('config: configEditor roundtrip persists and reload receives the same config', async () => {
  const { editor } = makeProfileEditor({ documentPath: 'C:/profiles/desktop/cordis.patch.yml' })
  const cfg = createConfig({}, profileDeps(editor))
  const out = await cfg.apply({
    enabled: true,
    timezone: 'Asia/Tokyo',
    warnMinutes: 10,
    windows: [{ pauseAt: '09:00', resumeAt: '12:00', timezone: 'Asia/Tokyo' }],
    reconcileOnStart: false,
    lang: 'ja',
    showBalance: true,
    modelApply: { 'other-pro': true },
    activeDays: [1, 3, 5],
  })
  assert.equal(out.ok, true)
  assert.equal(editor.editCalls.length, 1)
  assert.ok(editor.patch, 'profile patch row written')
  assert.equal(editor.patch.id, 'save-money')
  assert.deepEqual(editor.patch.config, out.config)
  assert.deepEqual(cfg.snapshot(), out.config)
  // A reloaded plugin instance receives the stored row config via apply(ctx, config).
  const reloaded = createConfig(editor.patch.config, profileDeps(editor))
  assert.deepEqual(reloaded.snapshot(), out.config)
  assert.equal(reloaded.configLoaded, true)
  assert.equal(reloaded.configPath, 'C:/profiles/desktop/cordis.patch.yml')
  assert.equal(reloaded.configDir, 'C:/profiles/desktop')
})

test('config: two profiles with different documentPath are fully isolated', async () => {
  const desktop = makeProfileEditor({
    documentPath: 'C:/Users/x/.dsh/profiles/desktop/cordis.patch.yml',
    initialConfig: {},
  })
  const web = makeProfileEditor({
    documentPath: 'C:/Users/x/.dsh/profiles/web/cordis.patch.yml',
    initialConfig: { timezone: 'UTC', activeDays: [6] },
  })
  const a = createConfig({}, profileDeps(desktop.editor))
  const b = createConfig({ timezone: 'UTC', activeDays: [6] }, profileDeps(web.editor))
  const ra = await a.apply({ enabled: true, lang: 'en' })
  const rb = await b.apply({ lang: 'zh', showBalance: true })
  assert.equal(ra.ok, true)
  assert.equal(rb.ok, true)
  assert.equal(desktop.editor.documentPath.endsWith('/desktop/cordis.patch.yml'), true)
  assert.equal(web.editor.documentPath.endsWith('/web/cordis.patch.yml'), true)
  assert.equal(a.configPath, desktop.editor.documentPath)
  assert.equal(b.configPath, web.editor.documentPath)
  // Profile A's enabled/lang never leaks into profile B.
  assert.equal(desktop.editor.patch.config.enabled, true)
  assert.equal(desktop.editor.patch.config.lang, 'en')
  assert.equal(web.editor.patch.config.lang, 'zh')
  assert.equal(web.editor.patch.config.enabled, false)
  assert.equal(web.editor.patch.config.timezone, 'UTC')
  assert.deepEqual(web.editor.patch.config.activeDays, [6])
  assert.equal(desktop.editor.editCalls.length, 1)
  assert.equal(web.editor.editCalls.length, 1)
})

test('config: row matching accepts bundle id, package name and plugin/index.js paths', () => {
  const bundleRow = { options: { id: 'save-money', name: '@scope/whatever' } }
  const linkRow = { options: { id: 'my-row', name: 'dsh-save-money' } }
  const pathRow = { options: { id: 'linked', name: 'D:\\repo\\dsh-save-money\\plugin\\index.js' } }
  const arbitraryPath = { options: { id: 'linked2', name: 'D:\\repo\\custom-dir\\plugin\\index.js' } }
  const otherRow = { options: { id: 'other', name: 'dsh-other-plugin' } }
  assert.equal(isSaveMoneyRow(bundleRow), true)
  assert.equal(isSaveMoneyRow(linkRow), true)
  assert.equal(isSaveMoneyRow(pathRow), true)
  assert.equal(isSaveMoneyRow(otherRow), false)
  assert.equal(isSaveMoneyRow(arbitraryPath), false)
  assert.equal(isSaveMoneyRow(arbitraryPath, arbitraryPath), true, 'ctx.fiber.entry hint accepts plugin/index.js')
  assert.deepEqual(findSaveMoneyEntry([otherRow, bundleRow]).entry, bundleRow)
  assert.equal(findSaveMoneyEntry([otherRow]).ok, false)
  assert.match(findSaveMoneyEntry([otherRow]).error, /not found/)
  assert.equal(findSaveMoneyEntry([bundleRow, linkRow]).ok, false, 'multiple matches are ambiguous')
  assert.match(findSaveMoneyEntry([bundleRow, linkRow]).error, /ambiguous/)
  assert.equal(dirOfPath('C:\\Users\\x\\.dsh\\profiles\\desktop\\cordis.patch.yml'), 'C:\\Users\\x\\.dsh\\profiles\\desktop')
  assert.equal(dirOfPath('/home/x/.dsh/cordis.patch.yml'), '/home/x/.dsh')
})

test('config: missing editor, missing row and ambiguous row fail safely without writing', async () => {
  const missingEditor = createConfig({}, { getConfigEditor: () => undefined })
  const r0 = await missingEditor.apply({ enabled: true })
  assert.equal(r0.ok, false)
  assert.match(r0.error, /configEditor/)
  assert.equal(missingEditor.configEditorAvailable, false)
  assert.equal(missingEditor.configPath, '')
  assert.equal(missingEditor.snapshot().enabled, false)

  const empty = makeProfileEditor({ documentPath: '/p/a/cordis.patch.yml' })
  const noRowEditor = { ...empty.editor, entries: () => [] }
  const noRow = createConfig({}, { getConfigEditor: () => noRowEditor })
  const r1 = await noRow.apply({ enabled: true })
  assert.equal(r1.ok, false)
  assert.match(r1.error, /not found/)
  assert.equal(empty.editor.editCalls.length, 0)

  const dup = makeProfileEditor({ documentPath: '/p/a/cordis.patch.yml' })
  dup.rows.push({ options: { id: 'save-money-2', name: 'dsh-save-money', config: {} }, fiber: { state: 2 } })
  const amb = createConfig({}, profileDeps(dup.editor))
  const r2 = await amb.apply({ enabled: true })
  assert.equal(r2.ok, false)
  assert.match(r2.error, /ambiguous/)
  assert.equal(dup.editor.editCalls.length, 0)
})

test('config: invalid patches are rejected before editor.edit; modelApply merges and windows/activeDays validate', async () => {
  const { editor } = makeProfileEditor({ documentPath: '/p/a/cordis.patch.yml' })
  const cfg = createConfig({}, profileDeps(editor))
  const callsStart = editor.editCalls.length
  for (const [patch, re] of [
    [{ enabled: 'yes' }, /enabled must be a boolean/],
    [{ reconcileOnStart: 'false' }, /reconcileOnStart must be a boolean/],
    [{ activeDays: [0, 8] }, /activeDays/],
    [{ activeDays: 'mon' }, /activeDays/],
    [{ holidayCalendar: 'US' }, /holidayCalendar/],
    [{ customHolidays: '2026-01-01' }, /customHolidays/],
    [{ customHolidays: ['2026-02-30'] }, /customHolidays/],
    [{ customWorkdays: ['not-a-date'] }, /customWorkdays/],
    [{ customHolidays: ['2026-01-01'], customWorkdays: ['2026-01-01'] }, /both customHolidays and customWorkdays/],
    [{ holidayAutoUpdate: 'true' }, /holidayAutoUpdate must be a boolean/],
    [{ holidayUpdateUrl: 'ftp://example.test/holidays.json' }, /holidayUpdateUrl/],
    [{ holidayUpdateUrl: 'https://example.test/has space.json' }, /holidayUpdateUrl/],
    [{ holidayUpdateUrl: 42 }, /holidayUpdateUrl/],
    [{ timezone: 'No/Such_Zone' }, /timezone/],
    [{ warnMinutes: -1 }, /warnMinutes/],
    [{ showBalance: 1 }, /showBalance must be a boolean/],
    [{ lang: 'xx' }, /lang must be/],
    [{ modelApply: 42 }, /modelApply must be an object/],
    [{ modelApply: { 'official-flash': 'yes' } }, /modelApply\.official-flash must be a boolean/],
    [{ windows: [{ pauseAt: '25:00', resumeAt: '12:00' }] }, /bad HH:mm/],
    [{ windows: [{ pauseAt: '08:00', resumeAt: '12:00' }, { pauseAt: '11:00', resumeAt: '13:00' }] }, /overlapping windows/],
    [{ windows: [{ pauseAt: '08:00', resumeAt: '08:00' }] }, /pauseAt == resumeAt/],
    [{ windows: 'nope' }, /windows must be an array/],
  ]) {
    const r = await cfg.apply(patch)
    assert.equal(r.ok, false, JSON.stringify(patch) + ' must be rejected')
    assert.match(r.error, re)
  }
  assert.equal(editor.editCalls.length, callsStart, 'invalid patches never reach configEditor.edit')
  assert.deepEqual(cfg.snapshot(), cloneDefaults())

  // valid empty activeDays (= never pause)
  const emptyDays = await cfg.apply({ activeDays: [] })
  assert.equal(emptyDays.ok, true)
  assert.deepEqual(emptyDays.config.activeDays, [])
  // modelApply per-tier merge keeps untouched tiers
  const merged = await cfg.apply({ modelApply: { 'other-pro': true } })
  assert.equal(merged.ok, true)
  assert.equal(merged.config.modelApply['other-pro'], true)
  assert.equal(merged.config.modelApply['official-flash'], true)
  assert.equal(merged.config.modelApply['other-flash'], false)
  // legacy opencode keys migrate; explicit new key wins over legacy in the same patch
  const legacy = await cfg.apply({ modelApply: { 'opencode-flash': true } })
  assert.equal(legacy.config.modelApply['other-flash'], true)
  assert.equal(legacy.config.modelApply['opencode-flash'], undefined)
  const both = await cfg.apply({ modelApply: { 'opencode-pro': false, 'other-pro': true } })
  assert.equal(both.config.modelApply['other-pro'], true)
  // unknown keys are dropped
  const unknown = await cfg.apply({ evil: 42, enabled: true })
  assert.equal(unknown.ok, true)
  assert.equal(unknown.config.evil, undefined)
  assert.equal(unknown.config.enabled, true)
})

test('config: editor validation error leaves the profile patch untouched', async () => {
  const beforeRow = { options: { id: 'save-money', name: 'dsh-save-money', config: { enabled: true, lang: 'en' } } }
  let wrote = false
  const badEditor = {
    documentPath: '/p/a/cordis.patch.yml',
    entries: () => [beforeRow],
    async edit(entry, change) {
      change({}, {}) // validation throws inside the editor; nothing is written
      wrote = true
    },
  }
  const badCfg = createConfig({ enabled: true, lang: 'en' }, { getConfigEditor: () => badEditor })
  const r = await badCfg.apply({ enabled: 'yes' })
  assert.equal(r.ok, false)
  assert.match(r.error, /enabled must be a boolean/)
  assert.equal(wrote, false, 'profile patch is not written when validation throws')
  assert.deepEqual(beforeRow.options.config, { enabled: true, lang: 'en' }, 'row config untouched')
  assert.equal(badCfg.snapshot().enabled, true, 'live config untouched')
})

test('config: saves are serialized and survive a Loader entry replacement race', async () => {
  const { editor } = makeProfileEditor({ documentPath: '/p/a/cordis.patch.yml' })
  const cfg = createConfig({}, profileDeps(editor))
  // Two concurrent saves: the queue must keep edit() calls from overlapping and
  // each change() sees the previous write's config.
  const [r1, r2] = await Promise.all([
    cfg.apply({ enabled: true }),
    cfg.apply({ lang: 'ja', modelApply: { 'other-flash': true } }),
  ])
  assert.equal(r1.ok, true)
  assert.equal(r2.ok, true)
  assert.equal(editor.maxActive, 1, 'edits never overlap')
  assert.equal(editor.editCalls.length, 2)
  assert.equal(editor.patch.config.enabled, true, 'first update preserved')
  assert.equal(editor.patch.config.lang, 'ja', 'second update applied on top')
  assert.equal(editor.patch.config.modelApply['other-flash'], true)

  // A Loader reconcile that replaces the entry object mid-save: the plugin
  // re-resolves editor.entries() on retry and still saves exactly once.
  const { editor: e2 } = makeProfileEditor({ documentPath: '/p/b/cordis.patch.yml' })
  const cfg2 = createConfig({}, profileDeps(e2))
  e2.staleOnce = true
  const r3 = await cfg2.apply({ enabled: true, lang: 'de' })
  assert.equal(r3.ok, true)
  assert.equal(r3.config.enabled, true)
  assert.equal(r3.config.lang, 'de')
  assert.equal(e2.history.length, 1, 'stale attempt did not write a config')
  assert.equal(e2.patch.config.lang, 'de')
  assert.equal(e2.rows[0].options.config.lang, 'de')

  // Another edit where the entry is replaced AFTER the write (normal reload):
  // the next save re-resolves the new entry object and keeps prior fields.
  const { editor: e3 } = makeProfileEditor({ documentPath: '/p/c/cordis.patch.yml' })
  const cfg3 = createConfig({}, profileDeps(e3))
  e3.replaceEntryOnEdit = true
  const s1 = await cfg3.apply({ enabled: true })
  assert.equal(s1.ok, true)
  const s2 = await cfg3.apply({ lang: 'fr' })
  assert.equal(s2.ok, true)
  assert.equal(s2.config.enabled, true, 'field from before reload kept')
  assert.equal(s2.config.lang, 'fr')
  assert.equal(e3.rows[0].options.config.lang, 'fr')
})

test('config: failed editor save returns ok:false and does not mutate live config', async () => {
  const { editor } = makeProfileEditor({ documentPath: '/p/a/cordis.patch.yml' })
  const cfg = createConfig({ enabled: false }, profileDeps(editor))
  editor.failNext = new Error('disk is read-only')
  const r = await cfg.apply({ enabled: true })
  assert.equal(r.ok, false)
  assert.match(r.error, /disk is read-only/)
  assert.equal(cfg.snapshot().enabled, false, 'live config unchanged after failed save')
  // The queue recovers for the next save.
  const r2 = await cfg.apply({ lang: 'es' })
  assert.equal(r2.ok, true)
  assert.equal(r2.config.lang, 'es')
})

test('fs writes: generated plugin passes FsWriteOptions as the 3rd writeText argument', () => {
  const src = readFileSync(join(root, 'src', 'balance-tracker.ts'), 'utf8')
  assert.match(src, /writeText\([^\n]*\{ createMode: 0o600 \}, undefined,/)
  const hostSrc = readFileSync(join(root, 'src', 'host.ts'), 'utf8')
  assert.match(hostSrc, /writeText\(target, serializeHolidayCache\(holidayCache\), \{ createMode: 0o600 \}, undefined,/)
  const built = readFileSync(join(root, 'plugin', 'index.js'), 'utf8')
  const writeCalls = built.match(/fs\.write(?:Text|Bytes)\(/g) || []
  assert.equal(writeCalls.length, 2, 'only ~/.dsh balance history and holiday cache are fs writes')
  assert.match(built, /fs\.writeText\(target, serializeBalanceHistory\(\{ keyId: kid, points \}\), \{ createMode: 0o600 \}, undefined,\s*\{ mode: 'workspace-write', workspaceRoot: dir \}\)/)
  assert.match(built, /fs\.writeText\(target, serializeHolidayCache\(holidayCache\), \{ createMode: 0o600 \}, undefined,\s*\{ mode: 'workspace-write', workspaceRoot: dir \}\)/)
  assert.equal(/fs\.write(?:Text|Bytes)\([^)]*undefined,\s*undefined/.test(built), false, 'no write passes undefined as the 3rd arg')
  // Old JSON/pointer config handling must be completely gone from the bundle.
  assert.equal(built.includes('save-money.config.json'), false)
  assert.equal(built.includes('save-money-config-path.json'), false)
  assert.equal(built.includes('resolveWorkspaceRoot'), false)
})

test('config: no-op patches bypass configEditor entirely', async () => {
  const { editor } = makeProfileEditor({
    documentPath: '/p/a/cordis.patch.yml',
    initialConfig: { enabled: true, showBalance: true },
  })
  const cfg = createConfig({ enabled: true, showBalance: true }, profileDeps(editor))
  const same = await cfg.apply({ enabled: true })
  assert.equal(same.ok, true)
  assert.equal(same.unchanged, true)
  assert.equal(editor.editCalls.length, 0, 'no reconcile/reload for an unchanged value')
  const switched = await cfg.apply({ showBalance: false })
  assert.equal(switched.ok, true)
  assert.equal(editor.editCalls.length, 1)
})

test('config: holiday calendar and custom dates persist, normalize and reload', async () => {
  const { editor } = makeProfileEditor({ documentPath: '/p/a/cordis.patch.yml' })
  const cfg = createConfig({}, profileDeps(editor))
  const out = await cfg.apply({
    holidayCalendar: 'none',
    customHolidays: ['2026-02-03', ' 2026-02-03 ', '2026-01-01'],
    customWorkdays: ['2026-02-08'],
    holidayAutoUpdate: false,
    holidayUpdateUrl: ' https://example.test/{year}.json ',
  })
  assert.equal(out.ok, true)
  assert.equal(out.config.holidayCalendar, 'none')
  assert.deepEqual(out.config.customHolidays, ['2026-01-01', '2026-02-03'])
  assert.deepEqual(out.config.customWorkdays, ['2026-02-08'])
  assert.equal(out.config.holidayAutoUpdate, false)
  assert.equal(out.config.holidayUpdateUrl, 'https://example.test/{year}.json')
  assert.deepEqual(editor.patch.config.customHolidays, ['2026-01-01', '2026-02-03'])
  const reloaded = createConfig(editor.patch.config, profileDeps(editor))
  assert.deepEqual(reloaded.snapshot(), out.config)
})

test('schema: every config field is volatile and defaults match CONFIG_DEFAULTS', () => {
  const keys = Object.keys(CONFIG_DEFAULTS).sort()
  assert.deepEqual(Object.keys(SaveMoneyConfigSchema.dict).sort(), keys)
  const parsed = SaveMoneyConfigSchema({})
  for (const key of keys) {
    assert.equal(SaveMoneyConfigSchema.dict[key].meta.volatile, true, key + ' must be volatile')
    assert.equal(typeof parsed[key].get, 'function', key + ' must be a volatile reference')
    assert.deepEqual(parsed[key].get(), CONFIG_DEFAULTS[key], key + ' default must match')
  }
  assert.throws(() => SaveMoneyConfigSchema({ enabled: 'yes' }), /expected boolean/)
  // Legacy keys are preserved by validation and migrated by coerceConfig later.
  const legacy = SaveMoneyConfigSchema({ modelApply: { 'opencode-flash': true } })
  assert.equal(legacy.modelApply.get()['opencode-flash'], true)
})

test('config: reads volatile refs and syncs in-place Loader updates without remount', () => {
  const live = SaveMoneyConfigSchema({ enabled: false, showBalance: false })
  assert.equal(hasVolatileConfig(live), true)
  assert.equal(hasVolatileConfig({ enabled: false }), false)
  const plain = readConfigInput(live)
  assert.equal(plain.enabled, false)
  assert.equal(typeof plain.enabled, 'boolean', 'refs must be unwrapped to plain values')
  const { editor } = makeProfileEditor({
    documentPath: '/p/a/cordis.patch.yml',
    initialConfig: { enabled: false, showBalance: false },
  })
  const cfg = createConfig(live, profileDeps(editor))
  assert.equal(cfg.hasLiveConfig, true)
  assert.equal(cfg.snapshot().enabled, false)
  const next = SaveMoneyConfigSchema({ enabled: true, showBalance: true })
  live.enabled = next.enabled
  live.showBalance = next.showBalance
  assert.equal(cfg.syncFromLive(), true)
  assert.equal(cfg.snapshot().enabled, true)
  assert.equal(cfg.snapshot().showBalance, true)
  assert.equal(cfg.syncFromLive(), false, 'unchanged refs do not notify again')
})

test('config: a volatile save reads back Loader-committed refs with the same controller', async () => {
  const live = SaveMoneyConfigSchema({ enabled: false, showBalance: false })
  const row = {
    options: { id: 'save-money', name: 'dsh-save-money', config: {} },
    fiber: { state: 2 },
  }
  const editor = {
    documentPath: '/p/a/cordis.patch.yml',
    rows: [row],
    entries() { return [row] },
    async edit(entry, change) {
      const current = JSON.parse(JSON.stringify(entry.options.config || {}))
      const next = change(current, {})
      // Simulate the Loader's _commitVolatile(): parse the new raw config and
      // commit new values into the running references before edit() resolves.
      const parsed = SaveMoneyConfigSchema(next)
      for (const key of Object.keys(SaveMoneyConfigSchema.dict)) live[key] = parsed[key]
      entry.options.config = JSON.parse(JSON.stringify(next))
    },
  }
  const cfg = createConfig(live, profileDeps(editor))
  const r = await cfg.apply({ enabled: true })
  assert.equal(r.ok, true)
  assert.equal(r.config.enabled, true)
  assert.equal(cfg.snapshot().enabled, true)
  assert.equal(cfg.snapshot().showBalance, false)
  assert.equal(cfg.syncFromLive(), false, 'the save already reflected the live refs')
})
