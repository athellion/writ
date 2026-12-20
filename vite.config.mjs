import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  base: './',
  plugins: [svelte()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
    // two pages: the window's (index.html) and the one PDFs are printed from (print.html)
    rollupOptions: { input: { main: 'index.html', print: 'print.html' } },
  },
});
