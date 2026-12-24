// @vitest-environment node
/**
 * The two ways a person who pays can look like a person who does not, and must never be removed for it.
 *
 * Paying under another sign-in's tag: Ana's subscription is Ana's row. Ben, the same Apple account under another Keel
 * sign-in, changes its plan, so Apple's later purchases carry Ben's tag. The card fails past its grace period and then
 * recovers. Apple's answer about Ana's row is now about a purchase Ben's claim would move, so it is left for Ben
 * (`recheckWithApple`), and Ana's row stays in billing retry while the Apple account pays: her clock runs on.
 *
 * Paid, never claimed: a tag is made when somebody taps Subscribe, and a purchase that never reached Keel cannot be
 * found from it. Such a person has no subscription row and looks like somebody who never subscribed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { createSweepWorld, DAY, iso, type SweepWorld } from '#functions/_shared/testing/sweepWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'

/** 23:59:59.999 UTC on the last day of a month, so a day either side crosses both a date and a month. */
const NOW = Date.UTC(2027, 4, 31, 23, 59, 59, 999)
const ID = '2000000000000001'
const RENEWAL = '2000000000000002'

let w: SweepWorld

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  const sqlite = migratedDatabase()
  w = createSweepWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, NOW)
})

interface Paying {
  /** When Ana's grace period ended: her clock starts there. */
  graceEnded: number
  /** When the card recovered and Apple renewed, under Ben's tag. */
  recovered: number
  /** Ana claimed her first purchase, which gave her a tag. */
  anaTagged: boolean
  /** Ana's row as stored: auto-renew on, or turned off before Ben's change turned it on again at Apple. */
  autoRenew: 0 | 1
}

/** Ana, holding a row in billing retry, while Apple says the subscription is active again under Ben's tag. */
function anaPaysUnderBensTag({ graceEnded, recovered, anaTagged, autoRenew }: Paying) {
  const ana = w.person({ clock: graceEnded, created: graceEnded - 60 * DAY })
  const ben = w.person({ clock: NOW - 10 * DAY, created: NOW - 10 * DAY })
  if (anaTagged) w.tag(ana)
  w.row(ana, {
    id: ID,
    status: 3,
    autoRenew,
    expires: graceEnded - 16 * DAY,
    grace: graceEnded,
    checked: graceEnded,
  })
  w.s.apple.addPurchase({
    originalTransactionId: ID,
    transactionId: RENEWAL,
    appAccountToken: w.tag(ben),
    purchaseDate: recovered,
    expiresDate: NOW + 20 * DAY,
  })
  return { ana, ben }
}

const CASES: Paying[] = []
for (const daysAgo of [91, 120, 400]) {
  for (const recoveredAfter of [3_600_000, 5 * DAY, 60 * DAY]) {
    for (const anaTagged of [true, false]) {
      for (const autoRenew of [1, 0] as const) {
        const graceEnded = NOW - daysAgo * DAY
        CASES.push({ graceEnded, recovered: Math.min(graceEnded + recoveredAfter, NOW - DAY), anaTagged, autoRenew })
      }
    }
  }
}

describe('paying under another sign-in’s tag', () => {
  it('reproduced: Apple says she pays, and her 90 days have run out all the same', async () => {
    const { ana } = anaPaysUnderBensTag({
      graceEnded: NOW - 91 * DAY,
      recovered: NOW - 80 * DAY,
      anaTagged: true,
      autoRenew: 1,
    })
    const { token } = { token: await w.s.signIn(ana) }
    expect((await w.s.call('refresh', token)).status).toBe(200)
    const apple = await w.s.apple.getAllSubscriptionStatuses(ID)
    expect(apple.groups[0]?.lastTransactions[0]?.status).toBe(1)
    const entitlement = await getEntitlement(w.s.env.DB, ana, w.s.now)
    expect(entitlement).toMatchObject({ entitled: false, state: 'billing_retry' })
    expect(entitlement.removeAfter! <= iso(NOW)).toBe(true)
    expect(w.s.rows()[0]).toMatchObject({ user_id: ana, status: 3 })
  })

  it.each(CASES)(
    'she is never removed: grace ended $graceEnded, recovered $recovered, tag $anaTagged, $autoRenew',
    async (c) => {
      const { ana, ben } = anaPaysUnderBensTag(c)
      const report = await w.run()
      expect(w.exists(ana)).toBe(true)
      expect(w.lineOf(report, ana)?.outcome).toBe('kept')
      expect(w.lineOf(report, ana)?.why).toMatch(/another sign-in/)
      // Nothing was stored for her: Apple's answer is Ben's to claim.
      expect(w.s.rows()[0]).toMatchObject({ user_id: ana, status: 3 })
      expect(w.exists(ben)).toBe(true)
    },
  )

  it('Apple still retries her own card 90 days after her grace ended: kept, since Apple may still charge her', async () => {
    const ana = w.person({ clock: NOW - 91 * DAY })
    w.row(ana, { id: ID, status: 3, autoRenew: 1, expires: NOW - 107 * DAY, grace: NOW - 91 * DAY })
    w.s.apple.addPurchase(
      { originalTransactionId: ID, purchaseDate: NOW - 137 * DAY, expiresDate: NOW - 107 * DAY },
      3,
      { gracePeriodExpiresDate: NOW - 91 * DAY, isInBillingRetryPeriod: true },
    )
    const report = await w.run()
    expect(w.exists(ana)).toBe(true)
    expect(w.lineOf(report, ana)).toMatchObject({ outcome: 'kept', why: 'Apple may still charge them' })
  })

  it('Ben claims at last and the row moves to him: Ana, with no row and a tag, is held, not removed', async () => {
    const { ana, ben } = anaPaysUnderBensTag({
      graceEnded: NOW - 100 * DAY,
      recovered: NOW - 70 * DAY,
      anaTagged: true,
      autoRenew: 1,
    })
    const response = await w.s.claim(await w.s.signIn(ben), RENEWAL)
    expect(response.status).toBe(200)
    expect(w.s.holderOf(ID)).toBe(ben)
    const report = await w.run()
    expect(w.exists(ana)).toBe(true)
    expect(w.lineOf(report, ana)?.outcome).toBe('held')
  })
})

