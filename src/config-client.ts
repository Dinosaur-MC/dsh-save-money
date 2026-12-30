/**
 * dsh-save-money — Client config helpers (optimistic UI + coalesced saves).
 *
 * The profile patch save through DSH configEditor is authoritative but slow:
 * configEditor.edit reconciles the whole profile twice and remounts the
 * save-money row. The browser therefore applies each setting immediately to
 * its local snapshot, coalesces rapid edits into one configure request, and
 * only reconciles with the Host status once the batch has settled. A rejected
 * save is surfaced to the UI and the Host snapshot is re-read to roll back.
 *
 * Pure data/queue helpers live here so they can be unit-tested without React.
 * Inlined into the Client plugin body at build time (scripts/build.js).
 */

/** Config keys accepted by the Host configure endpoint. */
export const CONFIG_PATCH_KEYS = [
  'enabled', 'timezone', 'warnMinutes', 'windows', 'reconcileOnStart',
  'lang', 'showBalance', 'modelApply', 'activeDays',
  'holidayCalendar', 'customHolidays', 'customWorkdays',
  'holidayAutoUpdate', 'holidayUpdateUrl',
] as const

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cloneValue(value: any): any {
  if (Array.isArray(value)) return value.map(cloneValue)
  if (isRecord(value)) {
    const out: Record<string, any> = {}
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key])
    return out
  }
  return value
}

/**
 * Merge a partial config patch into an existing partial patch. Only known
 * config keys are kept; modelApply is merged per tier, every other field is
 * replaced by the newer value.
 */
export function mergeConfigPatches(base: any, patch: any): any {
  const out: Record<string, any> = isRecord(base) ? cloneValue(base) : {}
  if (!isRecord(patch)) return out
  for (const key of CONFIG_PATCH_KEYS) {
    const value = patch[key]
    if (value === undefined) continue
    if (key === 'modelApply' && isRecord(value)) {
      out.modelApply = { ...(isRecord(out.modelApply) ? cloneValue(out.modelApply) : {}), ...cloneValue(value) }
    } else {
      out[key] = cloneValue(value)
    }
  }
  return out
}

/** Apply a partial patch optimistically to a Host status snapshot. */
export function applyOptimisticPatch(status: any, patch: any): any {
  const base = isRecord(status) ? status : {}
  const next: any = { ...base }
  next.config = mergeConfigPatches(base.config, patch)
  if (isRecord(patch) && typeof patch.enabled === 'boolean') next.enabled = patch.enabled
  return next
}

/**
 * Retry only failures that can come from the short route-less window while
 * the Host plugin reloads after a profile-patch save. Application-level
 * rejections (validation errors, 500s) are not retried.
 */
export function isRetryableRequestError(error: any): boolean {
  const status = error && typeof error.status === 'number' ? error.status : NaN
  if ([404, 405, 408, 425, 502, 503, 504].includes(status)) return true
  const name = String((error && error.name) || '')
  const message = String((error && (error.message || error.error)) || error || '')
  if (name === 'SyntaxError' || /Unexpected token|not valid JSON|JSON at position/i.test(message)) return true
  if (/no longer available|changed during reload|changed during the edit/i.test(message)) return true
  return /Failed to fetch|fetch failed|NetworkError|ECONNRESET|ECONNREFUSED|socket hang up|network/i.test(message)
}

/** Run send(), retrying only transient reload-window errors with the given delays. */
export async function withRequestRetry(send: () => Promise<any>, delays: number[], wait: (ms: number) => any): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send()
    } catch (e: any) {
      if (attempt >= delays.length || !isRetryableRequestError(e)) throw e
      await wait(delays[attempt])
    }
  }
}

export interface ConfigureQueueOptions {
  /** Send one coalesced configure patch to the Host. */
  send(patch: any): Promise<any>
  /** Schedule fn after ms (normally the Cordis timer service). */
  schedule(fn: () => void, ms: number): any
  /** Coalescing window for edits arriving close together. */
  debounceMs?: number
}

export interface ConfigureQueue {
  /** Queue a partial patch; resolves with the Host result for its batch. */
  push(patch: any): Promise<any>
  /** Cancel the queue; resolves pending waiters with ok:false. */
  dispose(): void
  /** True while a debounce timer, an in-flight save, or a pending batch exists. */
  isPending(): boolean
}

interface Waiter { resolve(result: any): void }

/**
 * Serialize configure requests and coalesce rapid edits. While one request is
 * in flight, newer patches merge into the next batch. A failed save drops the
 * queued batch and resolves every waiter with the same error result so the UI
 * can roll back and show one consistent failure.
 */
export function createConfigureQueue(options: ConfigureQueueOptions): ConfigureQueue {
  const send = options.send
  const schedule = options.schedule
  const delay = Number.isFinite(options.debounceMs) ? Number(options.debounceMs) : 120
  let pending: any = null
  let waiters: Waiter[] = []
  let scheduled = false
  let saving = false
  let disposed = false

  const settle = (list: Waiter[], result: any) => {
    for (const waiter of list) waiter.resolve(result)
  }
  const soon = (ms: number) => {
    schedule(() => { if (!disposed) void drain() }, ms)
  }
  async function drain(): Promise<void> {
    if (saving || disposed || pending === null) return
    saving = true
    const patch = pending
    const batch = waiters
    pending = null
    waiters = []
    let result: any
    try {
      const response = await send(patch)
      result = isRecord(response) ? response : { ok: true, ...(response === undefined ? {} : { value: response }) }
    } catch (e: any) {
      result = { ok: false, error: String((e && e.message) || e) }
    }
    if (result && result.ok === false && pending !== null) {
      const dropped = waiters
      pending = null
      waiters = []
      settle(dropped, result)
    }
    settle(batch, result)
    saving = false
    if (pending !== null && !disposed) soon(0)
  }

  return {
    push(patchValue: any): Promise<any> {
      if (disposed) return Promise.resolve({ ok: false, error: 'configure queue disposed' })
      pending = mergeConfigPatches(pending, patchValue)
      const promise = new Promise<any>((resolve) => { waiters.push({ resolve }) })
      if (!scheduled && !saving) {
        scheduled = true
        schedule(() => {
          scheduled = false
          if (!disposed) void drain()
        }, delay)
      }
      return promise
    },
    dispose(): void {
      disposed = true
      if (pending !== null || waiters.length > 0) {
        const dropped = waiters
        pending = null
        waiters = []
        settle(dropped, { ok: false, error: 'configure queue disposed' })
      }
    },
    isPending(): boolean {
      return scheduled || saving || pending !== null
    },
  }
}
