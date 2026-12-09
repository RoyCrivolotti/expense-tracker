import { describe, expect, it } from 'vitest'
import { aheadLast, splitAhead } from './announcedGroup'
import type { ReviewView } from './reviewFields'

const TODAY = '2026-11-10'

/** A payment pushed on `pushed` and dated `date`: announced when the date is later. */
const view = (
  id: string,
  date: string,
  pushed = date,
) => ({ rec: { id, localDate: date, occurredAt: `${pushed}T20:15:00+01:00` }, date }) as unknown as ReviewView
const ids = (views: readonly ReviewView[]) => views.map((v) => v.rec.id)
const none = new Map<string, string>()

describe('the announced group', () => {
  const list = [
    view('far', '2026-11-18', '2026-11-09'),
    view('now', '2026-11-10'),
    view('soon', '2026-11-12', '2026-11-09'),
    view('come', '2026-11-10', '2026-11-08'),
    view('late', '2026-11-06'),
    view('soon-too', '2026-11-12', '2026-11-10'),
  ]

  it('puts the payments still to come last, soonest first, and keeps the rest in the order the list gave', () => {
    expect(ids(aheadLast(list, none, TODAY))).toEqual(['now', 'come', 'late', 'soon', 'soon-too', 'far'])
  })

  it('moves one into the rest on its day, by the clock of that day', () => {
    expect(ids(aheadLast(list, none, '2026-11-12'))).toEqual(['now', 'soon', 'come', 'late', 'soon-too', 'far'])
    expect(ids(aheadLast(list, none, '2026-11-18'))).toEqual(ids(list))
  })

  it('leaves a payment of a "Same payment?" pair beside the other, whichever sits under which', () => {
    const tied = [
      view('charge', '2026-11-10'),
      view('notice', '2026-11-12', '2026-11-09'),
      view('other', '2026-11-11', '2026-11-09'),
    ]
    expect(ids(aheadLast(tied, new Map([['notice', 'charge']]), TODAY))).toEqual(['charge', 'notice', 'other'])
    expect(ids(aheadLast(tied, new Map([['charge', 'notice']]), TODAY))).toEqual(['charge', 'notice', 'other'])
  })

  it('cuts the shown rows where the group begins, with nothing on either side when there is nothing to cut', () => {
    const ordered = aheadLast(list, none, TODAY)
    const cut = (views: readonly ReviewView[]) => {
      const { now, ahead } = splitAhead(views, none, TODAY)
      return [ids(now), ids(ahead)]
    }
    expect(cut(ordered)).toEqual([
      ['now', 'come', 'late'],
      ['soon', 'soon-too', 'far'],
    ])
    expect(cut(ordered.slice(0, 3))).toEqual([['now', 'come', 'late'], []])
    expect(cut(ordered.slice(3))).toEqual([[], ['soon', 'soon-too', 'far']])
    expect(cut([])).toEqual([[], []])
  })
})
