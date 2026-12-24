/**
 * UI overview generator.
 *
 * Logs in once per role, opens every page that role can reach (pages.mjs),
 * takes a phone-sized screenshot of each, and writes
 * doc/ui-overview/index.html with one section per role. Re-run it whenever
 * the UI has changed; see README.md next to this file.
 *
 *   node scripts/ui-overview/generate.mjs                 all roles
 *   node scripts/ui-overview/generate.mjs --role admin    one role (the others are kept from the last run)
 *   node scripts/ui-overview/generate.mjs --base https://dev.fleetii.dk
 *   node scripts/ui-overview/generate.mjs --html-only     rewrite index.html only (no new screenshots)
 *
 * Logins come from credentials.local.json next to this file (git-ignored,
 * filled in by hand; see credentials.example.json). The script never prints
 * them. It only navigates and clicks list rows, never action buttons, so no
 * data is changed.
 *
 * Needs Playwright, which is not a project dependency:
 *   npm install --no-save playwright@1.62.1
 *   npx playwright install chromium
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ROLES } from "./pages.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const OUT_DIR = join(ROOT, "doc", "ui-overview");
const SHOTS_DIR = join(OUT_DIR, "shots");
const RESULTS_FILE = join(OUT_DIR, "results.json");
const CREDENTIALS_FILE = join(HERE, "credentials.local.json");

/** Reference phone from CLAUDE.md's UI rules (iPhone 16 as a home-screen app). Below 768 px the app draws the phone layout full-viewport. */
const VIEWPORT = { width: 393, height: 790 };

/** Width each screenshot is shown at in the document: 75 % of the phone's real width (user request 2026-12-24), so more fit side by side. The files keep full resolution; a click opens them full size. */
const SHOT_WIDTH = Math.round(VIEWPORT.width * 0.75);

/** Reads `--name value` from the command line. */
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const BASE = arg("base", "http://localhost:8888").replace(/\/$/, "");
const ONLY_ROLE = arg("role", null);
/** --html-only: rewrite index.html from the stored results without taking new screenshots (for layout changes). */
const HTML_ONLY = process.argv.includes("--html-only");

/** Loads Playwright, with a clear message when it isn't installed. */
async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    console.error("Playwright mangler. Installér det (gemmes ikke i package.json):\n  npm install --no-save playwright@1.62.1\n  npx playwright install chromium");
    process.exit(1);
  }
}

/** Reads the login file; exits with a hint if it's missing or a needed role is blank. Never prints its contents. */
function loadCredentials(roles) {
  if (!existsSync(CREDENTIALS_FILE)) {
    console.error(`Loginfilen mangler: ${relative(ROOT, CREDENTIALS_FILE)}\nKopiér credentials.example.json til credentials.local.json og udfyld den.`);
    process.exit(1);
  }
  const creds = JSON.parse(readFileSync(CREDENTIALS_FILE, "utf8"));
  const missing = roles.filter((r) => r.login && !(creds[r.id]?.email && creds[r.id]?.password)).map((r) => r.id);
  if (missing.length) {
    console.error(`Loginfilen mangler e-mail/adgangskode for: ${missing.join(", ")}`);
    process.exit(1);
  }
  return creds;
}

/** Small wait, used to let the app's 0.6 s fade-in animations and data loads finish. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Helpers handed to every page's open() in pages.mjs. All of them only
 * navigate; none submits a form or presses an action button.
 */
