import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Cerebro often runs several jobs at high load; cap workers and give child
    // CLI/node processes 30s so the 5s default does not flake (os#192).
    ...(process.env.CI ? { maxWorkers: 2, testTimeout: 30_000 } : {}),
  },
});