describe('paid and never claimed', () => {
  it.each([91, 200, 1000])('a tag and no subscription, %i days without access: held and listed', async (days) => {
    const person = w.person({ clock: NOW - days * DAY })
    w.tag(person)
    for (const removing of [false, true]) {
      const report = await w.run({ removing })
      expect(w.exists(person)).toBe(true)
      expect(w.lineOf(report, person)).toMatchObject({ outcome: 'held', tags: 1, subscriptions: { production: 0 } })
    }
  })

  it('the same person with no tag never opened the purchase sheet, and is removed', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    const report = await w.run()
    expect(w.lineOf(report, person)?.outcome).toBe('removed')
    expect(w.exists(person)).toBe(false)
  })

  it('a tag made between the sweep’s read and its batch undoes the batch', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    const db = w.s.env.DB
    const batch = db.batch.bind(db)
    let first = true
    db.batch = async (statements) => {
      if (first && statements.length > 3) {
        first = false
        w.tag(person)
      }
      return batch(statements)
    }
    const report = await w.run()
    expect(w.exists(person)).toBe(true)
    expect(w.lineOf(report, person)?.outcome).toBe('kept')
    expect(w.lineOf(report, person)?.why).toBe('changed while deciding')
  })
})

/**
 * Still open, and why removal stays switched off (docs/SUBSCRIPTIONS.md, "Before removal is switched on"): somebody
 * whose subscription lapsed pays again from another Apple account, which Apple gives a new subscription, and the
 * purchase never reaches Keel. The sweep asks only about the row it holds, and Apple truly says that one ended. These
 * cases state what happens today; the line marked read first is how the operator finds them in the report.
 */
describe('paid again from another Apple account, never claimed', () => {
  const NEW_ID = '2000000000000303'

  function paidAgain(days: number) {
    const person = w.person({ clock: NOW - days * DAY })
    const tag = w.tag(person)
    w.row(person, { id: ID, status: 2, expires: NOW - days * DAY, checked: NOW - 3 * DAY })
    w.s.apple.addPurchase(
      { originalTransactionId: ID, purchaseDate: NOW - (days + 30) * DAY, expiresDate: NOW - days * DAY },
      2,
    )
    w.s.apple.addPurchase({
      originalTransactionId: NEW_ID,
      appAccountToken: tag,
      purchaseDate: NOW - 11 * DAY,
      expiresDate: NOW + 19 * DAY,
    })
    return person
  }

  it.each([91, 180])('%i days: with the switch off, would be removed and marked read first', async (days) => {
    const person = paidAgain(days)
    const report = await w.run({ removing: false })
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'would-remove',
      readFirst: true,
      subscriptions: { production: 1, sandbox: 0 },
      tags: 1,
    })
  })

  it('with the switch on, today it is removed', async () => {
    const person = paidAgain(120)
    const report = await w.run()
    expect(w.lineOf(report, person)).toMatchObject({ outcome: 'removed', readFirst: true })
    expect(w.exists(person)).toBe(false)
  })

  it('somebody who never subscribed or opened the purchase sheet is not marked', async () => {
    const person = w.person({ clock: NOW - 120 * DAY })
    const report = await w.run({ removing: false })
    expect(w.lineOf(report, person)).toMatchObject({ outcome: 'would-remove', readFirst: false })
  })

  it('a subscription that lapsed with no tag is marked: a row is enough', async () => {
    const person = w.person({ clock: NOW - 120 * DAY })
    w.row(person, { id: ID, environment: 'Sandbox', status: 2, expires: NOW - 120 * DAY })
    const report = await w.run({ removing: false })
    expect(w.lineOf(report, person)).toMatchObject({ outcome: 'would-remove', readFirst: true, tags: 0 })
  })
})

describe('Apple’s answer must be stored tonight', () => {
  it('a row that holds an answer signed later than Apple’s keeps them, whatever the answer says', async () => {
    const person = w.person({ clock: NOW - 100 * DAY })
    w.row(person, { id: ID, status: 2, expires: NOW - 100 * DAY, checked: NOW - 2 * DAY })
    // Signed after the night's answer: Apple's answer is not newer, so it is not stored ('already-newer').
    w.sqlite
      .prepare('UPDATE apple_subscriptions SET apple_signed_at = ? WHERE original_transaction_id = ?')
      .run(iso(NOW + DAY), ID)
    w.s.apple.addPurchase({ originalTransactionId: ID, purchaseDate: NOW - 130 * DAY, expiresDate: NOW - 100 * DAY }, 2)
    const report = await w.run()
    expect(w.exists(person)).toBe(true)
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'kept',
      why: 'Apple’s answer about them was not stored tonight',
    })
  })
})
