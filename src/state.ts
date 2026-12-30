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

import { wallClock, windowMatchesAt, nextPause, dowNum } from './core.js'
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
   * Empty/absent = every day. Composed with each window's own `days` field
   * (both must match for a window to apply). */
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

/**
 * Decide the raw plugin state at `now`.
 *
 * Order: disabled → NORMAL; today (in the configured timezone) not in the
 * global weekday switch → NORMAL; inside a window → PAUSED (unless that
 * window is ended via end-this-save-mode → NORMAL); an upcoming window within
 * warnMinutes → WARN; otherwise NORMAL. Pure — reads only `input`.
 */
export function computeRawState(now: Date, input: StateInput): RawState {
  const { enabled, timezone, warnMinutes, windows, activeDays, endWindowUntil, endWindowKey } = input
  if (!enabled) return { name: 'NORMAL', reason: 'disabled' }
  const todayClock = wallClock(timezone, now)
  const todayKind = classifyDay(dateKey(todayClock), input).kind
  // Statutory holiday (built-in CN calendar or a custom date): no saving all
  // day, regardless of the weekday switch / window days.
  if (todayKind === 'holiday') {
    return { name: 'NORMAL', reason: 'holiday-off' }
  }
  // Global weekday switch (v1.4.4): weekends off-peak all day → no saving
  // unless the day is checked. Empty array = no active day = never pause;
  // absent/undefined = every day applies. Uses the CONFIG timezone's today.
  // An adjusted workday (调休上班日) overrides the weekday switch.
  const workdayOverride = todayKind === 'workday'
  if (!workdayOverride && activeDays && !activeDays.includes(dowNum(todayClock.weekday))) {
    return { name: 'NORMAL', reason: 'weekday-off' }
  }
  for (const w of windows) {
    const tz = w.timezone || timezone
    if (windowMatchesAt(w, wallClock(tz, now), workdayOverride)) {
      // "End this save mode" only affects the exact window it was applied to —
      // a stale endWindowUntil must not suppress later windows.
      if (endWindowUntil > now.getTime() && endWindowKey === windowKey(w, tz)) return { name: 'NORMAL', reason: 'ended', window: w }
      return { name: 'PAUSED', window: w }
    }
  }
  let nearest: { delta: number; window: TimeWindow } | null = null
  for (const w of windows) {
    const tz = w.timezone || timezone
    const wc = wallClock(tz, now)
    const np = nextPause(w, tz, wc, (day: WallClock) => {
      const kind = classifyDay(dateKey(day), input).kind
      if (kind === 'holiday') return false
      // Adjusted workdays ignore both the global weekday switch and the
      // window's own 'days' filter.
      if (kind === 'workday') return true
      if (activeDays && !activeDays.includes(dowNum(day.weekday))) return false
      if (w.days && w.days.length && !w.days.includes(dowNum(day.weekday))) return false
      return true
    })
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
