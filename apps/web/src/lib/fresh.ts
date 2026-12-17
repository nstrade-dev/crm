// After a new version goes live, a tab opened earlier still asks for the old version's page files, which no longer
// exist. Instead of an error, reload once to pick up the new version. The 30-second guard stops a reload loop
// if something else is really broken.
import { lazy, type ComponentType } from 'react'

export function reloadForNewVersion(): boolean {
  const last = Number(sessionStorage.getItem('reloaded-for-update') ?? 0)
  if (Date.now() - last < 30_000) return false
  sessionStorage.setItem('reloaded-for-update', String(Date.now()))
  location.reload()
  return true
}

/** Like React's lazy(), but recovers from a page file that disappeared in a new release. */
export function page<T extends ComponentType<object>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((error: unknown) => {
    if (reloadForNewVersion()) return new Promise<never>(() => {}) // the page is reloading; show the spinner meanwhile
    throw error
  }))
}
