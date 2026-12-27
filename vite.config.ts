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
      '@': path.resolve(__dirname, './src'),
    },
  },
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('mermaid') || id.includes('cytoscape') || id.includes('d3-')) {
            return 'mermaid';
          }
          if (id.includes('@codemirror') || id.includes('@lezer')) return 'codemirror';
          if (id.includes('highlight.js') || id.includes('lowlight')) return 'highlight';
          if (id.includes('@tiptap') || id.includes('prosemirror')) return 'editor-engine';
          if (id.includes('marked') || id.includes('dompurify')) return 'markdown';
          if (id.includes('react') || id.includes('scheduler')) return 'react-vendor';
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
