/**
 * dsh-save-money — Pure state machine (window scheduling decisions).
 *
 * computeRawState decides the plugin's state (NORMAL / WARN / PAUSED) from the
 * config + "end this save mode" in-memory state. Pure and side-effect free —
 * the caller (host.ts onTick) owns the mutable endWindow/lastState state and
 * performs the freeze/resume side effects. Extracted from src/host.ts so this
 * decision logic is independently testable.
 *
 * Inlined into the Host plugin body at build time (scripts/build.js), same as
 * src/core.ts / src/balance-host.ts / src/config.ts: the `import` below is
 * stripped by the inline pass (stripExports) and resolves to the same-scope
 * core helpers at runtime, while dist/state.js stays a runnable ESM module
 * (it imports core.js) for the unit tests.
 */

import { wallClock, wallToUTC, parseHHMM, windowMatchesAt, nextPause, dowNum } from './core.js'
import type { TimeWindow } from './core.js'
import { classifyDay, dateKey } from './holidays.js'
import type { WallClock } from './core.js'

export interface RawState {
  name: 'NORMAL' | 'WARN' | 'PAUSED'
  reason?: string
  window?: TimeWindow
  minutesToPause?: number
}

/** Immutable inputs the state machine reads (snapshot of the live config). */
export interface StateInput {
  enabled: boolean
  timezone: string
  warnMinutes: number
  windows: TimeWindow[]
  /** Global weekday switch (ISO 1-7): saving only applies on these days.
   * Empty = no ordinary active days; absent = every day. Composed with each
   * window's own `days` field (both must match for an ordinary day). */
  activeDays?: number[]
  /** Built-in holiday calendar: 'none' or 'CN' (China statutory holidays +
   * adjusted workdays, 2025-2027). Custom date lists override it. */
  holidayCalendar?: string
  /** Extra holiday dates (YYYY-MM-DD): no saving on these days. */
  customHolidays?: string[]
  /** Extra adjusted workdays (YYYY-MM-DD): treated as working days, ignoring
   * activeDays and per-window `days`. */
  customWorkdays?: string[]
  /** Dynamic official schedule maps (cached from holiday-cn) overriding the
   * built-in table; passed by the Host from its holiday cache. */
  dynamicHolidays?: Record<string, string>
  dynamicWorkdays?: Record<string, string>
  /** "End this save mode" — only affects the exact window whose key matches. */
  endWindowUntil: number
  endWindowKey: string | null
}

/** Window identity key (pauseAt|resumeAt|timezone) used by end-this-save-mode. */
export function windowKey(w: TimeWindow, tz: string): string {
  return w.pauseAt + '|' + w.resumeAt + '|' + (w.timezone || tz)
}

const CN_BILLING_TZ = 'Asia/Shanghai'

/** A single date gate for both active windows and upcoming window starts. */
function pauseDayPolicy(day: WallClock, billingDay: WallClock, input: StateInput): 'holiday-off' | 'weekday-off' | 'custom-workday' | 'ordinary' {
  const info = classifyDay(dateKey(day), input, dateKey(billingDay))
  if (info.kind === 'holiday') return 'holiday-off'
  if (info.kind === 'workday' && info.source === 'custom') return 'custom-workday'
  // DeepSeek charges off-peak all weekend, including government makeup days.
  if (input.holidayCalendar === 'CN' && (billingDay.weekday === 0 || billingDay.weekday === 6)) return 'weekday-off'
  if (input.activeDays && !input.activeDays.includes(dowNum(day.weekday))) return 'weekday-off'
  return 'ordinary'
}

/**
 * Decide the raw plugin state at `now`.
 *
 * Order: disabled or date excluded by the calendar/weekday policy → NORMAL;
 * inside a window → PAUSED (unless that
 * window is ended via end-this-save-mode → NORMAL); an upcoming window within
 * warnMinutes → WARN; otherwise NORMAL. Pure — reads only `input`.
 */
export function computeRawState(now: Date, input: StateInput): RawState {
  const { enabled, timezone, warnMinutes, windows, endWindowUntil, endWindowKey } = input
  if (!enabled) return { name: 'NORMAL', reason: 'disabled' }
  const todayClock = wallClock(timezone, now)
  const useCnBilling = input.holidayCalendar === 'CN'
  const billingTz = useCnBilling ? CN_BILLING_TZ : timezone
  const billingToday = billingTz === timezone ? todayClock : wallClock(billingTz, now)
  const todayPolicy = pauseDayPolicy(todayClock, billingToday, input)
  if (todayPolicy === 'holiday-off' || todayPolicy === 'weekday-off') return { name: 'NORMAL', reason: todayPolicy }
  for (const w of windows) {
    const tz = w.timezone || timezone
    if (windowMatchesAt(w, tz === timezone ? todayClock : wallClock(tz, now), todayPolicy === 'custom-workday')) {
      // "End this save mode" only affects the exact window it was applied to —
      // a stale endWindowUntil must not suppress later windows.
      if (endWindowUntil > now.getTime() && endWindowKey === windowKey(w, tz)) return { name: 'NORMAL', reason: 'ended', window: w }
      return { name: 'PAUSED', window: w }
    }
  }
  let nearest: { delta: number; window: TimeWindow } | null = null
  for (const w of windows) {
    const tz = w.timezone || timezone
    const wc = tz === timezone ? todayClock : wallClock(tz, now)
    const pauseMinute = parseHHMM(w.pauseAt)
    if (pauseMinute === null) continue
    const np = nextPause(w, tz, wc, (day: WallClock) => {
      let scheduleDay = day
      let billingDay = day
      // Keep window-local look-ahead when the official calendar is disabled.
      if (useCnBilling && (tz !== timezone || tz !== billingTz)) {
        // A start in a window's timezone can fall on the next Beijing date.
        const at = new Date(wallToUTC(tz, day.y, day.mo, day.d, pauseMinute))
        scheduleDay = tz === timezone ? day : wallClock(timezone, at)
        billingDay = tz === billingTz ? day : billingTz === timezone ? scheduleDay : wallClock(billingTz, at)
      }
      const policy = pauseDayPolicy(scheduleDay, billingDay, input)
      if (policy === 'custom-workday') return true
      return policy === 'ordinary' && (!w.days?.length || w.days.includes(dowNum(day.weekday)))
    }, warnMinutes)
    if (!np) continue
    const delta = np.dayOffset * 1440 + np.minutes - wc.minutes
    if (nearest === null || delta < nearest.delta) nearest = { delta, window: w }
  }
  if (nearest !== null && nearest.delta > 0 && nearest.delta <= warnMinutes) {
    // The upcoming window may already be ended via "end this save mode"
    // (clicked while WARN) — suppress the warning until the window's resumeAt.
    if (endWindowUntil > now.getTime() && endWindowKey === windowKey(nearest.window, nearest.window.timezone || timezone)) {
      return { name: 'NORMAL', reason: 'ended', window: nearest.window }
    }
    return { name: 'WARN', window: nearest.window, minutesToPause: nearest.delta }
  }
  return { name: 'NORMAL', reason: 'no-window' }
}
