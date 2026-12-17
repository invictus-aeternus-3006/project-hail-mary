import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Bind to 127.0.0.1: Spotify only accepts loopback redirect URIs as 127.0.0.1, never "localhost".
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  build: {
    outDir: 'dist',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
