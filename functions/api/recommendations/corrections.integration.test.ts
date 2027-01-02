// @vitest-environment node
/**
 * A correction un-teaches capture: editing or deleting a row a saved payment made moves the votes that payment cast,
 * through every route that edits or deletes rows, and what the list suggests next follows. Invented data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANY_AMOUNT, MAX_CAPTURE_MERCHANTS } from '#src/domain/capture/merchants.ts'
import { OTHER, OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import { onRequestPost as postPlanOfPayment } from '#functions/api/expenses/transactions/[id]/plan.ts'
import { correctionWorld, type CorrectionWorld } from '#functions/_shared/testing/correctionWorld.ts'

let w: CorrectionWorld
let food: number
let gifts: number
let transport: number

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  w = await fresh()
  ;[food, gifts, transport] = w.categoryIds as [number, number, number]
})

const fresh = () => {
  const sqlite = migratedDatabase()
  return correctionWorld(sqlite, sqliteD1(sqlite, newStats()))
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Votes per row, as `description@price` (`any` for every price). */
const votes = (key: string) =>
  Object.fromEntries(
    w
      .memory()
      .filter((r) => r.key === key)
      .map((r) => [`${r.description}@${r.amount_cents === ANY_AMOUNT ? 'any' : r.amount_cents}`, r.votes]),
  )

const categoryOf = (
  key: string,
  description: string,
) =>
  w.memory().find((r) => r.key === key && r.description === description && r.amount_cents === ANY_AMOUNT)?.category_id

const ok = async (response: Promise<Response>) => expect((await response).status).toBe(200)

