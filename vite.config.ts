import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // MathJax reads its version from this constant and otherwise falls back to eval.
  define: { PACKAGE_VERSION: JSON.stringify('3.2.1') },
  server: { port: 5173 },
  preview: { port: 8787 },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1500,
  },
  test: {
    alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }],
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 60_000,
  },
});
