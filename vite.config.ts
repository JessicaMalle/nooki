import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const host = process.env.TAURI_DEV_HOST;
const pkgVersion = JSON.parse(readFileSync('./package.json', 'utf8')).version;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          const nmIdx = normalized.lastIndexOf('/node_modules/');
          if (nmIdx === -1) return undefined;
          const rest = normalized.slice(nmIdx + '/node_modules/'.length);
          const parts = rest.split('/');
          const pkg = parts[0]?.startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : (parts[0] ?? '');

          if (pkg === 'mermaid' || pkg === 'cytoscape' || pkg.startsWith('d3-')) {
            return 'mermaid';
          }
          if (pkg.startsWith('@codemirror/') || pkg.startsWith('@lezer/')) {
            return 'codemirror';
          }
          if (pkg === 'highlight.js' || pkg === 'lowlight') {
            return 'highlight';
          }
          if (pkg.startsWith('@tiptap/') || pkg.startsWith('prosemirror-')) {
            return 'editor-engine';
          }
          if (pkg === 'marked' || pkg === 'dompurify') {
            return 'markdown';
          }
          if (pkg === 'react' || pkg === 'react-dom' || pkg === 'scheduler') {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 1424,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1425,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
