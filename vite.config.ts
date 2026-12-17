import { defineConfig, type Plugin } from 'vite';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * After a build, write the full list of built files into sw.js, with a version made from
 * their contents. An installed copy then has every file it needs to run with no
 * connection, and picks up a new version as soon as one is published.
 */
function precacheEverything(): Plugin {
  let outDir = 'dist';
  return {
    name: 'hail-mary-precache',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    writeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const f of readdirSync(dir)) {
          const p = join(dir, f);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(outDir, p).replace(/\\/g, '/'));
        }
      };
      walk(outDir);
      // the fonts' other alphabets and the older .woff copies are never needed here
      const list = files
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .filter((f) => !/-(cyrillic|cyrillic-ext|greek|greek-ext|vietnamese)-/.test(f) && !f.endsWith('.woff'))
        .sort();
      const hash = createHash('sha256');
      for (const f of list) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const swPath = join(outDir, 'sw.js');
      const sw = readFileSync(swPath, 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('[/*__PRECACHE__*/]', JSON.stringify(['./', ...list.map((f) => `./${f}`)]));
      writeFileSync(swPath, sw);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [precacheEverything()],
  // Bind to 127.0.0.1: Spotify only accepts loopback redirect URIs as 127.0.0.1, never "localhost".
  // One fixed address, so the Spotify redirect URI registered once always matches.
  server: { host: '127.0.0.1', port: 5179, strictPort: true },
  preview: { host: '127.0.0.1', port: 5179, strictPort: true },
  build: {
    outDir: 'dist',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
