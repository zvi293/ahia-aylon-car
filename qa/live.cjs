// Console / CSP / failed-request / broken-image check against a deployed URL.
// Usage: node qa/live.cjs https://ahia-cars.co.il
const puppeteer = require("puppeteer-core"); const fs = require("fs"); const path = require("path");
const base = process.argv[2].replace(/\/?$/, "/");
const pages = fs.readdirSync(path.join(__dirname, "..", "dist")).filter((f) => f.endsWith(".html") && f !== "404.html").map((f) => (f === "index.html" ? "" : f.slice(0, -5)));
(async () => {
  const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new" });
  let bad = 0;
  for (const vp of [{ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, { width: 1440, height: 900 }]) {
    for (const slug of pages) {
      const page = await b.newPage(); const errs = [];
      page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errs.push(m.text().slice(0, 160)); });
      page.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
      page.on("requestfailed", (r) => errs.push("FAILED " + r.url()));
      page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
      await page.setViewport(vp);
      await page.goto(base + slug, { waitUntil: "networkidle0" });
      await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 700) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
      await new Promise((r) => setTimeout(r, 500));
      const info = await page.evaluate(() => ({ imgs: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc || i.src), sw: document.documentElement.scrollWidth, w: innerWidth, font: document.fonts.check('16px "Heebo"') }));
      if (errs.length || info.imgs.length || info.sw > info.w || !info.font) { bad++; console.log(`PROBLEM ${vp.width} /${slug}: ${errs.join(" | ")} brokenImgs=${info.imgs.join(",")} sw=${info.sw}/${info.w} font=${info.font}`); }
      await page.close();
    }
  }
  console.log(bad ? `${bad} page loads with problems` : `clean: ${pages.length} pages x 2 viewports — no console errors, CSP violations, failed requests, broken images or overflow`);
  await b.close();
})();
