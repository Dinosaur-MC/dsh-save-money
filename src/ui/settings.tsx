/**
 * dsh-save-money — Client UI: settings panel (src/ui/settings.tsx)
 *
 * The full settings view shared by the header popover and the system settings
 * page: enable switch, balance display switch, per-model-tier apply
 * checkboxes, timezone picker, language picker, pause-window editor, the
 * one-click DeepSeek preset and a single Save button at the bottom.
 *
 * Inlined into the client plugin body at build time (scripts/build.js): no
 * imports survive; cross-module references (core time helpers, badge) are
 * `declare`d for standalone type-checking and resolve at runtime.
 */

declare const React: any
declare function parseHHMM(s: string): number | null
declare function formatHHMM(m: number): string
declare function convertHHMM(tzFrom: string, tzTo: string, hhmm: number, ref?: Date): number
declare function utcOffsetMinutes(tz: string, date: Date): number
// Client-head bindings (inlined into the same body at build time): the
// reactive language + its resolver live in src/client.ts; PLUGIN_VERSION is
// substituted at build time (scripts/build.js).
declare let currentLang: any
declare function resolveLang(cfgLang: string | undefined | null): any
declare const PLUGIN_VERSION: string

// ---- 24 fixed whole-hour timezones (real timezone rules, DST-aware) ----
// One representative per integer UTC offset (UTC-11 … UTC+12), fixed order.
// The (UTC+X) label is computed live, so DST zones show their current offset
// (e.g. Europe/London (UTC+1) in summer) while the picker stays stable.
interface TzEntry { name: string; off: number }
const ALL_TIMEZONES: TzEntry[] = (() => {
  const ZONES = [
    'Pacific/Pago_Pago', 'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles',
    'America/Denver', 'America/Chicago', 'America/New_York', 'America/Halifax',
    'America/Sao_Paulo', 'Atlantic/South_Georgia', 'Atlantic/Azores', 'UTC',
    'Europe/London', 'Europe/Paris', 'Europe/Athens', 'Europe/Moscow',
    'Asia/Dubai', 'Asia/Karachi', 'Asia/Dhaka', 'Asia/Bangkok',
    'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Brisbane', 'Pacific/Auckland',
  ]
  const now = new Date()
  return ZONES.map((n) => {
    try { return { name: n, off: utcOffsetMinutes(n, now) * 60000 } }
    catch (e) { return { name: n, off: NaN } }
  })
})()
const TZ_OFF = new Map(ALL_TIMEZONES.map((x) => [x.name, x.off] as [string, number]))
const fmtOff = (ms: number): string => {
  const m = ms / 60000
  const sign = m >= 0 ? '+' : '-'
  const a = Math.abs(m)
  const h = Math.floor(a / 60)
  const mm = a % 60
  return 'UTC' + sign + h + (mm > 0 ? ':' + String(mm).padStart(2, '0') : '')
}

