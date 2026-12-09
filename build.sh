#!/bin/sh
# Build the site into dist/:
#   1. pages, sitemap.xml, _redirects and llms.txt from src/ (build.mjs)
#   2. source/styles.css and source/script.js, minified
# Edit pages in src/pages, CSS/JS in source/ — never edit dist/ by hand.
set -e
cd "$(dirname "$0")"
node build.mjs
npx --yes esbuild source/styles.css --minify --outfile=dist/styles.css --allow-overwrite --log-level=warning
npx --yes esbuild source/script.js --minify --target=es2019 --outfile=dist/script.js --allow-overwrite --log-level=warning
echo "Done: dist/ rebuilt."
