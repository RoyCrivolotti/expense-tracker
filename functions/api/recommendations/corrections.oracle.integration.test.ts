// @vitest-environment node
/**
 * Whatever mix of saves and corrections a person makes, single and bulk, what capture remembers is what the ledger as
 * it is now would teach: every vote is the vote of a row that is still there, as it reads now. The oracle rebuilds memory
 * from the saved payments and their rows; the suggestion each shop then gets must agree. Invented data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ANY_AMOUNT, merchantVotes } from '#src/domain/capture/merchants.ts'
import { suggestFor, type MerchantRow } from '#src/domain/capture/suggestion.ts'
import { foldTitle } from '#src/domain/capture/text.ts'
import { OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { correctionWorld, type CorrectionWorld } from '#functions/_shared/testing/correctionWorld.ts'

const SHOPS = ['Corner Bakery', 'Rideapp Trip', 'Appshop Bill']
const NAMES = ['Bread', 'Cake', 'Taxi', 'RideApp', 'StreamBox', 'CloudDrive']
const AMOUNTS = [340, 999, 1240, 199]

/** A small seeded generator, so a failure names the seed that made it. */
function random(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!
  const some = <T>(xs: readonly T[]): T[] => xs.filter(() => next() < 0.5)
  return { next, pick, some }
}

interface Voter {
  key: string
  amountCents: number
  description: string
  decidedAt: string
}

/** Memory rebuilt from the saved payments that voted and their rows as they are now. */
function oracle(w: CorrectionWorld): Voter[] {
  const rows = w.sqlite
    .prepare(
      `SELECT r.merchant_raw, r.decided_at, t.description, t.amount_cents, t.type, t.account_id, t.category_id
       FROM recommendations r JOIN transactions t ON t.owner = r.owner AND t.id = r.txn_id
       WHERE r.owner = ? AND r.state = 'submitted' AND EXISTS (SELECT 1 FROM capture_events e WHERE e.rec_id = r.id
         AND (e.outcome = 'added-as-is' OR e.outcome = 'linked' OR e.outcome LIKE 'edited:%'))`,
    )
    .all(OWNER) as Array<{
    merchant_raw: string
    decided_at: string
    description: string
    amount_cents: number
    type: string
    account_id: number
    category_id: number | null
  }>
  return rows.flatMap((r) =>
    merchantVotes(r.merchant_raw, {
      description: r.description,
      amountCents: r.amount_cents,
      type: r.type,
      accountId: r.account_id,
      categoryId: r.category_id,
    }).map((v) => ({ key: v.key, amountCents: v.amountCents, description: v.description, decidedAt: r.decided_at })),
  )
}

const tally = (votes: Array<{ key: string; amountCents: number; description: string; votes: number }>) => {
  const counted = new Map<string, number>()
  for (const v of votes) {
    const at = `${v.key} | ${v.amountCents} | ${v.description}`
    counted.set(at, (counted.get(at) ?? 0) + v.votes)
  }
  return Object.fromEntries([...counted].filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b)))
}

function oracleRows(voters: Voter[]): Map<string, MerchantRow[]> {
  const byRow = new Map<string, { key: string; row: MerchantRow }>()
  for (const v of voters) {
    const at = `${v.key}|${v.amountCents}|${v.description}`
    const held = byRow.get(at)
    if (held) {
      held.row.votes += 1
      if (v.decidedAt > held.row.lastSeen) held.row.lastSeen = v.decidedAt
    } else {
      byRow.set(at, {
        key: v.key,
        row: {
          amountCents: v.amountCents,
          description: v.description,
          categoryId: null,
          votes: 1,
          lastSeen: v.decidedAt,
        },
      })
    }
  }
  const byKey = new Map<string, MerchantRow[]>()
  for (const { key, row } of byRow.values()) byKey.set(key, [...(byKey.get(key) ?? []), row])
  return byKey
}

/**
 * Whether the leading name is ahead of every other at any price and at this one. A tie is broken by when each name was
 * last saved, and a vote taken back does not make its row look older, so only a clear lead is compared.
 */
