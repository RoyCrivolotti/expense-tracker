/**
 * On D1, `meta.changes` is every row a statement and its triggers changed, so a statement on `transactions` reports
 * about three rows for each one it touches once the rollup triggers exist (docs/decisions/ledger-rollup.md). A count
 * that reaches a client or a decision must be read (a `COUNT(*)` in the same batch, or `RETURNING`), and never taken
 * from `meta.changes`. This lists every use there is, with why it is safe: it asks only whether any row changed, or
 * the statement is on a table no trigger writes through. A new use fails here until it is listed with its reason.
 */
import { describe, expect, it } from 'vitest'

const sources = import.meta.glob<string>(
  [
    '/functions/**/*.{ts,mjs}',
    '!/functions/**/*.test.ts',
    '!/functions/_shared/testing/**',
    '/scripts/**/*.{ts,mjs}',
    '!/scripts/**/*.test.ts',
    '/workers/**/*.ts',
    '!/workers/**/*.test.ts',
    '/src/**/*.{ts,tsx}',
    '!/src/**/*.test.{ts,tsx}',
  ],
  { query: '?raw', import: 'default', eager: true },
)

/** The uses of `meta.changes` per file, and why each is safe. */
const LISTED: Record<string, { uses: number; why: string }> = {
  '/functions/_shared/access/accessDb.ts': { uses: 1, why: 'access tables, tested for > 0' },
  '/functions/_shared/access/accessGroupsDb.ts': { uses: 1, why: 'access tables, tested for > 0' },
  '/functions/_shared/adapters/d1CaptureCardBills.ts': {
    uses: 2,
    why: 'recommendations carry no trigger; tested for > 0 to say the guarded decide or mark took effect',
  },
  '/functions/_shared/adapters/d1CaptureCards.ts': {
    uses: 2,
    why: 'capture_cards carries no trigger; tested for > 0 to say a link was saved or removed',
  },
  '/functions/_shared/adapters/d1CaptureSameAnswers.ts': {
    uses: 1,
    why: 'capture_same_answers carries no trigger; tested for > 0 to say the guarded answer was written',
  },
  '/functions/_shared/adapters/d1CaptureSupport.ts': {
    uses: 1,
    why: 'capture tables carry no trigger; tested for > 0 to say a guarded write took effect',
  },
  '/functions/_shared/adapters/d1CaptureWrites.ts': {
    uses: 2,
    why: 'capture tables carry no trigger; tested for > 0 to say a guarded write took effect',
  },
  '/functions/_shared/captureSweep.ts': {
    uses: 1,
    why: 'capture tables carry no trigger; counts for a log line, and tested against the most a run may change',
  },
  '/functions/_shared/dbAccounts.ts': { uses: 2, why: 'a deleted account, tested for 0 to answer 404' },
  '/functions/_shared/dbBulkEdit.ts': { uses: 1, why: 'label links inserted: transaction_labels has no trigger' },
  '/functions/_shared/dbCategories.ts': { uses: 2, why: 'a deleted category, tested for 0 to answer 404' },
  '/functions/_shared/dbInstallments.ts': { uses: 1, why: 'the plan delete, tested for 0 to answer 404' },
  '/functions/_shared/dbLabels.ts': { uses: 1, why: 'label links deleted: transaction_labels has no trigger' },
  '/functions/_shared/dbScenarios.ts': { uses: 1, why: 'a deleted scenario, tested for 0 to answer 404' },
  '/functions/_shared/dbWealth.ts': { uses: 1, why: 'wealth rows, tested for 0 to answer 404' },
  '/functions/_shared/dbWealthCheckins.ts': { uses: 1, why: 'wealth rows, tested for 0 to answer 404' },
  '/functions/_shared/descriptionNormBackfill.ts': {
    uses: 1,
    why: 'sets description_norm only, which no trigger watches',
  },
  '/functions/_shared/endedSignIns.ts': {
    uses: 1,
    why: 'the tables it clears carry no trigger; counts for a log line, and tested against the most a run may change',
  },
  '/functions/_shared/entitlement/writeAppleAnswer.ts': {
    uses: 1,
    why: 'apple_subscriptions carries no trigger; tested for > 0 to say the newer answer was stored',
  },
  '/scripts/scaling/cleanup.ts': { uses: 1, why: 'a chunk delete tested for 0 to end the loop' },
  '/scripts/scaling/transport.ts': { uses: 2, why: 'passes the reply through' },
}

const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('every use of meta.changes', () => {
  it('is listed with the reason it cannot be inflated by a trigger', () => {
    const found: Record<string, number> = {}
    for (const [file, text] of Object.entries(sources)) {
      const uses = withoutComments(text).match(/meta\??\.changes/g)?.length ?? 0
      if (uses > 0) found[file] = uses
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(LISTED).map(([file, { uses }]) => [file, uses])))
  })

  it('names a reason for each', () => {
    for (const [file, { why }] of Object.entries(LISTED)) expect(why.length, file).toBeGreaterThan(10)
  })
})