/** Factory: build the SettingsView component bound to client deps. */
export function createSettingsView(deps: any) {
  const t = deps.t
  const detectedTz = deps.detectedTz
  const DSHButton = deps.DSHButton
  const badgeInfo = deps.badgeInfo

  const SettingsView = (props: any) => {
    const st = props.st
    const doConfigure = props.doConfigure
    const doEndWindow = props.doEndWindow || (async () => {})
    const cfg = st.config || {}
    const [tz, setTz] = React.useState(cfg.timezone || detectedTz)
    // Default windows shown when none are configured (fresh install / all
    // windows deleted) — matches the one-click DeepSeek preset (2-minute
    // boundary margin): 08:58–12:02, 13:58–18:02.
    const DEFAULT_WINS = [
      { pauseAt: '08:58', resumeAt: '12:02' },
      { pauseAt: '13:58', resumeAt: '18:02' },
    ]
    const [wins, setWins] = React.useState(DEFAULT_WINS.map((w: any) => ({ ...w })))
    const [msg, setMsg] = React.useState('')
    const [langSel, setLangSel] = React.useState(cfg.lang || 'auto')
    // Global weekday switch (v1.4.4): which days saving applies to. Default
    // Mon–Fri — weekends are off-peak all day under the 2026-08-23 pricing.
    const [days, setDays] = React.useState((Array.isArray(cfg.activeDays) ? [...cfg.activeDays] : [1, 2, 3, 4, 5]) as number[])
    // Statutory holidays: built-in China calendar + custom date lists.
    const [holidayCal, setHolidayCal] = React.useState(cfg.holidayCalendar === 'none' ? 'none' : 'CN')
    const [customHolidaysText, setCustomHolidaysText] = React.useState(
      Array.isArray(cfg.customHolidays) ? cfg.customHolidays.join('\n') : '')
    const [customWorkdaysText, setCustomWorkdaysText] = React.useState(
      Array.isArray(cfg.customWorkdays) ? cfg.customWorkdays.join('\n') : '')
    const [autoUpdate, setAutoUpdate] = React.useState(cfg.holidayAutoUpdate !== false)
    const [holidayUrl, setHolidayUrl] = React.useState(
      typeof cfg.holidayUpdateUrl === 'string' ? cfg.holidayUpdateUrl : '')
    const prevWinKey = React.useRef('')
    const prevTz = React.useRef(null)
    const prevLang = React.useRef(null)
    const prevDays = React.useRef('')
    const prevHolidayCal = React.useRef(null)
    const prevCustomHolidays = React.useRef('')
    const prevCustomWorkdays = React.useRef('')
    const prevAutoUpdate = React.useRef(null)
    const prevHolidayUrl = React.useRef(null)
    React.useEffect(() => {
      // Sync only when the config actually changed (the 30s poll must not
      // interrupt in-progress edits)
      if (cfg.timezone && cfg.timezone !== prevTz.current) {
        prevTz.current = cfg.timezone
        setTz(cfg.timezone)
      }
      const cl = cfg.lang || 'auto'
      if (cl !== prevLang.current) {
        prevLang.current = cl
        setLangSel(cl)
        currentLang = resolveLang(cl)
      }
      const daysKey = JSON.stringify(cfg.activeDays)
      if (daysKey !== prevDays.current) {
        prevDays.current = daysKey
        if (Array.isArray(cfg.activeDays)) setDays([...cfg.activeDays])
      }
      const cal = cfg.holidayCalendar === 'none' ? 'none' : 'CN'
      if (cal !== prevHolidayCal.current) {
        prevHolidayCal.current = cal
        setHolidayCal(cal)
      }
      const chKey = JSON.stringify(cfg.customHolidays || [])
      if (chKey !== prevCustomHolidays.current) {
        prevCustomHolidays.current = chKey
        if (Array.isArray(cfg.customHolidays)) setCustomHolidaysText(cfg.customHolidays.join('\n'))
      }
      const cwKey = JSON.stringify(cfg.customWorkdays || [])
      if (cwKey !== prevCustomWorkdays.current) {
        prevCustomWorkdays.current = cwKey
        if (Array.isArray(cfg.customWorkdays)) setCustomWorkdaysText(cfg.customWorkdays.join('\n'))
      }
      const au = cfg.holidayAutoUpdate !== false
      if (au !== prevAutoUpdate.current) {
        prevAutoUpdate.current = au
        setAutoUpdate(au)
      }
      const hu = typeof cfg.holidayUpdateUrl === 'string' ? cfg.holidayUpdateUrl : ''
      if (hu !== prevHolidayUrl.current) {
        prevHolidayUrl.current = hu
        setHolidayUrl(hu)
      }
      const ws = cfg.windows || []
      const key = JSON.stringify(ws)
      if (key !== prevWinKey.current) {
        prevWinKey.current = key
        setWins(ws.length > 0
          // Carry days / per-window timezone through the row state: the UI
          // only edits pauseAt/resumeAt, but Save must not strip the other
          // fields the user configured.
          ? ws.map((w: any) => ({ pauseAt: w.pauseAt, resumeAt: w.resumeAt, ...(w.days !== undefined ? { days: w.days } : {}), ...(w.timezone !== undefined ? { timezone: w.timezone } : {}) }))
          : DEFAULT_WINS.map((w: any) => ({ ...w })))
      }
    }, [st])
    // ---- shared styles / layout helpers ----
    const cardStyle = {
      margin: '0 0 10px', padding: '12px',
      border: '0.5px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))',
      borderRadius: 'var(--dsw-radius-lg, 10px)',
      background: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-layer-2))',
      color: 'var(--dsw-alias-label-primary)',
    }
    const controlStyle = (width?: string) => ({
      width: width || '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: '12px',
      lineHeight: '16px', fontFamily: 'inherit',
      background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)',
      border: '1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))',
      borderRadius: '6px', outline: 'none',
    })
    const focusRing = {
      onFocus: (e: any) => { e.currentTarget.style.borderColor = 'var(--dsw-alias-brand-primary)' },
      onBlur: (e: any) => { e.currentTarget.style.borderColor = 'var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))' },
    }
    const section = (title: string, ...children: any[]) => React.createElement('section', { style: cardStyle },
      title
        ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' } },
            React.createElement('span', { style: { fontSize: '12.5px', fontWeight: 650, lineHeight: '18px', letterSpacing: '0.01em' } }, title))
        : null,
      ...children)
    const hint = (text: string, margin?: string) => React.createElement('div', {
      style: { margin: margin || '2px 0 6px', fontSize: '11.5px', lineHeight: '1.55', color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-word' },
    }, text)
    const field = (label: string, children: any) => React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', margin: '8px 0' } },
      React.createElement('span', { style: { fontSize: '12px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)', lineHeight: '16px' } }, label),
      children)
    const input = (value: string, setter: any, width?: string, placeholder?: string) => React.createElement('input', {
      value, ...(placeholder ? { placeholder } : {}), spellCheck: false,
      onChange: (e: any) => setter(e.target.value),
      ...focusRing,
      style: controlStyle(width),
    })
    const btn = (text: string, fn: any, primary: boolean) => DSHButton
      ? React.createElement(DSHButton, {
          variant: primary ? 'primary' : 'outline',
          size: 'sm',
          onClick: fn,
        }, text)
      : React.createElement('button', {
          onClick: fn,
          style: {
            padding: '6px 12px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 500,
            background: primary ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-bg-layer-2)',
            color: primary ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-primary)',
            border: primary ? 'none' : '1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))',
            borderRadius: '8px',
          },
        }, text)
    // Official-style capsule switch: aria-checked drives the visuals.
    const toggle = (checked: boolean, onChange: (v: boolean) => void, label: string) => React.createElement('button', {
      type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label,
      onClick: () => onChange(!checked),
      style: {
        boxSizing: 'border-box', position: 'relative', flex: '0 0 auto',
        width: '36px', height: '20px', padding: '2px', border: '0', borderRadius: '999px',
        background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l3, var(--dsw-alias-border-l1))',
        cursor: 'pointer', transition: 'background 120ms ease',
      },
    }, React.createElement('span', {
      style: {
        display: 'block', width: '16px', height: '16px', borderRadius: '50%',
        background: checked ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-switch-thumb, #fff)',
        transform: checked ? 'translateX(16px)' : 'translateX(0)', transition: 'transform 120ms ease',
      },
    }))
    const toggleRow = (label: string, checked: boolean, onChange: (v: boolean) => void) => React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '5px 0' },
    },
      React.createElement('span', { style: { fontSize: '13px', lineHeight: '18px' } }, label),
      toggle(checked, onChange, label))
    // One model-tier group row: group label + one checkbox per tier
    // (flash / pro / vision) side by side, rendered as selectable chips.
    const tierRow = (label: string, prefix: string) => React.createElement('div', { style: { margin: '5px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
      React.createElement('span', { style: { fontSize: '12.5px', lineHeight: '18px' } }, label),
      React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
        tierCheck(prefix + '-flash', 'flash'),
        tierCheck(prefix + '-pro', 'pro'),
        tierCheck(prefix + '-vision', 'vision'),
      ),
    )
    const tierCheck = (key: string, label: string) => {
      const checked = !!(cfg.modelApply && cfg.modelApply[key] === true)
      return React.createElement('button', {
        type: 'button', role: 'checkbox', 'aria-checked': checked,
        onClick: () => void doConfigure({ modelApply: { ...cfg.modelApply, [key]: !checked } }),
        style: {
          display: 'inline-flex', alignItems: 'center', padding: '3px 10px',
          borderRadius: '999px', cursor: 'pointer', fontSize: '12px', lineHeight: '16px',
          border: '1px solid ' + (checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))'),
          background: checked ? 'var(--dsw-alias-brand-primary)' : 'transparent',
          color: checked ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-secondary)',
          transition: 'background 120ms ease, border-color 120ms ease',
        },
      }, label)
    }
    // One weekday toggle (ISO 1-7) rendered as a pill button.
    const weekdayCheck = (d: number) => {
      const label = d === 1 ? t('weekdayMon') : d === 2 ? t('weekdayTue') : d === 3 ? t('weekdayWed')
        : d === 4 ? t('weekdayThu') : d === 5 ? t('weekdayFri') : d === 6 ? t('weekdaySat') : t('weekdaySun')
      const active = days.includes(d)
      return React.createElement('button', {
        key: d, type: 'button', 'aria-pressed': active,
        onClick: () => setDays(active ? days.filter((x: any) => x !== d) : [...days, d]),
        style: {
          minWidth: 0, padding: '5px 0', cursor: 'pointer', fontSize: '12px', fontWeight: 500,
          borderRadius: '8px',
          border: '1px solid ' + (active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))'),
          background: active ? 'var(--dsw-alias-brand-primary)' : 'transparent',
          color: active ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-secondary)',
          transition: 'background 120ms ease, border-color 120ms ease',
        },
      }, label)
    }
    // Window add/remove/edit
    const setWin = (i: number, key: string, val: string) => setWins(wins.map((w: any, j: number) => (j === i ? { ...w, [key]: val } : w)))
    const addWin = () => setWins([...wins, { pauseAt: '08:58', resumeAt: '12:02' }])
    const delWin = (i: number) => setWins(wins.filter((_: any, j: number) => j !== i))
    const splitDates = (text: string) => String(text || '')
      .split(/[\s,，、;；]+/).map((s) => s.trim()).filter((s) => s !== '')
    const dateArea = (value: string, setter: any) => React.createElement('textarea', {
      value,
      rows: 2,
      placeholder: t('holidayDatesPlaceholder'),
      spellCheck: false,
      onChange: (e: any) => setter(e.target.value),
      ...focusRing,
      style: {
        ...controlStyle('100%'),
        minHeight: '52px', resize: 'vertical', lineHeight: '1.5',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
    })
    // One-click apply = dedupe-append (does NOT auto-enable; the user checks
    // the Enable box themselves). The DeepSeek preset windows carry a 2-minute
    // boundary margin — pause 2 min early, resume 2 min late
    // (08:58–12:02, 13:58–18:02, avoiding clock-skew requests slipping
    // through or releasing early at peak boundaries).
    const DEEPSEEK_PRESET = [
      { pauseAt: '08:58', resumeAt: '12:02', timezone: 'Asia/Shanghai' },
      { pauseAt: '13:58', resumeAt: '18:02', timezone: 'Asia/Shanghai' },
    ]
    // Legacy DeepSeek windows (no margin) — removed first on one-click so the
    // overlap validation does not reject the new ones.
    const DEEPSEEK_LEGACY = [
      { pauseAt: '09:00', resumeAt: '12:00', timezone: 'Asia/Shanghai' },
      { pauseAt: '14:00', resumeAt: '18:00', timezone: 'Asia/Shanghai' },
    ]
    const applyDeepSeekPreset = async () => {
      try {
        // WYSIWYG: work from the window list the user currently SEES in the
        // UI (wins), not from whatever was last persisted on the host — so
        // edits made but not yet saved are respected.
        const curTz = (st.config && st.config.timezone) || 'Asia/Shanghai'
        const key = (w: any) => String(w.pauseAt) + '|' + String(w.resumeAt) + '|' + (w.timezone || curTz)
        const legacyKeys = new Set(DEEPSEEK_LEGACY.map(key))
        const cleaned = wins.filter((w: any) => !legacyKeys.has(key(w))) // upgrade legacy windows
        const existing = new Set(cleaned.map(key))
        const add = DEEPSEEK_PRESET.filter((p: any) => !existing.has(key(p)))
        if (add.length === 0) {
          setMsg(t('presetExists'))
          return
        }
        const merged = cleaned.concat(add)
        setWins(merged) // reflect the result in the UI immediately
        await doConfigure({ windows: merged }) // windows only, enabled untouched
        const upgraded = wins.length - cleaned.length
        setMsg((upgraded > 0 ? t('presetUpgraded', { n: upgraded }) : '') + t('presetAdded', { n: add.length }))
      } catch (e: any) {
        setMsg(t('applyFailed') + String((e && e.message) || e))
      }
    }
    // Unified Save at the bottom (replaces the old "apply windows" button).
    // Carries days / per-window timezone through; the dropdown timezone only
    // applies to windows without an explicit one. Also persists the global
    // weekday switch.
    const saveAll = () => {
      const clean = wins
        .map((w: any) => ({
          pauseAt: String(w.pauseAt || '').trim(),
          resumeAt: String(w.resumeAt || '').trim(),
          ...(w.days !== undefined ? { days: w.days } : {}),
          ...(w.timezone !== undefined ? { timezone: w.timezone } : { timezone: tz }),
        }))
        .filter((w: any) => w.pauseAt !== '' && w.resumeAt !== '')
      void doConfigure({
        windows: clean,
        activeDays: [...days],
        holidayCalendar: holidayCal,
        customHolidays: splitDates(customHolidaysText),
        customWorkdays: splitDates(customWorkdaysText),
        holidayAutoUpdate: autoUpdate,
        holidayUpdateUrl: holidayUrl.trim(),
      })
      setMsg(t('savedMsg', { n: clean.length }))
    }
    const b = badgeInfo(st)
    const hs = st.holidaySync || {}
    const holidaySyncText = hs.status === 'off'
      ? t('holidaySyncOff')
      : hs.status === 'loading'
        ? t('holidaySyncLoading')
        : hs.status === 'error'
          ? t('holidaySyncError', { error: String(hs.error || '') })
          : Array.isArray(hs.years) && hs.years.length > 0
            ? t('holidaySyncOk', { years: hs.years.join(', '), at: hs.updatedAt ? String(hs.updatedAt).slice(0, 10) : '?' })
            : t('holidaySyncNone')
    const syncColor = hs.status === 'error'
      ? 'var(--dsw-alias-state-error-primary)'
      : hs.status === 'ok'
        ? 'var(--dsw-alias-state-success-primary)'
        : 'var(--dsw-alias-label-secondary)'
    return React.createElement('div', { style: { padding: '12px 14px 14px', display: 'flex', flexDirection: 'column' } },
      // Top status summary card
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', margin: '0 0 10px', padding: '10px 12px', borderRadius: '10px', border: '0.5px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))', background: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-layer-2))' } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' } },
          React.createElement('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: b.color, flexShrink: 0 } }),
          React.createElement('span', { style: { fontSize: '13px', fontWeight: 650, lineHeight: '18px', color: b.color } },
            t('statusPrefix') + b.text + (st.state === 'PAUSED' && st.window ? t('windowSuffix', { a: st.window.pauseAt, b: st.window.resumeAt }) : '')),
        ),
        (st.state === 'WARN' || st.state === 'PAUSED')
          ? btn(t('endThisWindow'), () => void doEndWindow(), st.state === 'PAUSED')
          : null,
      ),
      st.state === 'PAUSED' ? React.createElement('div', { style: { margin: '-4px 0 10px', fontSize: '12px', lineHeight: '1.5', color: 'var(--dsw-alias-state-error-primary)' } }, t('pausedNote')) : null,
      st.endWindowUntil ? React.createElement('div', { style: { margin: '0 0 10px', fontSize: '12px', lineHeight: '1.5', color: 'var(--dsw-alias-state-success-primary)', fontWeight: 600 } },
        t('endWindowActive', { a: st.window ? st.window.pauseAt : '', b: st.window ? st.window.resumeAt : '', c: st.window ? st.window.resumeAt : '' })) : null,
      msg ? React.createElement('div', { style: { margin: '0 0 8px', fontSize: '12px', lineHeight: '1.5', color: 'var(--dsw-alias-label-secondary)' } }, msg) : null,
      st.saveError ? React.createElement('div', { role: 'alert', style: { margin: '0 0 10px', padding: '8px 10px', fontSize: '12px', lineHeight: '1.5', borderRadius: '8px', border: '1px solid var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
        t('saveFailed') + String(st.saveError)) : null,
      // General: enable / balance switches + timezone + language
      section(t('generalTitle'),
        toggleRow(t('enable'), !!st.enabled, (v: boolean) => void doConfigure({ enabled: v })),
        toggleRow(t('showBalance'), !!cfg.showBalance, (v: boolean) => void doConfigure({ showBalance: v })),
        field(t('timezone'), React.createElement('select', {
          value: tz,
          ...focusRing,
          onChange: (e: any) => {
            const v = e.target.value
            if (!v || v === tz) return
            const oldTz = tz
            setTz(v)
            // WYSIWYG: convert every window from the old timezone to the new
            // one (real timezone rules, DST-aware; e.g. Beijing 08:58 ->
            // London 01:58 in summer, 00:58 in winter). NOT saved yet — the
            // bottom Save button persists timezone + converted times together.
            setWins(wins.map((w: any) => {
              const p = parseHHMM(String(w.pauseAt))
              const r = parseHHMM(String(w.resumeAt))
              return {
                pauseAt: p === null ? String(w.pauseAt || '') : formatHHMM(convertHHMM(oldTz, v, p)),
                resumeAt: r === null ? String(w.resumeAt || '') : formatHHMM(convertHHMM(oldTz, v, r)),
              }
            }))
          },
          style: controlStyle('100%'),
        },
          [tz].concat(ALL_TIMEZONES.filter((x: TzEntry) => x.name !== tz).map((x: TzEntry) => x.name))
            .map((n: string) => {
              const off = TZ_OFF.get(n)
              return React.createElement('option', { key: n, value: n },
                n + (off !== undefined && !Number.isNaN(off) ? ' (' + fmtOff(off) + ')' : ''))
            }),
        )),
        field(t('language'), React.createElement('select', {
          value: langSel,
          ...focusRing,
          onChange: (e: any) => {
            const v = e.target.value
            setLangSel(v)
            currentLang = resolveLang(v)
            void doConfigure({ lang: v })
          },
          style: controlStyle('100%'),
        },
          React.createElement('option', { value: 'auto' }, t('langAuto')),
          React.createElement('option', { value: 'zh' }, t('langZh')),
          React.createElement('option', { value: 'zh-TW' }, t('langZhTw')),
          React.createElement('option', { value: 'en' }, t('langEn')),
          React.createElement('option', { value: 'de' }, t('langDe')),
          React.createElement('option', { value: 'fr' }, t('langFr')),
          React.createElement('option', { value: 'es' }, t('langEs')),
          React.createElement('option', { value: 'it' }, t('langIt')),
          React.createElement('option', { value: 'pt' }, t('langPt')),
          React.createElement('option', { value: 'ja' }, t('langJa')),
          React.createElement('option', { value: 'ko' }, t('langKo')),
        )),
      ),
      // Model tiers: checked = this tier pauses inside windows; unchecked =
      // exempt. Official / other rows with flash + pro + vision chips.
      section(t('modelApplyTitle'),
        tierRow(t('applyOfficial'), 'official'),
        tierRow(t('applyOther'), 'other'),
        hint(t('modelApplyHint'), '4px 0 0'),
      ),
      // Global weekday switch (v1.4.4): which days saving applies to.
      section(t('weekdayTitle'),
        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '5px', margin: '2px 0 2px' } },
          [1, 2, 3, 4, 5, 6, 7].map((d) => weekdayCheck(d)),
        ),
      ),
      // Statutory holidays: computed dates + dynamically fetched official
      // schedule, cached and trimmed to the latest two years.
      section(t('holidayTitle'),
        toggleRow(t('holidayCnToggle'), holidayCal === 'CN', (v: boolean) => setHolidayCal(v ? 'CN' : 'none')),
        hint(t('holidayHint'), '0 0 4px'),
        toggleRow(t('holidayAutoUpdate'), autoUpdate, (v: boolean) => setAutoUpdate(v)),
        React.createElement('div', { style: { display: 'flex', alignItems: 'flex-start', gap: '6px', margin: '0 0 4px', fontSize: '11.5px', lineHeight: '1.55', color: syncColor } },
          React.createElement('span', { style: { width: '6px', height: '6px', marginTop: '5px', borderRadius: '50%', background: syncColor, flexShrink: 0 } }),
          React.createElement('span', { style: { flex: 1, minWidth: 0, wordBreak: 'break-word' } }, holidaySyncText),
        ),
        field(t('holidayUpdateUrl'), input(holidayUrl, setHolidayUrl, '100%', t('holidayUpdateUrlPlaceholder'))),
        field(t('holidayCustom'), dateArea(customHolidaysText, setCustomHolidaysText)),
        field(t('holidayWorkday'), dateArea(customWorkdaysText, setCustomWorkdaysText)),
      ),
      // Pause windows: preset + add buttons above the list.
      section(t('windowsTitle', { tz, n: wins.length }),
        React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', margin: '2px 0 10px' } },
          btn(t('deepseekPreset'), () => void applyDeepSeekPreset(), true),
          btn(t('addWindow'), () => addWin(), false),
        ),
        wins.map((w: any, i: number) => React.createElement('div', { key: i, style: { margin: '6px 0', padding: '7px 8px', display: 'flex', alignItems: 'center', gap: '8px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))', background: 'var(--dsw-alias-bg-layer-2)' } },
          React.createElement('span', { style: { width: '20px', height: '20px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-layer-2))' } }, String(i + 1)),
          React.createElement('div', { style: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
            React.createElement('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('pause')),
            input(w.pauseAt, (v: string) => setWin(i, 'pauseAt', v), '72px'),
            React.createElement('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('resume')),
            input(w.resumeAt, (v: string) => setWin(i, 'resumeAt', v), '72px'),
          ),
          React.createElement('button', {
            onClick: () => delWin(i),
            style: { width: '24px', height: '24px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '13px', color: 'var(--dsw-alias-state-error-primary)', padding: 0, borderRadius: '6px' },
            title: t('removeTitle'),
            'aria-label': t('removeTitle'),
          }, '✕'),
        )),
      ),
      // Bottom: plugin name + version on the left, unified Save button
      React.createElement('div', { style: { margin: '2px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' } },
        React.createElement('span', {
          style: {
            fontSize: '11px', color: 'var(--dsw-alias-label-secondary)',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          },
        }, 'save-money v' + PLUGIN_VERSION),
        btn(t('save'), () => saveAll(), true),
      ),
    )
  }
  return SettingsView
}
