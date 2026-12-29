// Application entry point. Mounts <App /> into the #root div (see index.html)
// inside a BrowserRouter (so client-side routing works — see App.tsx for the
// route table) and React's StrictMode (dev-only double-invoking of
// effects/render to help surface side-effect bugs early).
// First, before the router can push a history entry (see lib/pageReload.ts).
import './lib/pageReload'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
// Inter, self-hosted (code review 2026-12-27, L19; was Google Fonts): the
// variable font with its optical-size axis, upright and italic.
import '@fontsource-variable/inter/opsz.css'
import '@fontsource-variable/inter/opsz-italic.css'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'
import { reportClientError } from './lib/reportClientError'
import { isStaleChunkError, reloadOnceForNewBuild } from './lib/staleChunkReload'
import { disableIosFocusZoom } from './lib/iosFocusZoom'

// iPhone/iPad: no zoom-in when a form field is tapped (all fields are ~12 px; see iosFocusZoom.ts).
disableIosFocusZoom()

// Dev-only: remove any service worker (and its Workbox precache) left on this
// origin by an earlier production build served on localhost (e.g. from dist/).
// The Vite dev server has no real sw.js — it answers that URL with the SPA's
// index.html — so the browser's own update check fails and the stale worker
// stays in control forever, serving the old cached app on every normal load
// and reload (only a hard refresh bypasses it). This load came through
// uncontrolled, so dropping the worker here makes every later load fresh.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) void registration.unregister()
  })
  if ('caches' in window) {
    void caches.keys().then((keys) => {
      for (const key of keys) void caches.delete(key)
    })
  }
}

// Uncaught script errors and unhandled promise rejections anywhere in the
// app go to support (reportClientError; a no-op in dev). Errors from other
// origins (browser extensions, injected scripts) only show up as the opaque
// "Script error." with no detail, and the ResizeObserver loop warning is
// harmless browser noise, so both are skipped.
window.addEventListener('error', (event) => {
  const message = event.message || String(event.error ?? '')
  if (!message || message === 'Script error.' || message.includes('ResizeObserver loop')) return
  if (event.filename && !event.filename.startsWith(window.location.origin)) return
  reportClientError('window', message, {
    fil: `${event.filename}:${event.lineno}:${event.colno}`,
    stack: event.error instanceof Error ? event.error.stack?.split('\n').slice(0, 6).join('\n') : undefined,
  })
})
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  // A chunk from an older build that a deploy has removed: reload once instead
  // of alerting support (see staleChunkReload.ts).
  if (isStaleChunkError(reason) && reloadOnceForNewBuild()) return
  const message = reason instanceof Error ? reason.message : String(reason)
  reportClientError('unhandled-promise', message, {
    stack: reason instanceof Error ? reason.stack?.split('\n').slice(0, 6).join('\n') : undefined,
  })
})

// Vite fires this when preloading a chunk (JS or CSS) for a dynamic import
// fails, typically because a deploy replaced the old hashed files. Reloading
// picks up the new build. Deliberately no preventDefault: Vite would then
// resolve the import with undefined instead of re-throwing, and React.lazy
// crashes on that with "Cannot read properties of undefined (reading
// 'default')", which isStaleChunkError can't recognise (support alert
// 2026-12-29). Re-thrown, the original error is swallowed by the handlers
// that know it: ErrorBoundary and unhandledrejection above.
window.addEventListener('vite:preloadError', () => {
  reloadOnceForNewBuild()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