const helpers = {
  /** Opens a route and waits for it to settle. Leaflet maps keep the network busy, so this waits for "load" plus a fixed pause instead of network idle. */
  async goto(page, route, { settle = 1500 } = {}) {
    await page.goto(BASE + route, { waitUntil: "load" });
    await sleep(settle);
  },
  /** Waits until the address contains `part`, then settles. */
  async waitForPath(page, part, { settle = 1500 } = {}) {
    await page.waitForURL((url) => url.pathname.includes(part), { timeout: 15000 });
    await sleep(settle);
  },
  /** Clicks a button by its visible name (exact text or a RegExp). */
  async clickButton(page, name) {
    const button = page.getByRole("button", { name, exact: typeof name === "string" }).first();
    await button.waitFor({ state: "visible", timeout: 10000 });
    if (!(await button.isEnabled())) throw new Error(`Knappen "${name}" er ikke aktiv`);
    await button.click();
  },
  /**
   * Clicks the first ListCard row (ListCardRow: li.relative > button). With
   * pathContains, tries the rows in turn until one leads to an address
   * containing it (e.g. Installationer mixes create and delete orders).
   */
  async clickFirstRow(page, { pathContains } = {}) {
    const rows = page.locator("li.relative > button");
    await rows.first().waitFor({ state: "visible", timeout: 10000 }).catch(() => {
      throw new Error("Listen er tom (ingen række at åbne)");
    });
    if (!pathContains) {
      await rows.first().click();
      return;
    }
    const startUrl = page.url();
    const count = Math.min(await rows.count(), 20);
    for (let i = 0; i < count; i++) {
      await page.locator("li.relative > button").nth(i).click();
      await sleep(1200);
      if (new URL(page.url()).pathname.includes(pathContains)) {
        await sleep(800);
        return;
      }
      await page.goto(startUrl, { waitUntil: "load" });
      await page.locator("li.relative > button").first().waitFor({ state: "visible", timeout: 10000 });
    }
    throw new Error(`Ingen række fører til ${pathContains}`);
  },
  /** Picks the first real option in every <select> that is still empty (e.g. Anvendelse on Opret reservation). */
  async fillEmptySelects(page) {
    await page.waitForSelector("select", { timeout: 10000 }).catch(() => {});
    for (const select of await page.locator("select").all()) {
      if (!(await select.isEnabled()) || (await select.inputValue())) continue;
      const values = await select.locator("option").evaluateAll((opts) => opts.map((o) => o.value).filter(Boolean));
      if (values.length) await select.selectOption(values[0]);
    }
    await sleep(300);
  },
};

/** Logs in on a fresh page and waits for the role's home page. */
async function login(page, role, creds) {
  await page.goto(`${BASE}/login`, { waitUntil: "load" });
  await page.locator('input[autocomplete="username"]').fill(creds.email);
  await page.locator('input[type="password"]').fill(creds.password);
  await page.getByRole("button", { name: "Log ind", exact: true }).click();
  try {
    await page.waitForURL((url) => url.pathname.startsWith(role.home), { timeout: 30000 });
  } catch {
    // Surface the app's own reason (e.g. "Invalid login credentials"), never the credentials themselves.
    const reason = await page.getByText(/Detaljer:.*/).first().textContent({ timeout: 1000 }).catch(() => null);
    throw new Error(reason ? reason.trim() : `endte på ${new URL(page.url()).pathname} i stedet for ${role.home}`);
  }
  await sleep(1500);
}

/** Screenshots every page of one role. Returns one result per page. */
async function captureRole(browser, role, creds) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, locale: "da-DK", timezoneId: "Europe/Copenhagen" });
  const page = await context.newPage();
  const results = [];
  try {
    if (role.login) await login(page, role, creds[role.id]);
  } catch (error) {
    await context.close();
    console.error(`  ${role.id}: login fejlede (${error.message.split("\n")[0]})`);
    return role.pages.map((p) => ({ key: p.key, ok: false, error: "Login fejlede" }));
  }
  for (const entry of role.pages) {
    const file = `${role.id}-${entry.key}.jpg`;
    try {
      await entry.open(page, helpers);
      const heading = (await page.locator("h1").first().textContent({ timeout: 2000 }).catch(() => null))?.trim() || null;
      const url = new URL(page.url());
      // A page the role may not see (or that needs a scope it lacks) redirects elsewhere; don't pass that off as the page.
      if (!matchesRoute(url.pathname, entry.route)) throw new Error(`Omdirigeret til ${url.pathname}`);
      await page.screenshot({ path: join(SHOTS_DIR, file), type: "jpeg", quality: 82 });
      results.push({ key: entry.key, ok: true, file, heading, actualPath: url.pathname });
      console.log(`  ✓ ${role.id}/${entry.key}  ${url.pathname}`);
    } catch (error) {
      results.push({ key: entry.key, ok: false, error: error.message.split("\n")[0].slice(0, 160) });
      console.log(`  ✗ ${role.id}/${entry.key}  ${error.message.split("\n")[0]}`);
    }
  }
  await context.close();
  return results;
}

