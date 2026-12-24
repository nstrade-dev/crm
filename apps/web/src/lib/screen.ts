// Fitting the app to the screen it is on. Below 1024px (phones, tablets held upright) it switches to one column with
// a tab bar at the bottom; Tailwind's `max-lg:` classes and `usePhone()` follow the same line.
import { useCallback, useRef, useSyncExternalStore, type TouchEvent } from 'react'
import { useNavigate } from 'react-router-dom'

export function useMedia(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', changed)
    return () => list.removeEventListener('change', changed)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

/** The one-column layout. */
export const usePhone = () => useMedia('(width < 64rem)')
/** Fingers, no mouse: nothing can be hovered or right-clicked, and typing opens a keyboard over the page. */
export const useTouch = () => useMedia('(hover: none), (pointer: coarse)')

/** Goes back to where the person came from, or to `fallback` when this page was opened directly from a link. */
export function useBack(fallback: string) {
  const navigate = useNavigate()
  return () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(fallback, { replace: true }))
}

/**
 * Holding a finger on something, the touch version of a right-click. Spread the result on the element.
 * While the finger is down the element carries `data-holding`, so it can show that something is about to happen.
 */
export function useLongPress(onHold?: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const start = useRef({ x: 0, y: 0 })
  const held = useRef(false)
  const pressed = useRef<Element | null>(null)
  if (!onHold) return {}
  const cancel = () => {
    clearTimeout(timer.current)
    pressed.current?.removeAttribute('data-holding')
  }
  return {
    onTouchStart: (e: TouchEvent) => {
      cancel()
      held.current = false
      start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      if (e.touches.length > 1) return
      pressed.current = e.currentTarget as Element
      pressed.current.setAttribute('data-holding', '')
      timer.current = setTimeout(() => {
        cancel()
        held.current = true
        navigator.vibrate?.(10)
        onHold()
      }, 420)
    },
    // Scrolling the page is not holding.
    onTouchMove: (e: TouchEvent) => {
      if (Math.hypot(e.touches[0].clientX - start.current.x, e.touches[0].clientY - start.current.y) > 10) cancel()
    },
    onTouchEnd: (e: TouchEvent) => {
      cancel()
      if (held.current) e.preventDefault() // lifting the finger must not also tap what just opened
    },
    onTouchCancel: cancel,
  }
}

/**
 * Keeps the app exactly as tall as the part of the screen you can see. When the phone's keyboard opens, the app shrinks
 * above it, so the message box is never covered. Also marks when the keyboard is up (`keyboard:` classes).
 */
export function fitToScreen() {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  let tallest = 0
  let width = 0
  const fit = () => {
    if (view.scale > 1.01) return // zoomed in by pinching: leave the page alone
    if (view.width !== width) tallest = 0 // turned sideways
    width = view.width
    tallest = Math.max(tallest, view.height)
    root.style.setProperty('--app-h', `${view.height}px`)
    root.toggleAttribute('data-keyboard', tallest - view.height > 150)
    if (window.scrollY) window.scrollTo(0, 0)
  }
  fit()
  view.addEventListener('resize', fit)
  view.addEventListener('scroll', fit)
}
