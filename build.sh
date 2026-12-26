set -e
E="npx esbuild --bundle --target=chrome120 --loader:.html=text --loader:.css=text --log-level=warning"
$E src/page.js --format=iife --outfile=dist/page.js
$E src/content.js --format=iife --outfile=dist/content.js
$E src/bg.js --format=iife --outfile=dist/bg.js
$E src/options.js --format=esm --outfile=dist/options.js
$E node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs --format=esm --minify --outfile=dist/map-worker.js
npx esbuild src/frame.css --bundle --minify --log-level=warning --outfile=dist/map.css
