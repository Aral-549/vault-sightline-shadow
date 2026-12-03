import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/golden/**/*.test.ts'],
    passWithNoTests: true,
    environment: 'node',
  },
});
