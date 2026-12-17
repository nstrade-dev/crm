import './index.css'
import { reloadForNewVersion } from './lib/fresh'

// Vite reports a page file that failed to load (usually: a new version went live while this tab was open).
window.addEventListener('vite:preloadError', (event) => {
  if (reloadForNewVersion()) event.preventDefault()
})

// /l/<name> is a public tracking link: it only records the click and forwards the visitor to Telegram,
// so it loads a tiny page instead of the whole dashboard.
const link = /^\/l\/([^/]+)\/?$/.exec(location.pathname)
if (link) void import('./go').then((m) => m.go(decodeURIComponent(link[1])))
else void import('./boot').then((m) => m.boot(), () => reloadForNewVersion())
