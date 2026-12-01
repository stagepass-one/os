import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    // Cerebro often runs several jobs at high load; cap workers and give jsdom
    // dynamic-import suites 30s so the 5s default does not flake (os#192).
    ...(process.env.CI ? { maxWorkers: 2, testTimeout: 30_000 } : {}),
  },
});
