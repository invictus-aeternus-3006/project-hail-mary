import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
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
