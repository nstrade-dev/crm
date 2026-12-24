// The little reward when a customer moves up a phase: a glow along the bar, a spark ring where it now ends, and a few
// trading things (coins, gold bars, candles, banknotes, a rising line) popping out and falling back. Kept within
// about 50px of the bar, over in a second, and drawn on top of the page so nothing cuts it off or moves.

const GOLD = '#e8ae2e', GREEN = '#35c27a', RED = '#ef6b5b'
const ART = {
  coin: `<circle cx="12" cy="12" r="10.5" fill="#c98a17"/><circle cx="11.6" cy="11.4" r="8.8" fill="#f8d265"/><circle cx="11.6" cy="11.4" r="6.6" fill="none" stroke="#dba42c" stroke-width="1"/><path d="M14.4 9.1c-.5-1-1.5-1.4-2.8-1.4-1.6 0-2.7.7-2.7 1.9 0 2.7 5.6 1 5.6 3.8 0 1.2-1.2 2-2.9 2-1.4 0-2.5-.6-3-1.6M11.6 6.2v10.4" fill="none" stroke="#a86d0c" stroke-width="1.5" stroke-linecap="round"/>`,
  ingot: `<path d="M1.5 18.5 4.8 10.5h10.4l3.3 8z" fill="${GOLD}"/><path d="M4.8 10.5 8.6 6.5h9.8l-3.2 4z" fill="#ffe59a"/><path d="m15.2 10.5 3.2-4 4.1 7.6-4 4.4z" fill="#b57a12"/><path d="M6.8 13h6.6" stroke="#fff3c9" stroke-width="1.2" stroke-linecap="round"/>`,
  candles: `<path d="M5 9v12M12 5v14M19 2v13" stroke-width="1.5" stroke-linecap="round" stroke="${GREEN}"/><path d="M5 9v12" stroke="${RED}" stroke-width="1.5" stroke-linecap="round"/><rect x="2.8" y="12" width="4.4" height="6" rx="1" fill="${RED}"/><rect x="9.8" y="8" width="4.4" height="8" rx="1" fill="${GREEN}"/><rect x="16.8" y="4" width="4.4" height="8.5" rx="1" fill="${GREEN}"/>`,
  note: `<rect x="1.5" y="5.5" width="21" height="13" rx="2.2" fill="#2f9d66"/><rect x="3.4" y="7.4" width="17.2" height="9.2" rx="1.2" fill="none" stroke="#a5e6c3" stroke-width="1"/><circle cx="12" cy="12" r="2.9" fill="#d3f6e2"/>`,
  trend: `<path d="m2.5 18 6.2-6.4 4.3 3.4 7.5-9" fill="none" stroke="${GREEN}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.8 5.2h6.2v6.2" fill="none" stroke="${GREEN}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  star: `<path d="M12 1.5c.9 7 3.5 9.6 10.5 10.5-7 .9-9.6 3.5-10.5 10.5-.9-7-3.5-9.6-10.5-10.5 7-.9 9.6-3.5 10.5-10.5z" fill="#ffdc7a"/>`,
}
type Art = keyof typeof ART
const ORDER: Art[] = ['coin', 'candles', 'ingot', 'trend', 'star', 'note', 'coin', 'star', 'ingot', 'candles', 'coin', 'note', 'star', 'trend']
const SIZE: Record<Art, number> = { coin: 14, ingot: 17, candles: 16, note: 17, trend: 15, star: 9 }

/** How much comes out: `soft` is only the glow (a step back), `small` confirms, `full` moves up, `max` reaches the last phase. */
export type BurstPower = 'soft' | 'small' | 'full' | 'max'
const COUNT: Record<BurstPower, number> = { soft: 0, small: 5, full: 9, max: 14 }

/**
 * Plays around `bar`, coming out of its point `at` (0 = left end, 1 = right end). `swatch` is the phase's colour class.
 * `delay` lets the bar finish filling first. People who asked their device for less motion get none of it.
 */
export function burst(bar: Element, { at = 0.5, swatch, power = 'full', delay = 0 }: { at?: number; swatch: string; power?: BurstPower; delay?: number }) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const box = bar.getBoundingClientRect()
  if (!box.width) return
  const layer = document.createElement('div')
  layer.ariaHidden = 'true'
  layer.style.cssText = 'position:fixed;inset:0;z-index:70;pointer-events:none;overflow:hidden;contain:strict'
  // Beside <body>, not inside it: the page is drawn zoomed on computers, and this uses real screen positions.
  document.documentElement.append(layer)

  const add = (className: string, css: string, frames: Keyframe[], duration: number, wait = 0, html = '', easing = 'cubic-bezier(.2,.7,.3,1)') => {
    const el = document.createElement('span')
    el.className = className
    el.style.cssText = `position:absolute;opacity:0;will-change:transform,opacity;${css}`
    el.innerHTML = html
    layer.append(el)
    el.animate(frames, { duration, delay: delay + wait, easing })
  }
  const midY = box.top + box.height / 2
  const x = box.left + box.width * at
  const place = (w: number, h: number) => `left:${x - w / 2}px;top:${midY - h / 2}px;width:${w}px;height:${h}px;`

  // Energy: the filled part lights up.
  add(swatch, `left:${box.left}px;top:${midY - 4}px;width:${Math.max(12, box.width * at)}px;height:8px;border-radius:9px;filter:blur(6px);`,
    [{ opacity: 0 }, { opacity: 0.85, offset: 0.25 }, { opacity: 0 }], power === 'soft' ? 600 : 850)
  const count = COUNT[power]
  if (count) {
    // Where it now ends: a flash, a thin ring and short sparks.
    add(swatch, `${place(16, 16)}border-radius:99px;filter:blur(3px);`, [{ opacity: 0.95, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.7)' }], 380)
    add('', `${place(44, 44)}border-radius:99px;border:1.5px solid ${GOLD};`, [{ opacity: 0.8, transform: 'scale(.15)' }, { opacity: 0, transform: 'scale(1)' }], 520)
    const sparks = count + 1
    for (let i = 0; i < sparks; i++) {
      const turn = (i / sparks) * 360 + 14
      add(i % 2 ? swatch : '', `${place(6, 1.5)}border-radius:9px;${i % 2 ? '' : `background:${GOLD};`}`, [
        { opacity: 1, transform: `rotate(${turn}deg) translateX(5px) scaleX(.4)` },
        { opacity: 1, transform: `rotate(${turn}deg) translateX(17px) scaleX(1)`, offset: 0.5 },
        { opacity: 0, transform: `rotate(${turn}deg) translateX(25px) scaleX(.2)` },
      ], 480, 30)
    }
  }
  // The trading things: spread evenly around (wider than tall, mostly upward), each a little different.
  for (let i = 0; i < count; i++) {
    const art = ORDER[i % ORDER.length]
    const size = SIZE[art]
    const angle = ((i + 0.5) / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35
    const reach = i % 2 ? 1 : 0.68
    const edge = size / 2 + 4
    const dx = Math.min(window.innerWidth - edge, Math.max(edge, x + Math.cos(angle) * 44 * reach)) - x
    const dy = Math.sin(angle) * 22 * reach - 12
    const spin = art === 'trend' || art === 'candles' ? 14 : 50 // a chart should stay readable
    const turn = (Math.random() - 0.5) * 2 * spin
    add('', place(size, size), [
      { opacity: 0, transform: 'translate(0,0) scale(.2)', easing: 'cubic-bezier(.12,.8,.3,1)' },
      { opacity: 1, transform: `translate(${dx * 0.55}px,${dy * 0.75}px) scale(1.08) rotate(${turn * 0.4}deg)`, offset: 0.16, easing: 'cubic-bezier(.2,.7,.4,1)' },
      { opacity: 1, transform: `translate(${dx}px,${dy}px) scale(1) rotate(${turn}deg)`, offset: 0.5, easing: 'cubic-bezier(.5,0,.9,.6)' },
      { opacity: 0, transform: `translate(${dx * 1.06}px,${dy + 18}px) scale(.7) rotate(${turn * 1.5}deg)` },
    ], 880 + Math.random() * 180, (i % 4) * 28, `<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="display:block;filter:drop-shadow(0 1px 1.5px rgb(0 0 0 / .28))">${ART[art]}</svg>`, 'linear')
  }
  if (count) navigator.vibrate?.(power === 'max' ? [12, 40, 12, 40, 20] : 12)
  setTimeout(() => layer.remove(), delay + 1300)
}
