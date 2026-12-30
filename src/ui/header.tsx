/**
 * dsh-save-money — Client UI: session-header entry (src/ui/header.tsx)
 *
 * The single persistent header entry (next to the Session log): the status
 * text, the account balance with its hover detail card, the settings popover,
 * the spend bar-chart popover and the floating pause banner. Registered in the
 * conversation.session.header.utilities slot by the client body; this file
 * only renders — data and actions flow in through props.
 *
 * The balance hover card and the bar-chart tooltip are custom floating cards
 * (fixed + zIndex 10001): native `title` tooltips get clipped at the viewport
 * edge and cannot wrap, so the long text was invisible. Cards follow the
 * mouse and extend LEFT from the cursor (the balance sits at the right edge
 * of the header), clamped so they never leave the viewport.
 */

declare const React: any
declare const window: any
declare const document: any
declare function wallClock(tz: string, date: Date): { y: number; mo: number; d: number; weekday: number; minutes: number }
declare function renderBalanceElement(balance: any, React: any): any | null
declare function balanceDetailLines(balance: any, labels?: { h1: string; m10: string; h24: string }): string[] | null
declare function currencySymbol(currency: string): string

/** Factory: build the HeaderEntry component bound to client deps + UI pieces. */
export function createHeaderEntry(deps: any, subs: any) {
  const t = deps.t
  const detectedTz = deps.detectedTz
  const badgeInfo = deps.badgeInfo
  const { SettingsView, FloatingBanner, BarChart } = subs

  const HeaderEntry = (props: any) => {
    const st = props.st
    const actions = props.actions
    const onRefresh = props.onRefresh || (() => {})
    // One popup at a time: null | 'settings' | 'bars'. The two used to be
    // independent booleans, so opening one over the other stacked two
    // panels at the same fixed spot.
    const [popup, setPopup] = React.useState(null)
    const [popupPos, setPopupPos] = React.useState({ right: 16, top: 56 })
    const settingsAnchorRef = React.useRef(null)
    const balanceAnchorRef = React.useRef(null)
    const popupRef = React.useRef(null)
    const b = badgeInfo(st)
    // Anchor the panel under its own trigger and clamp it inside the viewport
    // instead of using a hard-coded top/right that can miss or overflow.
    const computePopupPos = (rect: any, desiredWidth: number) => {
      const vw = typeof window !== 'undefined' && window && typeof window.innerWidth === 'number' ? window.innerWidth : 1024
      const vh = typeof window !== 'undefined' && window && typeof window.innerHeight === 'number' ? window.innerHeight : 768
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        return { right: Math.max(8, Math.min(16, vw - desiredWidth - 8)), top: 56 }
      }
      const right = Math.max(8, Math.min(Math.max(8, vw - desiredWidth - 8), vw - rect.right))
      const top = Math.max(8, Math.min(vh - 140, rect.bottom + 8))
      return { right, top }
    }
    const rectFromEvent = (e: any) => {
      const candidates = [e && e.currentTarget, e && e.target]
      for (const el of candidates) {
        try {
          const r = el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null
          if (r && (r.width > 0 || r.height > 0)) return r
        } catch (err) { /* ignore */ }
      }
      return null
    }
    const openSettings = (e: any) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
      if (popup === 'settings') { setPopup(null); return }
      setPopupPos(computePopupPos(rectFromEvent(e), 380))
      setPopup('settings')
      onRefresh()
    }
    const closePopup = () => setPopup(null)
    // Click outside or press Escape to close. Clicks inside the panel and on
    // either trigger are left to the normal handlers (so toggles still work).
    React.useEffect(() => {
      if (!popup) return undefined
      const inside = (anchor: any, target: any) => !!(anchor && target && typeof anchor.contains === 'function' && anchor.contains(target))
      const onPointerDown = (ev: any) => {
        const target = ev && ev.target
        if (inside(popupRef.current, target) || inside(settingsAnchorRef.current, target) || inside(balanceAnchorRef.current, target)) return
        setPopup(null)
      }
      const onKeyDown = (ev: any) => { if (ev && ev.key === 'Escape') setPopup(null) }
      const onResize = () => setPopup(null)
      if (typeof document !== 'undefined') {
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
      }
      if (typeof window !== 'undefined') window.addEventListener('resize', onResize)
      return () => {
        if (typeof document !== 'undefined') {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
        if (typeof window !== 'undefined') window.removeEventListener('resize', onResize)
      }
    }, [popup])
    // "Save" + symbol + status text all use the state color; rendered as a
    // real button so it is keyboard reachable with an expanded state.
    const text = React.createElement('button', {
      type: 'button',
      ref: settingsAnchorRef,
      onClick: openSettings,
      'aria-haspopup': 'dialog',
      'aria-expanded': popup === 'settings',
      style: {
        color: b.color, fontSize: '13px', fontWeight: 700, whiteSpace: 'nowrap',
        padding: '4px 8px', cursor: 'pointer', borderRadius: '6px',
        border: '1px solid ' + b.color, marginRight: '8px',
        background: 'transparent', fontFamily: 'inherit', lineHeight: '1.4',
        pointerEvents: 'auto',
      },
      title: t('headerTitle', { status: b.text }),
    }, t('badgeLabel', { symbol: b.symbol, text: b.text }))
    // Account balance (DeepSeek /user/balance) next to the status text —
    // hidden when unavailable (no credential / request failed / not the
    // official DeepSeek API). Implemented in src/balance-client.ts.
    const balTipInit: any = null
    const [balTip, setBalTip] = React.useState(balTipInit)
    const updateBalTip = (e: any) => {
      const vw = typeof window !== 'undefined' && window && typeof window.innerWidth === 'number' ? window.innerWidth : 1024
      const vh = typeof window !== 'undefined' && window && typeof window.innerHeight === 'number' ? window.innerHeight : 768
      const x = typeof e.clientX === 'number' ? e.clientX : vw
      const y = typeof e.clientY === 'number' ? e.clientY : 0
      // Card right edge sits 12px left of the cursor and extends left;
      // clamped so it never leaves the viewport on either side.
      const right = Math.max(8, Math.min(vw - 8, vw - x + 12))
      const top = Math.max(8, Math.min(y + 14, vh - 180))
      setBalTip({ right, top })
    }
    // Balance visibility follows the MOST RECENT model request (dynamic
    // multi-provider setups): show only while the latest actual request ran
    // on the official DeepSeek provider. A provider switch hides the balance
    // WITHOUT clearing the sampled history, so switching back to DeepSeek
    // re-shows it immediately. `provider` is null before any request (fresh
    // session) — show then too, the official account is queryable.
    const balVisible = !!(st.balance && typeof st.balance === 'object'
      && st.balance.ok === true
      && (st.balance.provider === null || st.balance.provider === undefined || st.balance.provider === 'deepseek-official'))
    const balanceEl = balVisible ? renderBalanceElement(st.balance, React) : null
    // If the balance disappears (provider switch / credential loss), do not
    // leave a phantom chart popup state behind.
    React.useEffect(() => {
      if (popup === 'bars' && !balanceEl) setPopup(null)
    }, [popup, balVisible])
    const openBars = (e: any) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
      setBalTip(null)
      if (popup === 'bars') { setPopup(null); return }
      setPopupPos(computePopupPos(rectFromEvent(e), 420))
      setPopup('bars')
      onRefresh()
    }
    const balCard = (() => {
      if (!balTip || !balanceEl) return null
      const lines = balanceDetailLines(st.balance, { h1: t('spendH1'), m10: t('spendM10'), h24: t('spendH24') })
      if (!lines) return null
      // Append the exact wall-clock window to the m10/h1 lines (same source
      // and alignment as the bar chart): "Last 1h spend 07:00–08:00 ¥1.25".
      // h24 spans days, so it gets no range to avoid ambiguity.
      const sa = st.balance && st.balance.spendAt
      if (sa && typeof sa.m10 === 'number' && typeof sa.h1 === 'number') {
        try {
          const tzShow = (st.config && typeof st.config.timezone === 'string' && st.config.timezone.length > 0)
            ? st.config.timezone
            : detectedTz
          const fmt = (tt: number) => {
            const wc = wallClock(tzShow, new Date(tt))
            return String(Math.floor(wc.minutes / 60)).padStart(2, '0') + ':' + String(wc.minutes % 60).padStart(2, '0')
          }
          if (lines.length >= 2) lines[1] += ' ' + fmt(sa.h1) + '–' + fmt(sa.h1 + 60 * 60 * 1000)
          if (lines.length >= 3) lines[2] += ' ' + fmt(sa.m10) + '–' + fmt(sa.m10 + 10 * 60 * 1000)
        } catch (e) { /* keep the unlabelled lines on any tz error */ }
      }
      return React.createElement('div', {
        style: {
          position: 'fixed', right: balTip.right, top: balTip.top, zIndex: 10001,
          background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)',
          borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l1)',
          boxShadow: '0 6px 24px rgba(0,0,0,0.35)',
          padding: '6px 10px', fontSize: '12px', lineHeight: '1.6',
          maxWidth: 'min(340px, calc(100vw - 24px))',
          whiteSpace: 'normal', overflowWrap: 'break-word',
          pointerEvents: 'none',
        },
      }, lines.map((ln, i) => React.createElement('div', {
        key: i,
        style: i === 0 ? { fontWeight: 700 } : { color: 'var(--dsw-alias-label-secondary)' },
      }, ln)))
    })()
    const popupBaseStyle = {
      position: 'fixed', right: popupPos.right, top: popupPos.top,
      // bg-layer-2: pure white in light themes, coordinated dark in dark
      // themes — follows the theme automatically
      background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)',
      borderRadius: '10px',
      boxShadow: '0 6px 24px rgba(0,0,0,0.35)', padding: '4px 8px 8px',
      zIndex: 10000, border: '1px solid var(--dsw-alias-border-l1)',
      maxHeight: 'min(70vh, calc(100vh - 72px))', overflowY: 'auto', pointerEvents: 'auto',
    }
    const popupHeader = (title: string) => React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 6px 0' } },
      React.createElement('span', { style: { fontSize: '13px', fontWeight: 700 } }, title),
      React.createElement('button', {
        type: 'button',
        onClick: closePopup,
        'aria-label': t('close'),
        style: { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '14px', color: 'var(--dsw-alias-label-secondary)', pointerEvents: 'auto' },
      }, '✕'),
    )
    const pop = popup === 'settings'
      ? React.createElement('div', {
          ref: popupRef,
          role: 'dialog',
          'aria-label': t('settingsTitle'),
          style: { ...popupBaseStyle, width: 'min(380px, calc(100vw - 24px))' },
        },
          popupHeader(t('settingsTitle')),
          React.createElement(SettingsView, { st, ...actions }),
        )
      : null
    // Spend bar-chart popup (click the balance): last 8h per 10 min.
    const chartPopup = popup === 'bars' && balanceEl
      ? React.createElement('div', {
          ref: popupRef,
          role: 'dialog',
          'aria-label': t('barsTitle'),
          style: { ...popupBaseStyle, width: 'min(420px, calc(100vw - 24px))' },
        },
          popupHeader(t('barsTitle')),
          React.createElement(BarChart, {
            bars: st.balance && st.balance.bars,
            timezone: st.config && st.config.timezone,
            symbol: (st.balance && st.balance.balance && st.balance.balance[0])
              ? currencySymbol(String(st.balance.balance[0].currency || ''))
              : '¥',
          }),
        )
      : null
    return React.createElement('div', { style: { display: 'contents' } },
      text,
      balanceEl
        ? React.createElement('div', {
            ref: balanceAnchorRef,
            role: 'button',
            tabIndex: 0,
            'aria-haspopup': 'dialog',
            'aria-expanded': popup === 'bars',
            'aria-label': t('barsTitle'),
            style: { display: 'contents', cursor: 'pointer' },
            onMouseEnter: updateBalTip,
            onMouseMove: updateBalTip,
            onMouseLeave: () => setBalTip(null),
            onClick: openBars,
            onKeyDown: (e: any) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                openBars(e)
              }
            },
          }, balanceEl, balCard)
        : null,
      pop,
      chartPopup,
      React.createElement(FloatingBanner, { st, doEndWindow: actions.doEndWindow }),
    )
  }
  return HeaderEntry
}
