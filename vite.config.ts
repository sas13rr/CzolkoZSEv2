import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // GitHub Pages serves the source tree directly. Vite copies public/ to the output root.
  plugins: [{
    name: 'static-pages-paths',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: html => html.replaceAll('./public/', '/'),
    },
  }],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR !== 'true',
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
