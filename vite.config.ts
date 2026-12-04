import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    // The two heaviest search tests take ~2 s alone and exceed the 5 s default when the whole suite runs in parallel.
    testTimeout: 20_000,
  },
});
