import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    // Cerebro often runs several jobs at high load; cap workers so 5s-class tests stay deterministic.
    ...(process.env.CI ? { maxWorkers: 2 } : {}),
  },
});
