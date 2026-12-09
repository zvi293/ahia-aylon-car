# ahia-cars.co.il

Static site for Ahia Aylon — personal used-car buying consultant. Hosted on Netlify; every push to `main` publishes `dist/` as-is (no build step on Netlify).

## Editing

| What | Where |
|---|---|
| Page content and meta (title, description, FAQ, sources) | `src/pages/*.html` — a JSON meta block followed by the page body |
| Header, footer, structured data, guide layout, sitemap, redirects, llms.txt | `build.mjs` |
| Styles and scripts | `source/styles.css`, `source/script.js` |
| Images | `dist/assets/NAME.webp` (+ optional `NAME-800.webp`); sizes are read from the files |
| Security headers | `dist/_headers` |

Never edit the generated files in `dist/` (`*.html`, `styles.css`, `script.js`, `sitemap.xml`, `_redirects`, `llms.txt`) by hand.

## Build

```bash
./build.sh
```

## Checks

```bash
cd qa && npm install && cd ..
node qa/func.cjs    # functional regression suite (homepage behaviour, form, menu)
node qa/a11y.cjs    # axe-core + keyboard + reflow + text spacing, every page
```

## URLs

Every page has one canonical, extensionless URL (`/about`, `/guides`, …). `dist/_redirects` 301-redirects the `.html` variants.