describe('a single edit', () => {
  it('moves the vote of a rename, and the next payment at that price arrives under the new name for a look', async () => {
    await w.save(
      'Appshop Bill',
      { description: 'StreamBox', amountCents: 999, categoryId: food },
      '2026-10-03T10:00:00Z',
    )
    await w.save(
      'Appshop Bill',
      { description: 'StreamBox', amountCents: 999, categoryId: food },
      '2026-11-03T10:00:00Z',
    )
    const wrong = await w.save('Appshop Bill', { description: 'StreamBox', amountCents: 199 }, '2026-11-12T10:00:00Z')
    expect(await w.suggestionFor('Appshop Bill', 199)).toMatchObject({ description: 'StreamBox' })

    await ok(w.edit(wrong, { description: 'CloudDrive' }))

    expect(votes('appshop bill')).toEqual({
      'StreamBox@any': 2,
      'StreamBox@999': 2,
      'CloudDrive@any': 1,
      'CloudDrive@199': 1,
    })
    expect(await w.suggestionFor('Appshop Bill', 199)).toMatchObject({ description: 'CloudDrive', settled: false })
    expect(await w.suggestionFor('Appshop Bill', 999)).toMatchObject({ description: 'StreamBox', settled: true })
  })

  it('moves only the price vote when the amount is corrected', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')

    await ok(w.edit(id, { amountCents: 430 }))

    expect(votes('corner bakery')).toEqual({ 'Bread@any': 1, 'Bread@430': 1 })
  })

  it('moves the votes when the payment is put on a plan, as the same edit without one does', async () => {
    const save = (
      day: string,
      amountCents: number,
    ) => w.save('Corner Sofas', { description: 'Sofa', amountCents, categoryId: food }, `2026-10-${day}T10:00:00Z`)
    await save('01', 340)
    const [planned, edited] = [await save('02', 9_000), await save('03', 9_000)]
    const change = { description: 'Blue sofa', amountCents: 3_000, categoryId: gifts }
    const plan = {
      description: 'Blue sofa',
      totalCount: 3,
      amountCents: 3_000,
      accountId: w.accountIds[0],
      categoryId: gifts,
      type: 'expense',
      anchorBudgetMonth: '2026-11',
      startInstallmentIndex: 1,
      active: true,
    }

    const params = { id: String(planned) }
    const body = { payment: change, plan, seenPlanId: null }
    const headers = { [REQUEST_KEY_HEADER]: 'one-press-of-save' }
    for (let i = 0; i < 3; i += 1) {
      expect((await w.world.call(postPlanOfPayment, { method: 'POST', params, body, headers })).status).toBe(201)
    }
    expect(votes('corner sofas')).toEqual({
      'Sofa@any': 2,
      'Sofa@340': 1,
      'Sofa@9000': 1,
      'Blue sofa@any': 1,
      'Blue sofa@3000': 1,
    })
    await ok(w.edit(edited, change))
    expect(votes('corner sofas')).toEqual({
      'Sofa@any': 1,
      'Sofa@340': 1,
      'Blue sofa@any': 2,
      'Blue sofa@3000': 2,
    })
    expect(categoryOf('corner sofas', 'Blue sofa')).toBe(gifts)
  })

  it('gives the corrected category to the name when no later payment was saved under it', async () => {
    const first = await w.save(
      'Corner Bakery',
      { description: 'Bread', amountCents: 340, categoryId: food },
      '2026-10-01T10:00:00Z',
    )
    const last = await w.save(
      'Corner Bakery',
      { description: 'Bread', amountCents: 520, categoryId: food },
      '2026-10-08T10:00:00Z',
    )

    // The older one corrected: the name keeps what it was last saved with.
    await ok(w.edit(first, { categoryId: gifts }))
    expect(categoryOf('corner bakery', 'Bread')).toBe(food)
    expect(votes('corner bakery')).toEqual({ 'Bread@any': 2, 'Bread@340': 1, 'Bread@520': 1 })

    // The latest corrected: the name and its price follow.
    await ok(w.edit(last, { categoryId: transport }))
    expect(categoryOf('corner bakery', 'Bread')).toBe(transport)
    expect(await w.suggestionFor('Corner Bakery', 520)).toMatchObject({ description: 'Bread', categoryId: transport })
  })

  it('takes the votes back when the row is deleted, once however often the delete is repeated', async () => {
    await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-02T10:00:00Z')

    await ok(w.remove(id))
    await ok(w.remove(id))

    expect(votes('corner bakery')).toEqual({ 'Bread@any': 1, 'Bread@340': 1 })
  })

  it('ends where it started when a name is corrected and then put back', async () => {
    await w.save('Corner Bakery', { description: 'Bread', amountCents: 340, categoryId: food }, '2026-10-01T10:00:00Z')
    const id = await w.save(
      'Corner Bakery',
      { description: 'Bread', amountCents: 340, categoryId: food },
      '2026-10-02T10:00:00Z',
    )
    const before = w.memory()

    await ok(w.edit(id, { description: 'Cake', categoryId: gifts }))
    await ok(w.edit(id, { description: 'Bread', categoryId: food }))

    expect(w.memory()).toEqual(before)
  })

  it('moves one vote of a shop learned from many payments, which still suggests what most of them say', async () => {
    for (let day = 1; day <= 5; day++) {
      await w.save(
        'Supermart Norte',
        { description: 'SuperMart', amountCents: 2000 + day },
        `2026-10-0${day}T10:00:00Z`,
      )
    }
    const gift = await w.save(
      'Supermart Norte',
      { description: 'SuperMart', amountCents: 2340 },
      '2026-10-09T10:00:00Z',
    )

    await ok(w.edit(gift, { description: 'Birthday cake', categoryId: gifts }))

    expect(votes('supermart norte')).toMatchObject({
      'SuperMart@any': 5,
      'Birthday cake@any': 1,
      'Birthday cake@2340': 1,
    })
    expect(await w.suggestionFor('Supermart Norte', 1875)).toMatchObject({ description: 'SuperMart', settled: true })
    expect(await w.suggestionFor('Supermart Norte', 2340)).toMatchObject({
      description: 'Birthday cake',
      settled: false,
    })
  })

  it('moves the vote of a payment linked to a row typed by hand', async () => {
    const typed = await w.typed({ description: 'Ride home', amountCents: 1240 })
    await w.link('Rideapp Trip', typed, '2026-10-01T10:00:00Z')

    await ok(w.edit(typed, { description: 'RideApp' }))

    expect(votes('rideapp trip')).toEqual({ 'RideApp@any': 1, 'RideApp@1240': 1 })
  })

  it('un-teaches once a payment that a balance notice joined on arrival', async () => {
    const first = await w.phone.push('Has pagado 12,40 EUR en Rideapp Trip con tu tarjeta *4321')
    const second = await w.phone.push('Movimiento de 12,40 EUR en tu cuenta', 'Aviso de saldo')
    // Joined: it made no payment of its own.
    expect(second).toBeNull()
    expect(w.sqlite.prepare('SELECT COUNT(*) AS n FROM capture_events WHERE rec_id = ?').get(first)).toEqual({ n: 2 })
    const id = await w.submitPayment(first!, { description: 'Taxi', amountCents: 1240 }, '2026-10-01T10:00:00Z')

    await ok(w.edit(id, { description: 'RideApp' }))

    expect(votes('rideapp trip')).toEqual({ 'RideApp@any': 1, 'RideApp@1240': 1 })
  })
})

