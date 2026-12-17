import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('test') },
  test: {
    globals: true,
    projects: [
      { extends: true, test: { name: 'design-tokens', root: 'packages/design-tokens', environment: 'node', include: ['test/**/*.test.ts'] } },
      { extends: true, test: { name: 'trial-worker', root: 'services/trial-worker', environment: 'node', include: ['test/**/*.test.js'] } },
      { extends: true, test: { name: 'core', root: 'packages/core', environment: 'node', include: ['test/**/*.test.ts'] } },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'mobile', root: 'apps/mobile', environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['./src/test/setup.ts'], css: false,
        },
      },
    ],
  },
});
