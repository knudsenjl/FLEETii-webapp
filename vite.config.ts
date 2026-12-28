import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { versionNumber } from './src/lib/versionNumber.js'
import { dataSourceModeError, parseDataSourceMode } from './src/lib/dataSourceMode.js'

// The app's version (2026-09-27), shown on /about (src/lib/appVersion.ts):
// "MAJOR.PR" — package.json's first number plus the number of the newest
// merged GitHub PR in this build's history (see src/lib/versionNumber.ts).
// Worked out here at build time from git and baked into the bundle, together
// with the commit (Netlify's COMMIT_REF on a deploy, else git) and the build
// moment. Without git history it degrades to just "1".
function git(args: string): string {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}
const PACKAGE_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version
const APP_VERSION = versionNumber(PACKAGE_VERSION, git('log -n 200 --format=%s').split('\n'))
const APP_COMMIT = process.env.COMMIT_REF || git('rev-parse HEAD')

// The app's Content-Security-Policy (code review 2026-09-26). Enforced as a
// <meta> tag written into the BUILT index.html only — not as a netlify.toml
// header — because `netlify dev` applies netlify.toml's headers to the Vite
// dev server too, whose React refresh preamble is an inline <script> that
// `script-src 'self'` would block, breaking local development. The built app
// has no inline scripts (verified: 0 violations across 13 staging pages while
// this ran report-only, 2026-09-27). Sources: this site's own Supabase project
// (REST + realtime websocket; code review 2026-12-27, L19: only the host in
// VITE_SUPABASE_URL, no longer every *.supabase.co), OpenStreetMap tiles
// (LeafletMap.tsx), the QR scanner's blob: worker (qr-scanner), inline style
// attributes (React). The Inter font is self-hosted (@fontsource-variable/inter,
// imported in main.tsx), so Google Fonts is gone too. frame-ancestors can't be
// set from a <meta> tag, so it stays a header in netlify.toml.
function contentSecurityPolicy(supabaseUrl: unknown): string {
  let supabaseHost = '*.supabase.co'
  if (typeof supabaseUrl === 'string' && supabaseUrl) {
    try {
      supabaseHost = new URL(supabaseUrl).host
    } catch {
      // A malformed URL keeps the wildcard; the app can't reach Supabase anyway.
    }
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
    `connect-src 'self' https://${supabaseHost} wss://${supabaseHost}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
}

/** Adds the Content-Security-Policy (see contentSecurityPolicy) as the first <meta> in the built index.html (build only — see above). */
function contentSecurityPolicyMeta(): Plugin {
  let policy = contentSecurityPolicy(undefined)
  return {
    name: 'fleetii-content-security-policy',
    apply: 'build',
    configResolved(config) {
      policy = contentSecurityPolicy(config.env.VITE_SUPABASE_URL)
    },
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  }
}

/**
 * Refuses to build without a valid VITE_DATA_SOURCE (code review 2026-12-27,
 * M29). A missing value used to mean mock data, so a site that lost the
 * variable deployed a bundle full of fabricated vehicles without any error.
 * Netlify sets it per site (production: "2hire-production-adaptor", staging:
 * "2hire-test-adaptor"); CI and local builds must set it too, "mockup-data"
 * included. config.env holds the VITE_ variables from .env files and the
 * process environment.
 */
function requireDataSourceMode(): Plugin {
  return {
    name: 'fleetii-require-data-source',
    apply: 'build',
    configResolved(config) {
      const value: unknown = config.env.VITE_DATA_SOURCE
      if (!parseDataSourceMode(value)) throw new Error(`Build stoppet: ${dataSourceModeError(value)}`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_COMMIT__: JSON.stringify(APP_COMMIT),
    __APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    requireDataSourceMode(),
    contentSecurityPolicyMeta(),
    react(),
    tailwindcss(),
    VitePWA({
      // manifest.json is hand-written (public/manifest.json, linked from
      // index.html) — this plugin only adds the service worker on top of
      // it, so it doesn't generate or manage the manifest itself.
      manifest: false,
      // Precaches the app shell (JS/CSS/HTML/icons) so a repeat visit —
      // especially from the home-screen shortcut the manifest enables —
      // loads instantly from the cache instead of re-fetching everything.
      // Deliberately does NOT add any runtimeCaching rules: Supabase and
      // the Netlify Functions (booking data, lock/unlock commands, GPS)
      // must always hit the network, never a cached response, so this is
      // left at Workbox's default of only intercepting the precached
      // shell and letting every other request pass straight through.
      registerType: 'autoUpdate',
      workbox: {
        // The manuals (public/manualer/*.html) are ~2.2 MB of embedded
        // screenshots that most sessions never open — precaching them
        // would bloat the service worker's install step for no benefit
        // to a typical visit, so they're left to load from the network
        // (still cached by the browser's normal HTTP cache) on demand.
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        globIgnores: ['manualer/**', 'templates/**'],
        // vite-plugin-pwa's default navigateFallback catches EVERY
        // navigation request (no extension-based exclusion, unlike plain
        // workbox-build) and serves index.html for it — including a
        // target="_blank" open of a manual under public/manualer/, which is
        // a top-level navigation like any other. That silently replaced the
        // real static manual with a fresh, unauthenticated boot of the SPA
        // (looking like a forced logout) — most reliably reproducible on an
        // iOS home-screen install, where target="_blank" navigates the same
        // single, service-worker-controlled window instead of opening a
        // real new tab. Denylisting these two static-file directories (the
        // same ones globIgnores already keeps out of precaching, for the
        // same reason — see its own comment) makes the SW pass their
        // navigations straight through to the network instead.
        navigateFallbackDenylist: [/^\/manualer\//, /^\/templates\//],
      },
    }),
  ],
  // Fixed, non-default port + strictPort so this never silently shares/shifts
  // off of a port a sibling project's Vite server (default 5173) already holds
  // — `netlify dev` proxies to whatever port it finds first, so an ambiguous
  // port previously caused it to serve the wrong project.
  server: {
    port: 5183,
    strictPort: true,
  },
})