/** HTML-escapes a string. */
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The current git branch and short commit, for the document's header. */
function gitInfo() {
  try {
    const branch = execSync("git rev-parse --abbrev-ref HEAD", { cwd: ROOT }).toString().trim();
    const commit = execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim();
    return `${branch} @ ${commit}`;
  } catch {
    return "ukendt";
  }
}

/** Writes doc/ui-overview/index.html from the stored results. */
function writeHtml(stored) {
  const generated = new Intl.DateTimeFormat("da-DK", { timeZone: "Europe/Copenhagen", dateStyle: "long", timeStyle: "short" }).format(new Date(stored.generatedAt));
  const roleSections = ROLES.map((role) => {
    const results = stored.roles[role.id]?.results ?? [];
    const byKey = Object.fromEntries(results.map((r) => [r.key, r]));
    const roleTime = stored.roles[role.id]?.capturedAt
      ? new Intl.DateTimeFormat("da-DK", { timeZone: "Europe/Copenhagen", dateStyle: "medium", timeStyle: "short" }).format(new Date(stored.roles[role.id].capturedAt))
      : "aldrig";
    const toc = role.pages
      .map((p, i) => `<li><a href="#${role.id}-${p.key}">${i + 1}. ${esc(p.title)}</a> <code>${esc(p.route)}</code>${byKey[p.key]?.ok ? "" : ' <span class="miss">ikke taget</span>'}</li>`)
      .join("");
    const cards = role.pages
      .map((p, i) => {
        const r = byKey[p.key];
        const shot = r?.ok
          ? `<a href="shots/${esc(r.file)}"><img loading="lazy" src="shots/${esc(r.file)}" alt="${esc(p.title)}"></a>`
          : `<div class="noshot">Ikke taget<br><small>${esc(r?.error ?? "Ikke kørt endnu")}</small></div>`;
        const actual = r?.ok && r.actualPath && !matchesRoute(r.actualPath, p.route) ? `<dt>Faktisk adresse</dt><dd><code>${esc(r.actualPath)}</code></dd>` : "";
        return `<figure class="card" id="${role.id}-${p.key}">
  ${shot}
  <figcaption>
    <h3>${i + 1}. ${esc(p.title)}</h3>
    <dl>
      <dt>Adresse</dt><dd><code>${esc(p.route)}</code></dd>${actual}
      <dt>Overskrift</dt><dd>${esc(r?.heading ?? "–")}</dd>
      <dt>Kildefil</dt><dd><code>${esc(p.source)}</code></dd>
      <dt>Side-id</dt><dd><code>${esc(role.id)}-${esc(p.key)}</code></dd>
    </dl>
    ${p.note ? `<p class="note">${esc(p.note)}</p>` : ""}
  </figcaption>
</figure>`;
      })
      .join("\n");
    return `<section id="${role.id}">
  <h2>${esc(role.title)}</h2>
  <p class="intro">${esc(role.intro)} <span class="meta">Skærmbilleder taget ${esc(roleTime)}.</span></p>
  <ol class="toc">${toc}</ol>
  <div class="grid">
${cards}
  </div>
</section>`;
  }).join("\n");

  const html = `<!DOCTYPE html>
<html lang="da">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FLEETii – UI-oversigt</title>
<style>
  :root { --brand: #1f2937; --muted: #6b7280; --line: #e5e7eb; --accent: #0f766e; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--brand); background: #f3f4f6; }
  header.top { background: #fff; border-bottom: 1px solid var(--line); padding: 24px 32px; position: sticky; top: 0; z-index: 1; }
  header.top h1 { margin: 0 0 4px; font-size: 22px; }
  header.top p { margin: 0; color: var(--muted); font-size: 13px; }
  nav.roles { margin-top: 12px; display: flex; gap: 8px; flex-wrap: wrap; }
  nav.roles a { padding: 6px 14px; border-radius: 999px; background: #f0fdfa; color: var(--accent); text-decoration: none; font-weight: 600; font-size: 14px; }
  main { padding: 8px 32px 64px; }
  section { margin-top: 32px; }
  h2 { font-size: 20px; margin: 0 0 4px; scroll-margin-top: 120px; }
  .intro { margin: 0 0 12px; }
  .meta { color: var(--muted); font-size: 13px; }
  ol.toc { columns: 2 280px; margin: 0 0 20px; padding-left: 0; list-style: none; font-size: 14px; }
  ol.toc a { color: var(--accent); text-decoration: none; }
  code { font: 12px ui-monospace, Consolas, monospace; background: #f3f4f6; padding: 1px 4px; border-radius: 4px; }
  .miss { color: #b91c1c; font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, ${SHOT_WIDTH}px); gap: 20px; }
  .card { margin: 0; background: #fff; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; scroll-margin-top: 120px; display: flex; flex-direction: column; }
  .card img { display: block; width: 100%; height: auto; border-bottom: 1px solid var(--line); }
  .noshot { aspect-ratio: 393 / 790; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; color: var(--muted); background: #fafafa; border-bottom: 1px solid var(--line); padding: 16px; }
  figcaption { padding: 12px 14px; }
  figcaption h3 { margin: 0 0 6px; font-size: 15px; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; margin: 0; font-size: 12px; }
  dt { color: var(--muted); }
  dd { margin: 0; overflow-wrap: anywhere; }
  .note { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
  footer { color: var(--muted); font-size: 13px; padding: 0 32px 32px; }
  @media print { header.top { position: static; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<header class="top">
  <h1>FLEETii – UI-oversigt</h1>
  <p>Genereret ${esc(generated)} · ${esc(stored.base)} · ${esc(stored.git)} · telefonformat ${VIEWPORT.width} × ${VIEWPORT.height} px</p>
  <nav class="roles">${ROLES.map((r) => `<a href="#${r.id}">${esc(r.title)}</a>`).join("")}</nav>
</header>
<main>
${roleSections}
</main>
<footer>Opdateres med <code>npm run ui-overview</code> (se <code>scripts/ui-overview/README.md</code>). Siderne og deres rækkefølge står i <code>scripts/ui-overview/pages.mjs</code>.</footer>
</body>
</html>
`;
  writeFileSync(join(OUT_DIR, "index.html"), html);
}

