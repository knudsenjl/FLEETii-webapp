# design-sync notes: FLEETii webapp

First synced 2026-12-18 to the claude.ai Design System artifact "FLEETii Design System" (see artifact.json), on branch `claude-design`.

## How this repo is wired (it's an app, not a library)
- **Entry:** `.design-sync/entry.ts` re-exports the 34 self-contained components from `src/components/` (plus `CHECKBOX_CLASSNAME`/`TEXT_INPUT_CLASSNAME`). Components that need Supabase, AuthContext or react-router are deliberately left out: PageHeader, FleetiiLogo, AppLoadingScreen, the *Settings panels, BulkImportPage, DropInGuestPanel, ProtectedRoute, QrScanButton, ErrorBoundary, MotorApiLookupButton, ClickOutsideOverlay. A new presentational component must be added to `entry.ts`, `componentSrcMap` and `docsMap` (its group).
- **Top pane / logo (since 2026-12-18):** `PageHeader.tsx` and `FleetiiLogo.tsx` are now thin app wrappers (useAuth/useNavigate) around props-only `PageHeaderView.tsx` / `FleetiiLogoView.tsx`, which are the ones synced (36 components). `formatRoleLabel` moved to `src/lib/roles.ts` (AuthContext re-exports it) so the view doesn't pull in Supabase. Keep every value import in those two view files free of AuthContext/Supabase/react-router (type-only imports are fine). The same wrapper/view split is the pattern for bringing any other app-wired component into the library.
- **Types:** `package.json` has `"types": "dist/types/.design-sync/entry.d.ts"` (added for this sync with the user's OK; inert for vite/tsc -b/Netlify). `.design-sync/tsconfig.dts.json` emits the declarations into `dist/types/`. Without them every props contract is `[key: string]: unknown`.
- **buildCmd** (config.json) must run before the converter: `npx vite build && npx tsc -p .design-sync/tsconfig.dts.json && node .design-sync/build-css.mjs`. `vite build` empties `dist/`, so tsc has to run after it.
- **CSS:** `.design-sync/build-css.mjs` writes `.ds-sync/app-css/fleetii-app.css` (cfg.cssEntry). It contains every `@theme` token from `src/index.css` as `:root` vars (Tailwind emits only the vars the app uses) plus the compiled `dist/assets/index-*.css`. The script **removes the app's iOS viewport lock** (html 100svh/overflow hidden, body position:fixed, #root 100%): it clipped cards and stretched every card to full height. It throws if those compiled rules change shape. Leaflet's CSS is not copied, because the converter already bundles it from LeafletMap.tsx's imports.
- **Font:** the app loads Inter from Google Fonts in `index.html`, which designs never see. The sync instead ships Inter Variable (opsz, latin + latin-ext, normal + italic) from `@fontsource-variable/inter@5` installed in `.ds-sync/` (scratch), renamed to family "Inter" via `.ds-sync/app-css/inter.css` (cfg.extraFonts). On a fresh clone: `(cd .ds-sync && npm i esbuild ts-morph @types/react playwright@1.62.1 @fontsource-variable/inter@5)`.
- **Groups:** set through `docsMap` pointing each component at a category-only stub in `.design-sync/groups/<Group>.md` (Actions, Forms, Feedback, Overlays, Layout, Vehicle, Icons). The .prompt.md is still synthesized from JSDoc + props.
- **Render check browser:** the machine's cached Playwright chromium is build 1234, which is playwright 1.62.x. Hence `playwright@1.62.1` in `.ds-sync/`.

## Preview authoring choices
- Only Tailwind classes compiled into the app exist in `bundle.css`. A preview class the app never uses silently does nothing (e.g. `w-20`), so use inline `style` for one-off sizes.
- Modal/ConfirmDialog use `position: fixed`. Their previews wrap them in a `transform: translateZ(0)` frame so the overlay renders inside the card. Both cards are `cardMode: single` (primaryStory DeleteVehicle / ForbiddenNotice), so ConfirmDialog's WithError and Pending stories exist in the .tsx but aren't on the card.
- PageShell's `<main>` fades in with framer-motion. The capture freezes the clock, so the preview pins the end state with a scoped `<style>` (opacity 1, no transform). It's preview-only.
- TypingHeader preview uses speed=1/startDelay=0 so the card settles on the full text.
- FieldInfoButton "Open" is not in a FieldList: FieldList's overflow-hidden clips the popup in a one-row list (this is also true in the app).
- VehicleLockControlsRow shows only the lock toggle because `SHOW_BLINK_HORN` is false in `src/lib/featureFlags.ts`. Re-check that preview if the flag flips.
- Map previews: tiles come from tile.openstreetmap.org. In the headless capture they stayed grey; markers, tooltips and controls render.
- PageHeaderView previews pass a fake `auth` object; the Data Filter/settings popups are internal state and not previewed.
- PageHeaderView `title` (since 2026-12-19): every app page passes its screen name, rendered as the header's white bottom row and the page's only `<h1>`. Every preview except WithoutTitle sets one; conventions.md tells the design agent to always pass it.
- Hover states aren't previewed (the app is touch-first anyway).

## Known render warns
- `[FONT_MISSING] "Cambria"`: from Tailwind's default `--font-serif` fallback stack, which the app never uses. Ignore.

## Re-sync risks
- `build-css.mjs` depends on the compiled `html{}`/`body{}`/`#root{}` rule shapes and on `src/index.css` keeping its `@theme { … @keyframes` layout. It throws loudly if either changes.
- `entry.ts`, `componentSrcMap` and `docsMap` are hand lists. New or renamed components in `src/components/` don't sync until they're added there.
- Inter comes from npm `@fontsource-variable/inter@5` (network install into `.ds-sync/`), not from the repo.
- Previews hard-code Danish sample data (plates, names, Aarhus coordinates). If a component's props change, its preview may stop compiling and the component falls back to the floor card. Check the build log for `! preview build failed`.
- `package.json` "types" points into gitignored `dist/types/`: harmless if missing, but the sync's buildCmd must regenerate it.