describe('what is left alone', () => {
  it('a row typed by hand and never linked', async () => {
    await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const typed = await w.typed({ description: 'Bread', amountCents: 340 })
    const before = w.memory()

    await ok(w.edit(typed, { description: 'Cake' }))
    await ok(w.remove(typed))

    expect(w.memory()).toEqual(before)
  })

  it('an edit of what no vote holds, which runs no capture write', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const before = w.memory()
    w.world.clearLog()

    await ok(w.edit(id, { notes: 'with seeds', date: '2026-11-04' }))

    expect(w.memory()).toEqual(before)
    expect(w.world.log.filter((sql) => /capture_merchants/.test(sql))).toEqual([])
  })

  it('a payment whose learning failed, which cast no vote to take back', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    w.sqlite.exec('UPDATE capture_events SET outcome = NULL')
    w.sqlite.exec('DELETE FROM capture_merchants')

    await ok(w.edit(id, { description: 'Cake' }))

    expect(w.memory()).toEqual([])
  })

  it('a payment whose bank text is no longer kept', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    w.sqlite.exec('UPDATE recommendations SET merchant_raw = NULL')
    const before = w.memory()

    await ok(w.edit(id, { description: 'Cake' }))

    expect(w.memory()).toEqual(before)
  })

  it('another person’s memory, even under the same shop', async () => {
    await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    w.sqlite.exec(`INSERT INTO capture_merchants (owner, key, amount_cents, description, votes, last_seen)
      SELECT '${OTHER}', key, amount_cents, description, votes, last_seen FROM capture_merchants`)
    const theirs = () => w.sqlite.prepare('SELECT * FROM capture_merchants WHERE owner = ?').all(OTHER)
    const before = theirs()
    const id = (
      w.sqlite.prepare('SELECT txn_id FROM recommendations WHERE txn_id IS NOT NULL').get() as { txn_id: number }
    ).txn_id

    await ok(w.edit(id, { description: 'Cake' }))

    expect(theirs()).toEqual(before)
  })

  it('memory, when the edit itself is refused', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const before = w.memory()

    expect((await w.edit(id, { description: 'Cake', categoryId: 999_999 })).status).toBe(400)

    expect(w.memory()).toEqual(before)
  })
})

describe('a row another request changes in between', () => {
  it('is left to that request, which read the row after this one', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const before = w.memory()
    let reads = 0
    w.world.intercept((sql) => {
      // The read after this edit's write: another tab renames the row first.
      if (sql.includes('r.txn_id = j.value') && ++reads === 2) {
        w.sqlite.prepare("UPDATE transactions SET description = 'Pie' WHERE id = ?").run(id)
      }
    })

    await ok(w.edit(id, { description: 'Cake' }))

    expect(w.memory()).toEqual(before)
  })
})

describe('when un-teaching fails', () => {
  it('the edit is still made and memory keeps the old vote', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const before = w.memory()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    w.world.intercept((sql) => {
      if (sql.includes('json_each(?2) j WHERE true')) throw new Error('D1 is busy')
    })

    await ok(w.edit(id, { description: 'Cake' }))

    expect(w.sqlite.prepare('SELECT description FROM transactions WHERE id = ?').get(id)).toEqual({
      description: 'Cake',
    })
    expect(w.memory()).toEqual(before)
    expect(errors).toHaveBeenCalledWith('capture: un-teaching failed', 'Error')
  })

  it('the delete is still made when the read before it fails', async () => {
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    w.world.intercept((sql) => {
      if (sql.includes('JOIN recommendations r ON r.owner = ?1 AND r.txn_id = j.value')) throw new Error('D1 is busy')
    })

    await ok(w.remove(id))

    expect(w.sqlite.prepare('SELECT id FROM transactions WHERE id = ?').get(id)).toBeUndefined()
    expect(votes('corner bakery')).toEqual({ 'Bread@any': 1, 'Bread@340': 1 })
  })
})

