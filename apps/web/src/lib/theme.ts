import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'

const listeners = new Set<() => void>()
const current = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark') as Theme

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  // The phone's own bar around the page follows along.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#0e0e0f')
  try {
    localStorage.setItem('theme', theme)
  } catch {
    // Private browsing: the choice just won't be remembered.
  }
  listeners.forEach((l) => l())
}

export function useTheme(): Theme {
  return useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, current)
}