const clearLead = (
  rows: readonly MerchantRow[],
  amountCents: number,
) => {
  const at = rows.filter((r) => r.amountCents === amountCents || r.amountCents === ANY_AMOUNT)
  const groups = new Map<string, number>()
  for (const r of at)
    groups.set(
      `${r.amountCents}|${foldTitle(r.description)}`,
      (groups.get(`${r.amountCents}|${foldTitle(r.description)}`) ?? 0) + r.votes,
    )
  const counts = (cents: number) =>
    [...groups]
      .filter(([g]) => g.startsWith(`${cents}|`))
      .map(([, n]) => n)
      .sort((a, b) => b - a)
  return [ANY_AMOUNT, amountCents].every((cents) => {
    const [first, second] = counts(cents)
    return first === undefined || second === undefined || first > second
  })
}

const fresh = () => {
  const sqlite = migratedDatabase()
  return correctionWorld(sqlite, sqliteD1(sqlite, newStats()))
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe.each([1, 2, 3, 4, 5, 6])('saves and corrections, seed %i', (seed) => {
  it('leave memory equal to what the ledger as it is now teaches, and the suggestions that follow from it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const w = await fresh()
    const r = random(seed)
    const saved: number[] = []
    let minute = 0
    const at = () => new Date(Date.UTC(2026, 9, 1, 8, minute++)).toISOString()
    const fields = () => ({
      description: r.pick(NAMES),
      amountCents: r.pick(AMOUNTS),
      categoryId: r.pick(w.categoryIds),
      accountId: r.pick(w.accountIds),
    })
    const alive = () =>
      saved.filter((id) => w.sqlite.prepare('SELECT 1 FROM transactions WHERE id = ?').get(id) !== undefined)
    for (let step = 0; step < 40; step++) {
      const roll = r.next()
      const rows = alive()
      if (saved.length < 14 && (roll < 0.4 || rows.length === 0)) {
        saved.push(await w.save(r.pick(SHOPS), fields(), at()))
      } else if (roll < 0.65) {
        const { description, amountCents, categoryId, accountId } = fields()
        const pairs: Array<[string, string | number]> = [
          ['description', description],
          ['amountCents', amountCents],
          ['categoryId', categoryId],
          ['accountId', accountId],
        ]
        const patch: Record<string, string | number> = Object.fromEntries(r.some(pairs))
        if (Object.keys(patch).length > 0) expect((await w.edit(r.pick(rows), patch)).status).toBe(200)
      } else if (roll < 0.72) {
        expect((await w.remove(r.pick(rows))).status).toBe(200)
      } else if (roll < 0.84) {
        const ids = r.some(rows)
        const patch = r.next() < 0.5 ? { description: r.pick(NAMES) } : { categoryId: r.pick(w.categoryIds) }
        if (ids.length > 0) expect((await w.bulkEdit(ids, patch)).status).toBe(200)
      } else if (roll < 0.94) {
        expect((await w.bulkEditFilter(r.pick(NAMES), { description: r.pick(NAMES) })).status).toBe(200)
      } else {
        const ids = r.some(rows)
        if (ids.length > 0) expect((await w.bulkRemove(ids)).status).toBe(200)
      }
    }

    const voters = oracle(w)
    expect(
      tally(
        w
          .memory()
          .map((m) => ({ key: m.key, amountCents: m.amount_cents, description: m.description, votes: m.votes })),
      ),
    ).toEqual(tally(voters.map((v) => ({ ...v, votes: 1 }))))

    const expected = oracleRows(voters)
    const held = new Map<string, MerchantRow[]>()
    for (const m of w.memory()) {
      const row = {
        amountCents: m.amount_cents,
        description: m.description,
        categoryId: m.category_id,
        votes: m.votes,
        lastSeen: m.last_seen,
      }
      held.set(m.key, [...(held.get(m.key) ?? []), row])
    }
    const input = (amountCents: number) => ({
      amountCents,
      accountId: null,
      suggestedType: null,
      slots: [],
      joined: [],
    })
    let compared = 0
    for (const [key, rows] of expected) {
      for (const cents of [...AMOUNTS, 777].filter((c) => clearLead(rows, c))) {
        const want = suggestFor(input(cents), null, rows)
        const got = suggestFor(input(cents), null, held.get(key) ?? [])
        const read = (s: typeof got) => ({
          key,
          cents,
          name: s.description,
          settled: s.settled,
          sightings: s.sightings,
        })
        expect(read(got)).toEqual(read(want))
        compared += 1
      }
    }
    expect(compared).toBeGreaterThan(0)
  })
})
