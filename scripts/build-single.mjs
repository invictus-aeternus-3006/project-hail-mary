// Packs the built app (dist/) into one HTML file you can send to anyone:
// share/Project Hail Mary.html. Scripts, styles, fonts and icons are all inside it.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';

const dist = 'dist';
const out = 'share';
let html = readFileSync(join(dist, 'index.html'), 'utf8');
const b64 = (p) => readFileSync(p).toString('base64');
const take = (re, what) => {
  const m = html.match(re);
  if (!m) throw new Error(`could not find the ${what} in dist/index.html`);
  return m;
};

// styles: keep Latin fonts only (woff2), embedded; drop other scripts' subsets and woff fallbacks
const [cssTag, cssHref] = take(/<link rel="stylesheet"[^>]*href="\.\/([^"]+\.css)"[^>]*>/, 'stylesheet');
let css = readFileSync(join(dist, cssHref), 'utf8');
const assetDir = join(dist, 'assets');
css = css.replace(/@font-face\{[^}]*\}/g, (block) => {
  const woff2 = block.match(/url\(\.\/([^)]+\.woff2)\)/);
  if (!woff2 || /cyrillic|greek|vietnamese/.test(woff2[1])) return '';
  const data = `url(data:font/woff2;base64,${b64(join(assetDir, woff2[1]))}) format("woff2")`;
  return block.replace(/src:[^;}]*/, `src:${data}`);
});
if (/url\(\.\//.test(css)) throw new Error('a stylesheet file reference was left unembedded');

// script: inline as a module; '</script' inside it must not end the tag early
const [jsTag, jsSrc] = take(/<script type="module"[^>]*src="\.\/([^"]+\.js)"[^>]*><\/script>/, 'script');
const js = readFileSync(join(dist, jsSrc), 'utf8').replace(/<\/script/gi, '<\\/script');

html = html
  .replace(cssTag, () => `<style>${css}</style>`)
  .replace(jsTag, () => `<script type="module">${js}</script>`)
  .replace(/<link rel="manifest"[^>]*>\s*/, '')
  .replace(/(<link rel="icon" href=")\.\/icons\/([^"]+)(")/, (_, a, f, c) => `${a}data:image/png;base64,${b64(join(dist, 'icons', f))}${c}`)
  .replace(/(<link rel="apple-touch-icon" href=")\.\/icons\/([^"]+)(")/, (_, a, f, c) => `${a}data:image/png;base64,${b64(join(dist, 'icons', f))}${c}`);

const left = html.match(/(?:src|href)="\.\/[^"]+"/g);
if (left) throw new Error(`still pointing at separate files: ${left.join(', ')}`);

if (!existsSync(out)) mkdirSync(out);
const file = join(out, 'Project Hail Mary.html');
writeFileSync(file, html);
console.log(`${basename(file)}: ${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB, everything inside`);
