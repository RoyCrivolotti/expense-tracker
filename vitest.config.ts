import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import DurationSequencer from './scripts/testSequencer.mjs'
import { testStylesheets } from './scripts/vitestStylesheets.mjs'

// scripts/ is included so the migration-safety test can run. Those files stay out
// of `coverage.include` below — they are build/ops tooling, not shipped code.
const NODE_TESTS = [
  'src/domain/**/*.test.{ts,tsx}',
  'src/data/**/*.test.{ts,tsx}',
  'src/testing/**/*.test.{ts,tsx}',
  'src/sw/**/*.test.{ts,tsx}',
  'functions/**/*.test.ts',
  'workers/**/*.test.ts',
  'scripts/**/*.test.ts',
]

export default defineConfig({
  // Screen tests load only the style rules that decide what is shown; a file asks for the full
  // sheets with `// @test-stylesheets full`. See scripts/vitestStylesheets.mjs.
  plugins: [react(), testStylesheets()],
  resolve: {
    alias: {
      // VitePWA is not loaded here, so its virtual module has to come from somewhere.
      'virtual:pwa-register/react': path.resolve(import.meta.dirname, 'src/test/pwaRegisterStub.ts'),
    },
  },
  test: {
    globals: true,
    // Tests here check what a screen does, not how fast. A GitHub runner has run single tests
    // five to nine times slower than a laptop, which took ordinary tests past the 5 s default.
    // A test that hangs now reports "Test timed out in 15000ms" after 15 s.
    testTimeout: 15_000,
    // stylesheets.ts first: it decides which stylesheets the file gets before anything imports CSS.
    setupFiles: ['./src/test/stylesheets.ts', './src/test/setup.ts'],
    css: true,
    // Deals files between CI's `--shard` jobs by recorded duration rather than by count.
    sequence: { sequencer: DurationSequencer },
    // Tests that never touch the DOM run in node: building a jsdom environment costs about
    // 0.2s per test file. A file in node that starts needing `document` fails with "document
    // is not defined"; opt it back in with `// @vitest-environment jsdom` on its first line.
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: NODE_TESTS,
          exclude: ['functions/domain/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['functions/domain/**', ...NODE_TESTS],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // `include` alone makes every matching file count even if no test ever
      // imports it — untested files show as 0% instead of vanishing from the
      // denominator, which would otherwise inflate the %.
      // workers/ was absent, so a change touching only the backup cron escaped the
      // diff-coverage gate entirely — the one piece of code nobody watches run.
      include: ['src/**/*.{ts,tsx}', 'functions/**/*.ts', 'workers/**/*.ts'],
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/*.d.ts',
        'src/main.tsx',
        // The service worker's entry, wiring only: the built worker is run by scripts/check-service-worker.mjs on
        // every verify and installed in a browser by verify-offline-start.mjs.
        'src/sw/sw.ts',
        'src/vite-env.d.ts',
        // Dev-only tooling for capturing docs screenshots, not app logic.
        'src/data/docsCapture*.ts',
        // The vitest setup and its stubs: harness, not anything that ships. Counted
        // as source until now, which made a stub whose only job is to make an import
        // resolve look like untested application code.
        'src/test/**',
        'functions/domain/**',
      ],
      reporter: ['text', 'lcov', 'json-summary'],
      thresholds: {
        // Floor, not a target: this only guards against the overall number regressing.
        // New and changed code is held to a far higher bar by the diff-coverage check in
        // CI (scripts/check-diff-coverage.mjs), not by this. See docs/TESTING.md.
        //
        // Loose on purpose: 7 to 8 points under the measured figure, so these catch the loss of a
        // large share of the tests and not a slow slide. Diff coverage is what keeps new code tested.
        // Raise them if the global number should be held more tightly.
        // Measured 2026-10-23: 95.6 / 90.8 / 94.9 / 97.0
        statements: 88,
        branches: 83,
        functions: 87,
        lines: 90,
      },
    },
  },
})
