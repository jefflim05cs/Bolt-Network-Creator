/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the built app works from any folder or static host.
  base: './',
  test: {
    // core/ and app/ tests run in plain Node; ui/ tests opt into jsdom per file.
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