describe('bulk edits count, row by row', () => {
  const sixTrips = async () => {
    const ids: number[] = []
    for (const [i, cents] of [1240, 860, 1530, 990, 1120, 760].entries()) {
      ids.push(
        await w.save(
          'Rideapp Trip',
          { description: 'Taxi', amountCents: cents, categoryId: transport },
          `2026-10-0${i + 1}T10:00:00Z`,
        ),
      )
    }
    return ids
  }

  it('by ids: a rename moves every vote, and the next trip arrives under the new name in one tap', async () => {
    const ids = await sixTrips()
    const typed = await w.typed({ description: 'Taxi', amountCents: 500 })

    await ok(w.bulkEdit([...ids, typed], { description: 'RideApp' }))

    expect(votes('rideapp trip')).toMatchObject({ 'RideApp@any': 6, 'RideApp@1240': 1 })
    expect(Object.keys(votes('rideapp trip')).filter((k) => k.startsWith('Taxi'))).toEqual([])
    expect(await w.suggestionFor('Rideapp Trip', 1410)).toMatchObject({ description: 'RideApp', settled: true })
  })

  it('by filter: a category change gives the name the new category', async () => {
    await sixTrips()

    await ok(w.bulkEditFilter('Taxi', { categoryId: food }))

    expect(categoryOf('rideapp trip', 'Taxi')).toBe(food)
    expect(votes('rideapp trip')['Taxi@any']).toBe(6)
  })

  it('by filter: a rename moves every vote', async () => {
    await sixTrips()

    await ok(w.bulkEditFilter('Taxi', { description: 'RideApp' }))

    expect(votes('rideapp trip')['RideApp@any']).toBe(6)
    expect(votes('rideapp trip')['Taxi@any']).toBeUndefined()
  })

  it('a bulk delete takes back the votes of every row it removes', async () => {
    const ids = await sixTrips()

    await ok(w.bulkRemove(ids.slice(0, 4)))

    expect(votes('rideapp trip')).toEqual({ 'Taxi@any': 2, 'Taxi@1120': 1, 'Taxi@760': 1 })
  })

  it('two edits at once each move their own vote', async () => {
    const [a, b] = await sixTrips()

    await Promise.all([ok(w.edit(a!, { description: 'RideApp' })), ok(w.edit(b!, { description: 'RideApp' }))])

    expect(votes('rideapp trip')).toMatchObject({ 'Taxi@any': 4, 'RideApp@any': 2 })
  })
})

describe('the cap', () => {
  it('keeps memory at the cap when a correction adds rows, by evicting the least recently seen', async () => {
    await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-01T10:00:00Z')
    const id = await w.save('Corner Bakery', { description: 'Bread', amountCents: 340 }, '2026-10-02T10:00:00Z')
    const insert = w.sqlite.prepare(
      "INSERT INTO capture_merchants (owner, key, amount_cents, description, votes, last_seen) VALUES (?, ?, -1, 'Old', 1, ?)",
    )
    const count = (owner: string) =>
      (w.sqlite.prepare('SELECT COUNT(*) AS n FROM capture_merchants WHERE owner = ?').get(owner) as { n: number }).n
    // Older than anything saved, the first two older still, up to the cap with what the two payments taught.
    const room = MAX_CAPTURE_MERCHANTS - count(OWNER)
    for (let i = 0; i < room; i++)
      insert.run(OWNER, `old ${i}`, i < 2 ? '2025-01-01T00:00:00.000Z' : '2025-06-01T00:00:00.000Z')
    // Somebody else's rows on both sides of the cut, so neither counting them nor deleting them goes unnoticed.
    insert.run(OTHER, 'theirs, the oldest', '2020-01-01T00:00:00.000Z')
    insert.run(OTHER, 'theirs, the newest', '2026-12-01T00:00:00.000Z')

    // Bread keeps the other payment's vote, and Cake gains two rows.
    await ok(w.edit(id, { description: 'Cake' }))

    expect(count(OWNER)).toBe(MAX_CAPTURE_MERCHANTS)
    expect(count(OTHER)).toBe(2)
    expect(votes('corner bakery')).toEqual({ 'Bread@any': 1, 'Bread@340': 1, 'Cake@any': 1, 'Cake@340': 1 })
    expect(w.memory().filter((r) => r.last_seen === '2025-01-01T00:00:00.000Z')).toEqual([])
  })
})