/** True if an actual path fits a route pattern like /booking-details/:bookingId (ignores "→" alias notes). */
function matchesRoute(actual, route) {
  const pattern = route.split("→").pop().trim();
  const re = new RegExp("^" + pattern.replace(/:[^/]+/g, "[^/]+") + "/?$");
  return re.test(actual);
}

/** Entry point. */
async function main() {
  if (HTML_ONLY) {
    if (!existsSync(RESULTS_FILE)) throw new Error("Ingen tidligere kørsel at genbruge (results.json mangler).");
    writeHtml(JSON.parse(readFileSync(RESULTS_FILE, "utf8")));
    console.log(relative(ROOT, join(OUT_DIR, "index.html")));
    return;
  }
  const roles = ONLY_ROLE ? ROLES.filter((r) => r.id === ONLY_ROLE) : ROLES;
  if (!roles.length) {
    console.error(`Ukendt rolle "${ONLY_ROLE}". Vælg en af: ${ROLES.map((r) => r.id).join(", ")}`);
    process.exit(1);
  }
  const creds = loadCredentials(roles);
  const { chromium } = await loadPlaywright();

  mkdirSync(SHOTS_DIR, { recursive: true });
  const stored = existsSync(RESULTS_FILE) && ONLY_ROLE ? JSON.parse(readFileSync(RESULTS_FILE, "utf8")) : { roles: {} };
  // Remove this run's old screenshots so pages that are gone don't linger.
  for (const role of roles) for (const f of readdirSync(SHOTS_DIR)) if (f.startsWith(`${role.id}-`)) rmSync(join(SHOTS_DIR, f));
  if (!ONLY_ROLE) for (const f of readdirSync(SHOTS_DIR)) rmSync(join(SHOTS_DIR, f));

  const browser = await chromium.launch();
  try {
    for (const role of roles) {
      console.log(`${role.title} (${role.id})`);
      stored.roles[role.id] = { capturedAt: new Date().toISOString(), results: await captureRole(browser, role, creds) };
    }
  } finally {
    await browser.close();
  }

  stored.generatedAt = new Date().toISOString();
  stored.base = BASE;
  stored.git = gitInfo();
  writeFileSync(RESULTS_FILE, JSON.stringify(stored, null, 2) + "\n");
  writeHtml(stored);
  const all = Object.values(stored.roles).flatMap((r) => r.results);
  console.log(`\nFærdig: ${all.filter((r) => r.ok).length} sider taget, ${all.filter((r) => !r.ok).length} ikke taget.\n${relative(ROOT, join(OUT_DIR, "index.html"))}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
