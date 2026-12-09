import { describe, expect, it } from 'vitest'
import { makeTxn, monthlyDates } from '../engine/recurringTestHelpers'
import { groupTransactions } from '../engine/recurringDetect'
import type { Transaction } from '../types'
import { type PushToMatch, type SeriesHint, SERIES_MATCH_DAYS, matchPushesToSeries } from './seriesMatch'

let nextId = 1

/** A monthly series of invented charges: same description, account, category and type each month. */
function series(
  description: string,
  dates: string[],
  overrides: Partial<Transaction> = {},
): Transaction[] {
  return dates.map((date) => makeTxn({ id: nextId++, date, description, amountCents: 1299, ...overrides }))
}

function push(
  localDate: string,
  overrides: Partial<PushToMatch> = {},
): PushToMatch {
  return {
    id: `p${nextId++}`,
    createdAt: `${localDate}T09:00:00Z`,
    localDate,
    amountCents: 1299,
    currency: 'EUR',
    suggestedType: 'expense',
    accountId: 1,
    votedDescription: null,
    ...overrides,
  }
}

function hintFor(
  p: PushToMatch,
  rows: Transaction[],
  options: Parameters<typeof matchPushesToSeries>[2] = {},
): SeriesHint {
  return matchPushesToSeries([p], rows, options).get(p.id)!
}

function kindOf(
  p: PushToMatch,
  rows: Transaction[],
): SeriesHint['kind'] {
  return hintFor(p, rows).kind
}

/** Streaming on the 10th since June; November's charge is not logged yet. */
const streaming = () => series('Streaming Plus', monthlyDates(2026, 6, 10, 5))

