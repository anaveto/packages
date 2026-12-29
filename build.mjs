// Bundles the engine into one file, so that a cold start reads one file and not thousands,
// and writes the hashes of the page's own script and style into its Content-Security-Policy, and the page's version, by which an open tab sees that there is a newer one.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

await build({
  entryPoints: ['engine.mjs'], outfile: 'dist/engine.mjs', bundle: true, minify: true, legalComments: 'none',
  platform: 'node', format: 'esm', target: 'node24', logLevel: 'warning',
  external: ['playwright-core', 'sharp', 'onnxruntime-web'],
  banner: { js: "import{createRequire as createRequireOfBundle}from'node:module';const require=createRequireOfBundle(import.meta.url);" },
});

// The engine opens these beside its own module: without them every history whose place is looked up is lost.
for (const file of ['places.tsv.br', 'pincodes.json', 'zipcodes.json']) copyFileSync(`node_modules/universal-parcel-scraper/dist/places/${file}`, `dist/${file}`);

const page = readFileSync('index.html', 'utf8');
const hash = tag => `'sha256-${createHash('sha256').update(page.match(new RegExp(`<${tag}>([^]*?)</${tag}>`))[1]).digest('base64')}'`;
const version = v => s => s.replace(/(<meta name="version" content=")\w*/, '$1' + v), blank = version('')(page.replace(/script-src [^;]*; style-src [^;]*;/, `script-src ${hash('script')}; style-src ${hash('style')};`));
const written = version(createHash('sha256').update(blank).digest('hex').slice(0, 12))(blank);
if (written !== page) writeFileSync('index.html', written);

// What a host's file server gives out: the page and the script for shops' orders.
mkdirSync('site', { recursive: true });
writeFileSync('site/index.html', written);
copyFileSync('shops.user.js', 'site/shops.user.js');
