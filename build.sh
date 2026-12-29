set -e
E="npx esbuild --bundle --target=chrome120 --loader:.html=text --loader:.css=text --log-level=warning"
$E src/page.js --format=iife --outfile=page.js
$E src/content.js --format=iife --outfile=content.js
$E src/bg.js --format=iife --outfile=bg.js
$E src/options.js --format=esm --outfile=options.js
$E src/speaker.js --format=esm --minify --alias:kokoro-js=./node_modules/kokoro-js/dist/kokoro.web.js --outfile=speaker.js
cp node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm .
$E node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs --format=esm --minify --outfile=map-worker.js
npx esbuild src/frame.css --bundle --minify --log-level=warning --outfile=map.css
