import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', testMatch: 'browser.spec.js', workers: 1, fullyParallel: false, timeout: 90000,
  outputDir: '.ai_outputs/browser-results', reporter: [['list'], ['json', { outputFile: '.ai_outputs/browser-results/results.json' }]],
  use: { viewport: { width: 1440, height: 960 }, screenshot: 'only-on-failure', trace: 'retain-on-failure' }
});
