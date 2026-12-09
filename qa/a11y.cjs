// Accessibility suite for the Ahia Aylon site (headless Chrome + axe-core).
// Usage: node qa/a11y.cjs [siteDir|url]   (default: ../dist next to this file)
// For every page in dist/, at phone and desktop widths:
//   - axe-core, WCAG 2.0/2.1/2.2 A + AA and best-practice rules (also with the
//     mobile menu open and every FAQ answer expanded)
//   - keyboard: skip link is the first stop and moves focus to <main>, every
//     tab stop shows a visible focus indicator, nothing traps focus
//   - reflow: no horizontal scrolling at 320 CSS px (WCAG 1.4.10)
//   - text spacing overrides (WCAG 1.4.12) do not clip or overflow
// Reduced motion is emulated so scroll-reveal content is visible to the checks.
const path = require("path"), fs = require("fs"), http = require("http");
const puppeteer = require("puppeteer-core"); // npm install inside qa/ first
const axeSource = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain" };

const target = process.argv[2] || path.join(__dirname, "..", "dist");
const remote = /^https?:/.test(target);
const dir = remote ? path.join(__dirname, "..", "dist") : path.resolve(target);
const pages = fs.readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => (f === "index.html" ? "" : f.slice(0, -5))).sort();

const serve = () => new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p.endsWith("/")) p += "index.html";
    let f = path.join(dir, p);
    if (!path.extname(f) && fs.existsSync(f + ".html")) f += ".html";
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(f).pipe(res);
  });
  server.listen(0, "127.0.0.1", () => resolve(server));
});

let failures = 0, checks = 0;
const check = (name, ok, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  if (!ok || process.env.VERBOSE) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const runAxe = async (page, label) => {
  // Injects the axe-core library (a trusted local npm dependency) into the page under test
  await page.evaluate(axeSource);
  const result = await page.evaluate(() =>
    axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } })
  );
  const summary = result.violations.map((v) => `${v.id} [${v.impact}] x${v.nodes.length}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" ; ")}`);
  check(`${label}: axe — no violations`, result.violations.length === 0, summary.join(" || "));
  return result;
};

(async () => {
  const server = remote ? null : await serve();
  const base = remote ? target.replace(/\/?$/, "/") : `http://127.0.0.1:${server.address().port}/`;
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new" });

  const open = async (slug, viewport) => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport(viewport);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(base + slug, { waitUntil: "load" });
    await sleep(250);
    return { page, ctx };
  };

  const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const DESK = { width: 1440, height: 900, deviceScaleFactor: 1 };

  for (const slug of pages) {
    const name = "/" + slug;

    // ---- axe, phone + desktop ----
    for (const [label, viewport] of [["phone", PHONE], ["desktop", DESK]]) {
      const { page, ctx } = await open(slug, viewport);
      // everything a reader can reveal is checked too
      await page.$$eval("details", (all) => all.forEach((d) => (d.open = true)));
      await runAxe(page, `${name} ${label}`);
      if (label === "phone") {
        await page.$eval(".menu-toggle", (b) => b.click());
        await sleep(450);
        await runAxe(page, `${name} phone, menu open`);
        const expanded = await page.$eval(".menu-toggle", (b) => b.getAttribute("aria-expanded"));
        await page.keyboard.press("Escape");
        await sleep(300);
        const closed = await page.evaluate(() => !document.body.classList.contains("menu-open"));
        check(`${name} phone: menu announces its state and closes with Escape`, expanded === "true" && closed, `expanded=${expanded} closed=${closed}`);
      }
      await ctx.close();
    }

    // ---- keyboard, desktop ----
    {
      const { page, ctx } = await open(slug, DESK);
      await page.keyboard.press("Tab");
      const first = await page.evaluate(() => ({ cls: document.activeElement.className, href: document.activeElement.getAttribute("href") }));
      check(`${name}: skip link is the first tab stop`, String(first.cls).includes("skip-link") && first.href === "#top", JSON.stringify(first));
      await page.keyboard.press("Enter");
      await sleep(200);
      const landed = await page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
      check(`${name}: skip link moves focus to the main content`, landed === "top", landed);

      // Walk the tab order: every stop must be visible and show a focus indicator
      const total = await page.$$eval('a[href], button, input, textarea, select, summary, [tabindex]:not([tabindex="-1"])', (n) => n.length);
      const seen = new Set();
      const bad = [];
      let stops = 0;
      for (let i = 0; i < Math.min(total + 5, 400); i++) {
        await page.keyboard.press("Tab");
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return null;
          const cs = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const key = el.tagName + "|" + (el.getAttribute("href") || el.id || el.name || el.textContent.trim().slice(0, 30)) + "|" + Math.round(rect.top + scrollY);
          const indicator = (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== "none") || cs.boxShadow !== "none";
          const visible = rect.width > 0 && rect.height > 0 && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0;
          return { key, indicator, visible, label: el.tagName + "." + String(el.className).slice(0, 30) + " " + el.textContent.trim().slice(0, 25) };
        });
        if (!info) break;
        if (seen.has(info.key)) break; // wrapped around
        seen.add(info.key);
        stops += 1;
        if (!info.indicator || !info.visible) bad.push(`${info.label} (indicator=${info.indicator}, visible=${info.visible})`);
      }
      check(`${name}: ${stops} tab stops, all visible with a focus indicator`, stops > 5 && bad.length === 0, bad.slice(0, 5).join(" | "));
      await ctx.close();
    }

    // ---- reflow at 320px and text-spacing overrides ----
    {
      const { page, ctx } = await open(slug, { width: 320, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const reflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: innerWidth }));
      check(`${name}: reflows at 320px without horizontal scrolling`, reflow.sw <= reflow.w, JSON.stringify(reflow));
      await page.addStyleTag({ content: "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }" });
      await sleep(200);
      const spaced = await page.evaluate(() => {
        const w = innerWidth;
        const clipped = [...document.querySelectorAll("main p, main li, main h1, main h2, main h3, main a, main td, main th, footer a")].filter((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || el.closest(".ticker, .journey-track, .hero-visual, .sr-only")) return false;
          return r.right > w + 1 || r.left < -1;
        });
        return { sw: document.documentElement.scrollWidth, w, clipped: clipped.slice(0, 4).map((el) => el.tagName + "." + String(el.className).slice(0, 25) + " " + el.textContent.trim().slice(0, 25)) };
      });
      check(`${name}: text-spacing overrides do not overflow or clip`, spaced.sw <= spaced.w && spaced.clipped.length === 0, JSON.stringify(spaced));
      await ctx.close();
    }
  }

  await browser.close();
  server?.close();
  console.log(`\n${checks - failures}/${checks} accessibility checks passed on ${pages.length} pages`);
  process.exit(failures ? 1 : 0);
})();
