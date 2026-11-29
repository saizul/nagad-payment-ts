import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // RSA key generation in the fixtures takes a moment on slow CI runners.
    testTimeout: 20_000,
  },
});
