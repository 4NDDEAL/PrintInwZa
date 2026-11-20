import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // For GitHub Pages under a repo subpath, set VITE_BASE_PATH="/<repo-name>/"
  base: process.env.VITE_BASE_PATH || '/',
  define: {
    global: 'globalThis',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
