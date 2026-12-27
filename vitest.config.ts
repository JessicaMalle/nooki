import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    coverage: {
      provider: 'v8',
      all: true,
      exclude: [
        'src/**/*.test.*',
        'src/**/__tests__/**',
        'src-tauri/**',
        'dist/**',
        'node_modules/**',
      ],
      reporter: ['text', 'html'],
    },
  },
});
