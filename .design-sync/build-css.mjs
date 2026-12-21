// Assembles the stylesheet the design-sync converter ships as cfg.cssEntry.
//
// FLEETii is a Tailwind v4 app, not a packaged component library, so there is
// no shipped dist stylesheet. This script runs after `npx vite build` (see
// .design-sync/config.json "buildCmd") and writes two scratch files
// (regenerated every sync) under .ds-sync/app-css/:
//   fleetii-app.css (cfg.cssEntry):
//     1. a :root block with EVERY brand/accent/font token from src/index.css's
//        @theme block (Tailwind only emits theme vars the app actually uses,
//        so without this some var(--color-brand-*) would be undefined),
//     2. the compiled app CSS, dist/assets/index-*.css (Tailwind base +
//        utilities).
//   inter.css (cfg.extraFonts): @font-face rules for Inter, see below.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Inter: the app loads it from Google Fonts in index.html, which designs
// never see. Ship the same variable face (opsz + wght axes, normal + italic,
// latin + latin-ext - enough for Danish) as real font files instead, from
// @fontsource-variable/inter installed in .ds-sync/ (see NOTES.md). Renamed
// from "Inter Variable" to "Inter" so --font-sans resolves to it.
const FONTSOURCE = ".ds-sync/node_modules/@fontsource-variable/inter";
const interFaces = ["opsz.css", "opsz-italic.css"]
  .flatMap((f) => readFileSync(join(FONTSOURCE, f), "utf8").split(/(?=\/\* inter-)/))
  .filter((block) => /\/\* inter-latin(-ext)?-/.test(block))
  .map((block) =>
    block
      .replace("font-family: 'Inter Variable'", "font-family: 'Inter'")
      .replace(/url\(\.\/files\//g, "url(../node_modules/@fontsource-variable/inter/files/"),
  );
if (interFaces.length !== 4) throw new Error(`expected 4 Inter @font-face blocks, got ${interFaces.length}`);

const indexCss = readFileSync("src/index.css", "utf8");
const theme = /@theme\s*\{([\s\S]*?)\n\s*@keyframes/.exec(indexCss)?.[1] ?? "";
const tokenLines = [...theme.matchAll(/^\s*(--(?:color|font)-[\w-]+:[^;]+;)/gm)].map((m) => `  ${m[1]}`);
if (tokenLines.length < 20) throw new Error(`expected the @theme tokens in src/index.css, found ${tokenLines.length}`);

const assets = "dist/assets";
// Only index-*.css (base + utilities). The code-split chunk is Leaflet's own
// CSS, which the converter already bundles from LeafletMap.tsx's imports.
const cssFiles = readdirSync(assets).filter((f) => f.startsWith("index-") && f.endsWith(".css"));
if (cssFiles.length !== 1) throw new Error(`expected one dist/assets/index-*.css, found ${cssFiles.length} - run \`npx vite build\` first`);

// The app's viewport lock (html 100svh + overflow hidden, body position:fixed
// + overflow hidden, #root 100%) exists for the iOS shell, where every page
// scrolls inside its own panels. In a design-system card or a generated
// design it would clip anything taller than the viewport and stretch every
// card to full height, so those declarations are dropped here; the type
// (font, 87.5% root size), colors and smoothing stay. Throws if the
// compiled rules change shape, so this can't silently stop applying.
const LOCK_RULES = [
  [/html\{([^}]*)\}/, ["height:100svh", "overflow:hidden"]],
  [/body\{([^}]*)\}/, ["width:100%", "height:100%", "position:fixed", "inset:0", "overflow:hidden"]],
  [/#root\{height:100%\}/, []],
];
function unlockViewport(css) {
  for (const [rx, drop] of LOCK_RULES) {
    const m = rx.exec(css);
    if (!m) throw new Error(`build-css: compiled CSS no longer has ${rx} - update LOCK_RULES`);
    if (!drop.length) { css = css.replace(m[0], ""); continue; }
    const decls = m[1].split(";").filter((d) => !drop.includes(d));
    if (decls.length !== m[1].split(";").length - drop.length) throw new Error(`build-css: ${rx} changed shape - update LOCK_RULES`);
    css = css.replace(m[0], m[0].replace(m[1], decls.join(";")));
  }
  return css;
}

const out = [
  "/* FLEETii theme tokens (all of src/index.css @theme) */",
  `:root {\n${tokenLines.join("\n")}\n}`,
  ...cssFiles.map((f) => `/* ${f} (viewport lock removed, see .design-sync/build-css.mjs) */\n${unlockViewport(readFileSync(join(assets, f), "utf8"))}`),
].join("\n");

mkdirSync(".ds-sync/app-css", { recursive: true });
writeFileSync(".ds-sync/app-css/fleetii-app.css", out);
writeFileSync(".ds-sync/app-css/inter.css", interFaces.join("\n"));
console.log(`fleetii-app.css: ${tokenLines.length} tokens + ${cssFiles.join(", ")}; inter.css: ${interFaces.length} faces`);