describe('matchPushesToSeries', () => {
  describe('amount', () => {
    it('matches the amount to the cent', () => {
      const hint = hintFor(push('2026-11-10'), streaming())
      expect(hint).toEqual({
        kind: 'series',
        series: {
          seriesKey: 'streaming plus|1|1|expense',
          description: 'Streaming Plus',
          accountId: 1,
          categoryId: 1,
          type: 'expense',
          amountCents: 1299,
          usualDate: '2026-11-10',
          daysFromUsual: 0,
        },
      })
    })

    it('does not match one cent off either way, or ten percent off', () => {
      for (const amountCents of [1298, 1300, 1169, 1429]) {
        expect(kindOf(push('2026-11-10', { amountCents }), streaming())).toBe('none')
      }
    })

    it('reads the amount of the newest charge, so a price change matches from the month after', () => {
      const rows = [...streaming(), ...series('Streaming Plus', ['2026-11-10'], { amountCents: 1499 })]
      expect(kindOf(push('2026-12-10', { amountCents: 1499 }), rows)).toBe('series')
      expect(kindOf(push('2026-12-10', { amountCents: 1299 }), rows)).toBe('none')
    })
  })

  describe('day', () => {
    it(`matches up to ${SERIES_MATCH_DAYS} days early or late and no further`, () => {
      const at = (localDate: string) => hintFor(push(localDate), streaming())
      expect(at('2026-11-05')).toMatchObject({ kind: 'series', series: { daysFromUsual: -5 } })
      expect(at('2026-11-15')).toMatchObject({ kind: 'series', series: { daysFromUsual: 5 } })
      expect(at('2026-11-04').kind).toBe('none')
      expect(at('2026-11-16').kind).toBe('none')
    })

    it('measures across a month end from the nearest usual day', () => {
      const rows = series('Rent', ['2026-05-31', '2026-06-30', '2026-07-31', '2026-08-31'])
      expect(hintFor(push('2026-10-02'), rows)).toMatchObject({
        kind: 'series',
        series: { usualDate: '2026-09-30', daysFromUsual: 2 },
      })
      expect(hintFor(push('2026-09-27'), rows)).toMatchObject({
        kind: 'series',
        series: { usualDate: '2026-09-30', daysFromUsual: -3 },
      })
    })

    it('clamps the usual day to a short February', () => {
      const rows = series('Rent', ['2026-11-30', '2026-12-30', '2027-01-30'])
      expect(hintFor(push('2027-03-02'), rows)).toMatchObject({
        kind: 'series',
        series: { usualDate: '2027-02-28', daysFromUsual: 2 },
      })
      expect(hintFor(push('2027-02-23'), rows)).toMatchObject({
        kind: 'series',
        series: { usualDate: '2027-02-28', daysFromUsual: -5 },
      })
      expect(kindOf(push('2027-02-22'), rows)).toBe('none')
    })

    it('gives the same answer wherever the device is, across the night the clocks change', () => {
      // Billed on the 26th; the clocks went back on Sunday 25 October in much of Europe.
      const rows = series('Cloud Storage', monthlyDates(2026, 7, 26, 3))
      const dates = ['2026-10-20', '2026-10-21', '2026-10-25', '2026-10-31', '2026-11-01']
      const originalTz = process.env.TZ
      try {
        const answers = ['UTC', 'Europe/Madrid', 'America/Los_Angeles', 'Pacific/Kiritimati'].map((tz) => {
          process.env.TZ = tz
          return dates.map((d) => {
            const hint = hintFor(push(d), rows)
            return hint.kind === 'series' ? `series ${hint.series.daysFromUsual}` : hint.kind
          })
        })
        expect(answers[0]).toEqual(['none', 'series -5', 'series -1', 'series 5', 'none'])
        for (const answer of answers) expect(answer).toEqual(answers[0])
      } finally {
        if (originalTz === undefined) delete process.env.TZ
        else process.env.TZ = originalTz
      }
    })
  })

  describe('direction', () => {
    it('never matches a refund to a charge', () => {
      expect(kindOf(push('2026-11-10', { suggestedType: 'refund' }), streaming())).toBe('none')
      expect(kindOf(push('2026-11-10', { suggestedType: 'income' }), streaming())).toBe('none')
    })

    it('matches money in with money in', () => {
      const pay = series('Monthly Pay', monthlyDates(2026, 6, 28, 5), { type: 'income', amountCents: 250000 })
      expect(kindOf(push('2026-11-27', { suggestedType: 'income', amountCents: 250000 }), pay)).toBe('series')
      expect(kindOf(push('2026-11-27', { suggestedType: 'expense', amountCents: 250000 }), pay)).toBe('none')
    })

    it('gives no hint to a push it cannot read', () => {
      for (const p of [
        push('2026-11-10', { suggestedType: null }),
        push('2026-11-10', { amountCents: null }),
        push('2026-11-10', { currency: 'USD' }),
      ]) {
        expect(kindOf(p, streaming())).toBe('none')
      }
    })
  })

  describe('account', () => {
    it('asks "moved it?" when the one fit is paid from another account', () => {
      expect(hintFor(push('2026-11-10', { accountId: 2 }), streaming())).toMatchObject({
        kind: 'moved',
        pushAccountId: 2,
        series: { accountId: 1, description: 'Streaming Plus' },
      })
    })

    it('fills the series in when the push names no account', () => {
      expect(kindOf(push('2026-11-10', { accountId: null }), streaming())).toBe('series')
    })
  })

  describe('several series', () => {
    it('offers both and picks neither when two fit', () => {
      const rows = [...streaming(), ...series('Music Family', monthlyDates(2026, 6, 12, 5))]
      const hint = hintFor(push('2026-11-11'), rows)
      expect(hint.kind).toBe('choose')
      if (hint.kind !== 'choose') return
      expect(hint.series.map((s) => s.description).sort()).toEqual(['Music Family', 'Streaming Plus'])
    })

    it('offers both even when only one is on the push account', () => {
      const rows = [...streaming(), ...series('Music Family', monthlyDates(2026, 6, 12, 5), { accountId: 2 })]
      expect(kindOf(push('2026-11-11'), rows)).toBe('choose')
    })

    it('offers both even when the votes name one of them', () => {
      const rows = [...streaming(), ...series('Music Family', monthlyDates(2026, 6, 12, 5))]
      expect(kindOf(push('2026-11-11', { votedDescription: 'Music Family' }), rows)).toBe('choose')
    })

    it('gives the series to the older of two pushes in one month, and nothing to the second', () => {
      // The second reached the server first, but the payment dated earlier is this month's charge.
      const first = push('2026-11-10', { createdAt: '2026-11-12T10:00:00Z' })
      const second = push('2026-11-12', { createdAt: '2026-11-12T08:00:00Z' })
      const hints = matchPushesToSeries([second, first], streaming())
      expect(hints.get(first.id)?.kind).toBe('series')
      expect(hints.get(second.id)?.kind).toBe('none')
    })

    it("lets a push still waiting from last month leave this month's charge to this month's push", () => {
      // October logged; November's push was never reviewed, and December's arrives.
      const rows = series('Streaming Plus', monthlyDates(2026, 7, 10, 4))
      const november = push('2026-11-10')
      const december = push('2026-12-10')
      const hints = matchPushesToSeries([november, december], rows)
      expect(hints.get(november.id)).toMatchObject({ kind: 'series', series: { usualDate: '2026-11-10' } })
      expect(hints.get(december.id)).toMatchObject({ kind: 'series', series: { usualDate: '2026-12-10' } })
    })

    it('takes neither series with a choice, so the next push is offered both too', () => {
      const rows = [...streaming(), ...series('Music Family', monthlyDates(2026, 6, 10, 5), { accountId: 2 })]
      const first = push('2026-11-09', { accountId: 2, createdAt: '2026-11-09T08:00:00Z' })
      const second = push('2026-11-09', { accountId: 1, createdAt: '2026-11-09T10:00:00Z' })
      const hints = matchPushesToSeries([first, second], rows)
      expect(hints.get(first.id)?.kind).toBe('choose')
      expect(hints.get(second.id)?.kind).toBe('choose')
    })
  })

  describe('only series still waiting for this month', () => {
    it('does not match a series whose charge for the month is logged', () => {
      const rows = [...streaming(), ...series('Streaming Plus', ['2026-11-08'])]
      expect(kindOf(push('2026-11-10'), rows)).toBe('none')
    })

    it('counts a row logged since the series was built', () => {
      const built = groupTransactions(streaming())
      const rows = [...streaming(), ...series('Streaming Plus', ['2026-11-09'])]
      expect(kindOf(push('2026-11-10'), streaming())).toBe('series')
      expect(hintFor(push('2026-11-10'), rows, { groups: built }).kind).toBe('none')
    })

    it('does not match a series the owner stopped, until a newer charge comes', () => {
      const stopped = { 'streaming plus|1|1|expense': { after: '2026-10-10' } }
      expect(hintFor(push('2026-11-10'), streaming(), { stopped }).kind).toBe('none')
      expect(
        hintFor(push('2026-11-10'), streaming(), { stopped: { 'streaming plus|1|1|expense': { after: '2026-09-10' } } })
          .kind,
      ).toBe('series')
    })

    it('does not match a series that has missed the two charges it waited for', () => {
      expect(kindOf(push('2026-12-10'), streaming())).toBe('series')
      expect(kindOf(push('2027-01-10'), streaming())).toBe('none')
    })

    it('waits for the next month after one skipped month', () => {
      // October skipped: the series still waits, and November's push is its charge.
      const rows = series('Gym', ['2026-06-03', '2026-07-03', '2026-08-03', '2026-09-03'])
      expect(hintFor(push('2026-11-04'), rows)).toMatchObject({ kind: 'series', series: { usualDate: '2026-11-03' } })
    })

    it('keeps matching a series charged twice in one month', () => {
      const rows = series('Gym', ['2026-06-03', '2026-07-03', '2026-08-03', '2026-08-20', '2026-09-03', '2026-10-03'])
      expect(kindOf(push('2026-11-03'), rows)).toBe('series')
    })

    it('does not match a series that is not monthly', () => {
      const weekly = series('Market', ['2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03'])
      expect(kindOf(push('2026-11-03'), weekly)).toBe('none')
      const irregular = series('Garden', ['2026-06-10', '2026-07-02', '2026-08-25', '2026-10-10'])
      expect(kindOf(push('2026-11-10'), irregular)).toBe('none')
    })
  })

  describe('votes', () => {
    it('asks when the votes name the fit differently, likely its old name', () => {
      const rows = series('Streaming Premium', monthlyDates(2026, 6, 10, 5))
      expect(hintFor(push('2026-11-10', { votedDescription: ' Streaming Basic ' }), rows)).toMatchObject({
        kind: 'renamed',
        votedDescription: 'Streaming Basic',
        series: { description: 'Streaming Premium' },
      })
    })

    it('agrees when the votes name the fit, whatever the case and accents', () => {
      const rows = series('Café Club', monthlyDates(2026, 6, 10, 5))
      expect(kindOf(push('2026-11-10', { votedDescription: 'cafe club' }), rows)).toBe('series')
      expect(kindOf(push('2026-11-10', { votedDescription: '  ' }), rows)).toBe('series')
    })

    describe('that name another live series: one bank text standing for two charges', () => {
      // Photo Vault at 3,49 on the 5th and Music Box at 10,99 on the 18th, both billed under one bank name.
      const photos = () => series('Photo Vault', monthlyDates(2026, 6, 5, 5), { amountCents: 349 })
      const music = () => series('Music Box', monthlyDates(2026, 6, 18, 5), { amountCents: 1099 })
      const asMusic = (
        localDate: string,
        amountCents: number,
        overrides: Partial<PushToMatch> = {},
      ) => push(localDate, { amountCents, votedDescription: 'music box', ...overrides })

      it('keeps the charge that is due at this price, whatever the name saved last', () => {
        expect(hintFor(asMusic('2026-11-05', 349), [...photos(), ...music()])).toMatchObject({
          kind: 'series',
          series: { description: 'Photo Vault', usualDate: '2026-11-05' },
        })
      })

      it('gives the same answer to a caller that cannot see what was stopped', () => {
        const rows = [...photos(), ...music()]
        expect(hintFor(asMusic('2026-11-05', 349), rows, { cautious: true })).toEqual(
          hintFor(asMusic('2026-11-05', 349), rows),
        )
      })

      it('gives no hint to the voted series at a new price on its own day, which fits nothing', () => {
        expect(kindOf(asMusic('2026-11-18', 1299), [...photos(), ...music()])).toBe('none')
      })

      it('asks which when the voted series is due as well, the fit first', () => {
        // News Daily on the 7th has gone up to exactly Photo Vault's price, the week both are charged.
        const news = series('News Daily', monthlyDates(2026, 6, 7, 5), { amountCents: 499 })
        const hint = hintFor(push('2026-11-06', { amountCents: 349, votedDescription: 'News Daily' }), [
          ...photos(),
          ...news,
        ])
        expect(hint).toMatchObject({
          kind: 'choose',
          series: [
            { description: 'Photo Vault', usualDate: '2026-11-05', amountCents: 349 },
            { description: 'News Daily', usualDate: '2026-11-07', amountCents: 499 },
          ],
        })
      })

      it(`does not count the voted series as due more than ${SERIES_MATCH_DAYS} days from its day`, () => {
        const news = (day: number) => series('News Daily', monthlyDates(2026, 6, day, 5), { amountCents: 499 })
        const p = () => push('2026-11-05', { amountCents: 349, votedDescription: 'News Daily' })
        expect(kindOf(p(), [...photos(), ...news(10)])).toBe('choose')
        expect(kindOf(p(), [...photos(), ...news(11)])).toBe('series')
      })

      it('does not count the voted series as due once its charge for the month is logged', () => {
        const news = series('News Daily', [...monthlyDates(2026, 6, 7, 5), '2026-11-06'], { amountCents: 499 })
        expect(
          kindOf(push('2026-11-06', { amountCents: 349, votedDescription: 'News Daily' }), [...photos(), ...news]),
        ).toBe('series')
      })

      it('does not count a voted series of money the other way', () => {
        const refunds = series('News Daily', monthlyDates(2026, 6, 7, 5), { amountCents: 499, type: 'income' })
        expect(
          kindOf(push('2026-11-06', { amountCents: 349, votedDescription: 'News Daily' }), [...photos(), ...refunds]),
        ).toBe('series')
      })

      it('does not count a voted series whose charge an older waiting push took', () => {
        const news = series('News Daily', monthlyDates(2026, 6, 7, 5), { amountCents: 499 })
        const rows = [...photos(), ...news]
        const older = push('2026-11-06', { amountCents: 499, votedDescription: 'News Daily' })
        const newer = push('2026-11-07', { amountCents: 349, votedDescription: 'News Daily' })
        const hints = matchPushesToSeries([newer, older], rows)
        expect(hints.get(older.id)).toMatchObject({ kind: 'series', series: { description: 'News Daily' } })
        expect(hints.get(newer.id)).toMatchObject({ kind: 'series', series: { description: 'Photo Vault' } })
        // The server cannot know the device holds the older one too, so it still asks which.
        expect(matchPushesToSeries([newer, older], rows, { cautious: true }).get(newer.id)?.kind).toBe('choose')
      })

      it('gives no hint when the fitting series was stopped, and calls a stopped voted series a rename', () => {
        const rows = [...photos(), ...music()]
        const stop = (
          key: string,
          after: string,
        ) => ({ stopped: { [key]: { after } } })
        expect(hintFor(asMusic('2026-11-05', 349), rows, stop('photo vault|1|1|expense', '2026-10-05')).kind).toBe(
          'none',
        )
        expect(hintFor(asMusic('2026-11-05', 349), rows, stop('music box|1|1|expense', '2026-10-18'))).toMatchObject({
          kind: 'renamed',
          votedDescription: 'music box',
          series: { description: 'Photo Vault' },
        })
      })

      it('looks for the voted series on the push account only', () => {
        const elsewhere = series('News Daily', monthlyDates(2026, 6, 7, 5), { amountCents: 499, accountId: 2 })
        const p = push('2026-11-06', { amountCents: 349, votedDescription: 'News Daily' })
        expect(kindOf(p, [...photos(), ...elsewhere])).toBe('renamed')
        expect(kindOf({ ...p, accountId: null }, [...photos(), ...elsewhere])).toBe('choose')
      })
    })

    it('asks "moved it?" before "renamed?" when both apply', () => {
      expect(kindOf(push('2026-11-10', { accountId: 2, votedDescription: 'Other Name' }), streaming())).toBe('moved')
    })
  })

  describe('a name that is a monthly charge of one price, on a push at another', () => {
    // A delivery club at 5,99 on the 12th, charged four months running; November's charge is logged too.
    const club = (prices: number[] = [599, 599, 599, 599]) =>
      monthlyDates(2026, 8, 12, prices.length).flatMap((date, i) =>
        series('Food Club', [date], { amountCents: prices[i]! }),
      )
    const order = (overrides: Partial<PushToMatch> = {}) =>
      push('2026-11-21', { amountCents: 2790, votedDescription: 'food club', ...overrides })

    it('says what the name usually costs, and still gives no series', () => {
      expect(hintFor(order(), club())).toEqual({ kind: 'none', usualCents: 599 })
    })

    it('says the same to a caller that cannot see what was stopped', () => {
      expect(hintFor(order(), club(), { cautious: true })).toEqual({ kind: 'none', usualCents: 599 })
    })

    it('says nothing when the last three charges all differ: a bill that changes', () => {
      expect(hintFor(order(), club([6120, 5875, 6410, 6020]))).toEqual({ kind: 'none' })
    })

    it('still says it for two charges after a real price change, with the price two of the three share', () => {
      expect(hintFor(order(), club([599, 599, 599, 699]))).toEqual({ kind: 'none', usualCents: 599 })
      expect(hintFor(order(), club([599, 599, 699, 699]))).toEqual({ kind: 'none', usualCents: 699 })
      expect(hintFor(order(), club([599, 699, 699, 699]))).toEqual({ kind: 'none', usualCents: 699 })
      // A third price the month after a rise: no two agree, and the rule has nothing to go on.
      expect(hintFor(order(), club([599, 599, 699, 799]))).toEqual({ kind: 'none' })
    })

    it('still says it after one order was saved under the name, and not for that order’s own amount again', () => {
      // An order of 18,50 was saved as the club: the next order is held all the same.
      expect(hintFor(order(), club([599, 599, 599, 1850]))).toEqual({ kind: 'none', usualCents: 599 })
      expect(hintFor(order(), club([599, 599, 1850, 599]))).toEqual({ kind: 'none', usualCents: 599 })
      // A payment at a price the name was just charged is not at an unusual one.
      expect(hintFor(order({ amountCents: 1850 }), club([599, 599, 599, 1850]))).toEqual({ kind: 'none' })
      // Two orders saved under the name running, and the three newest charges no longer agree on anything.
      expect(hintFor(order(), club([599, 599, 1850, 2210]))).toEqual({ kind: 'none' })
    })

    it('says nothing for a push at the usual price that only came on another day', () => {
      expect(hintFor(order({ amountCents: 599 }), club())).toEqual({ kind: 'none' })
    })

    it('says nothing when the votes name no series, or there are no votes', () => {
      expect(hintFor(order({ votedDescription: 'Corner Market' }), club())).toEqual({ kind: 'none' })
      expect(hintFor(order({ votedDescription: null }), club())).toEqual({ kind: 'none' })
    })

    it('says nothing once the series is no longer charged, or was stopped', () => {
      // Last charged in August: by late November it has missed the two charges it waited for.
      const ended = monthlyDates(2026, 5, 12, 4).flatMap((date) => series('Food Club', [date], { amountCents: 599 }))
      expect(hintFor(order(), ended)).toEqual({ kind: 'none' })
      expect(hintFor(push('2026-10-17', { amountCents: 2790, votedDescription: 'Food Club' }), ended)).toEqual({
        kind: 'none',
        usualCents: 599,
      })
      const stopped = { 'food club|1|1|expense': { after: '2026-11-12' } }
      expect(hintFor(order(), club(), { stopped })).toEqual({ kind: 'none' })
    })

    it('looks for the series on the push account only', () => {
      expect(hintFor(order({ accountId: 2 }), club())).toEqual({ kind: 'none' })
      expect(hintFor(order({ accountId: null }), club())).toEqual({ kind: 'none', usualCents: 599 })
    })

    it('says nothing when one series of that name is at the push’s price, or changes price', () => {
      const dearer = series('Food Club', monthlyDates(2026, 8, 3, 4), { amountCents: 2790, categoryId: 2 })
      expect(hintFor(order(), [...club(), ...dearer])).toEqual({ kind: 'none' })
      const changing = [6120, 5875, 6410, 6020].flatMap((amountCents, i) =>
        series('Food Club', [monthlyDates(2026, 8, 3, 4)[i]!], { amountCents, categoryId: 2 }),
      )
      expect(hintFor(order(), [...club(), ...changing])).toEqual({ kind: 'none' })
    })

    it('is never said of a push that fits a series, or that the match cannot read', () => {
      const due = club([599, 599, 599])
      expect(hintFor(push('2026-11-12', { amountCents: 599, votedDescription: 'Food Club' }), due).kind).toBe('series')
      expect(hintFor(order({ currency: 'USD' }), club())).toEqual({ kind: 'none' })
      expect(hintFor(order({ amountCents: null }), club())).toEqual({ kind: 'none' })
    })
  })
})
