/**
 * Settings, Account, Subscription: every state's words as approved, in the app and in a browser, and the egg at its
 * edges. Days are made at noon in the person's own calendar, so the one shown is the same in any zone.
 */
import { describe, expect, it } from 'vitest'
import type { Entitlement, FreeMonth } from '#src/data/accessApi.ts'
import { CANT_CHECK, settingWords } from './settingWords'
import type { Place } from './subscriptionWords'

const at = (
  y: number,
  m: number,
  d: number,
  h = 12,
) => new Date(y, m - 1, d, h).toISOString()
const ms = (iso: string) => Date.parse(iso)
const APP: Place = { inApp: true, first: { provider: 'google', email: 'name@example.com' }, empty: false }
const WEB: Place = { ...APP, inApp: false }
const ent = (over: Partial<Entitlement>): Entitlement => ({ entitled: true, renews: true, until: null, ...over })
const MONTH: FreeMonth = { state: 'running', began: at(2026, 12, 20), ends: at(2027, 1, 20) }
const LOOK = 'so you can look and export, but not add or change anything.'

describe('while the free month runs', () => {
  const words = (
    now: string,
    place = APP,
  ) => settingWords(ent({ state: 'free_month', renews: false, until: MONTH.ends }), MONTH, ms(now), place)

  it('says until when, and what subscribing earlier costs, in the app', () => {
    expect(words(at(2027, 1, 8))).toMatchObject({
      name: 'Free month',
      text: [
        'Until 20 January 2027. After that you need a subscription to add or change anything.',
        'If you subscribe earlier, you pay from that day and lose the free days left.',
      ],
      act: { act: 'see-plans', main: false },
      warn: false,
    })
  })

  it('says where to buy it in a browser, with no button', () => {
    const said = words(at(2027, 1, 8), WEB)
    expect(said.text).toEqual([
      'Until 20 January 2027. After that you need a subscription to add or change anything. You buy it in the Keel iPhone app.',
    ])
    expect(said.act).toBeUndefined()
  })

  it.each([
    [at(2026, 12, 20), 1],
    [new Date(Date.parse(MONTH.began) + (Date.parse(MONTH.ends) - Date.parse(MONTH.began)) / 2).toISOString(), 0.5],
    [at(2027, 1, 20), 0],
    [at(2027, 2, 20), 0],
  ])('empties the egg day by day: at %s it is %d full', (now, egg) => {
    expect(words(now).egg).toBeCloseTo(egg, 2)
  })

  it('draws no egg for a month whose begin the server did not say, rather than a guess', () => {
    const said = settingWords(
      ent({ state: 'free_month', renews: false, until: at(2027, 1, 20) }),
      undefined,
      ms(at(2027, 1, 5)),
      APP,
    )
    expect(said.egg).toBeNull()
    expect(said.text[0]).toBe('Until 20 January 2027. After that you need a subscription to add or change anything.')
  })
})

describe('while it is paid for', () => {
  it.each([
    ['monthly', 'Keel monthly'],
    ['yearly', 'Keel yearly'],
    [null, 'Keel subscription'],
    [undefined, 'Keel subscription'],
  ] as const)('names the plan %s, never a wrong one, and when it renews, with a full egg', (plan, name) => {
    const said = settingWords(
      ent({ state: 'paying', until: at(2027, 2, 20), ...(plan === undefined ? {} : { plan }) }),
      undefined,
      0,
      APP,
    )
    expect(said).toEqual({
      name,
      text: ['Renews on 20 February 2027.'],
      act: { act: 'manage', main: false },
      egg: 1,
      warn: false,
    })
  })

  it.each(['monthly', 'yearly', null] as const)(
    'cancelled, %s, says until when, with a full egg: its period is paid for, and when it began is not stored',
    (plan) => {
      const until = at(2027, 2, 20)
      for (const left of [0, 10, 200]) {
        const now = Date.parse(until) - left * 24 * 60 * 60 * 1000
        const said = settingWords(ent({ state: 'paying', renews: false, until, plan }), undefined, now, APP)
        expect(said.name).toBe(plan ? `Keel ${plan}, cancelled` : 'Keel subscription, cancelled')
        expect(said.text).toEqual([
          'Everything works until 20 February 2027. After that you can look and export, but not add or change anything.',
        ])
        expect(said.egg).toBe(1)
      }
    },
  )

  it('warns in grace, and Manage is the thing to do', () => {
    expect(settingWords(ent({ state: 'grace', until: at(2027, 3, 8) }), undefined, 0, WEB)).toEqual({
      name: 'Apple couldn’t take your payment',
      text: ['Everything still works until 8 March 2027. Before then, update how you pay in your Apple account.'],
      act: { act: 'manage', main: true },
      egg: 1,
      warn: true,
    })
  })

  it('is free access for Keel’s own account', () => {
    expect(settingWords(ent({ state: 'free' }), undefined, 0, APP)).toEqual({
      name: 'Free access',
      text: ['This account doesn’t need a subscription.'],
      egg: 1,
      warn: false,
    })
  })
})

describe('without a subscription', () => {
  const barred = (
    over: Partial<Entitlement>,
    place = APP,
  ) => settingWords(ent({ entitled: false, renews: false, ...over }), undefined, 0, place)

  it.each([
    ['free_month_over', at(2027, 1, 20), `Your free month ended on 20 January 2027, ${LOOK}`],
    ['lapsed', at(2027, 2, 20), `Your subscription ended on 20 February 2027, ${LOOK}`],
    ['refunded', at(2027, 2, 3), `Apple refunded it on 3 February 2027, ${LOOK}`],
    ['refunded', null, `Apple refunded it, ${LOOK}`],
    ['lapsed', null, `Keel is read-only without a subscription, ${LOOK}`],
  ] as const)('says why for %s ending %s, with Subscribe and an outlined egg', (state, until, line) => {
    expect(barred({ state, until })).toEqual({
      name: 'No subscription',
      text: [line],
      act: { act: 'subscribe', main: true },
      egg: 0,
      warn: false,
    })
  })

  it('says in a browser where to subscribe, and with which sign-in', () => {
    expect(barred({ state: 'free_month_over', until: at(2027, 1, 20) }, WEB)).toEqual({
      name: 'No subscription',
      text: [
        'Your free month ended on 20 January 2027. To subscribe, open the Keel iPhone app and sign in there with Google (name@example.com), as you did here.',
      ],
      act: { act: 'subscribed', main: false },
      egg: 0,
      warn: false,
    })
    expect(barred({ state: 'lapsed', until: null }, { ...WEB, first: null }).text).toEqual([
      'Keel is read-only without a subscription. To subscribe, open the Keel iPhone app.',
    ])
    const both = { ...WEB, first: { provider: 'apple', email: null, also: 'google' } }
    expect(barred({ state: 'lapsed', until: at(2027, 1, 20) }, both).text).toEqual([
      'Your subscription ended on 20 January 2027. To subscribe, open the Keel iPhone app and sign in there with Apple or Google, as you can here.',
    ])
  })

  it('warns after grace, in both places, with Manage', () => {
    for (const place of [APP, WEB])
      expect(barred({ state: 'billing_retry', until: at(2027, 3, 8) }, place)).toEqual({
        name: 'Apple couldn’t take your payment',
        text: ['You can look and export. Update how you pay in your Apple account, and everything works again.'],
        act: { act: 'manage', main: true },
        egg: 0,
        warn: true,
      })
  })
})

describe('when Keel cannot say', () => {
  it('never says there is no subscription', () => {
    expect(settingWords(undefined, undefined, 0, APP)).toBe(CANT_CHECK)
    expect(settingWords({ entitled: false, until: null }, undefined, 0, APP)).toBe(CANT_CHECK)
    expect(CANT_CHECK).toEqual({
      name: 'Keel can’t check right now',
      text: ['Your subscription may be fine. Until Keel can check it, you can’t add or change anything.'],
      act: { act: 'try-again', main: false },
      egg: null,
      warn: false,
    })
  })
})

describe('a day the server gave, on either side of today', () => {
  const now = Date.parse(at(2026, 12, 25))
  const days = { yesterday: at(2026, 12, 24), tomorrow: at(2026, 12, 26) }
  const states: [string, Partial<Entitlement>][] = [
    ['the free month', { state: 'free_month', renews: false }],
    ['a trial', { state: 'trial' }],
    ['paying', { state: 'paying' }],
    ['a renewal not yet heard of', { state: 'renewing' }],
    ['grace', { state: 'grace' }],
    ['cancelled', { state: 'paying', renews: false }],
  ]
  const FUTURE = /Until |Renews on|works until|First payment on /
  const PAST = /ended on|was due on|worked until/

  it.each(states)('is never said in the future once it has passed, nor in the past before it: %s', (_, over) => {
    for (const place of [APP, WEB]) {
      const before = settingWords(ent({ ...over, until: days.yesterday }), MONTH, now, place).text.join(' ')
      const after = settingWords(ent({ ...over, until: days.tomorrow }), MONTH, now, place).text.join(' ')
      expect(before).not.toMatch(FUTURE)
      expect(before).toMatch(PAST)
      expect(after).toMatch(FUTURE)
      expect(after).not.toMatch(PAST)
    }
  })

  it('says a renewal Apple has not been heard of yet was due, and that Keel is checking', () => {
    const said = settingWords(ent({ state: 'renewing', plan: 'monthly', until: days.yesterday }), undefined, now, APP)
    expect(said.text).toEqual(['Renewal was due on 24 December 2026. Keel is checking with Apple.'])
  })

  it.each(states)(
    'says Keel is checking with Apple only where it is, for a renewal not yet heard of: %s',
    (_, over) => {
      const said = settingWords(ent({ ...over, until: days.yesterday }), MONTH, now, APP).text.join(' ')
      expect(said.includes('Keel is checking with Apple.')).toBe(over.state === 'renewing')
    },
  )

  it('says a paying subscription’s passed renewal day, which the page is not asking Apple about, and nothing more', () => {
    expect(settingWords(ent({ state: 'paying', until: days.yesterday }), undefined, now, APP).text).toEqual([
      'Renewal was due on 24 December 2026.',
    ])
  })

  it('names a trial’s first payment, not a renewal', () => {
    expect(settingWords(ent({ state: 'trial', until: days.tomorrow }), undefined, now, APP).text).toEqual([
      'First payment on 26 December 2026.',
    ])
    expect(settingWords(ent({ state: 'trial', until: days.yesterday }), undefined, now, APP).text).toEqual([
      'First payment was due on 24 December 2026.',
    ])
  })
})

describe('the day the ledger may be removed', () => {
  const now = Date.parse(at(2026, 12, 25))
  const over = ent({ state: 'free_month_over', entitled: false, renews: false, until: at(2026, 10, 16) })
  const removal = (
    removeAfter: string,
    why: 'month-over' | 'payment-failed' = 'month-over',
  ) => ({
    barred: why === 'payment-failed' ? ({ why } as const) : ({ why, on: at(2026, 10, 16) } as const),
    removeAfter,
  })

  it('is said as the Dashboard says it, its quiet line while it is more than 30 days off', () => {
    const said = settingWords(over, undefined, now, APP, removal(at(2027, 3, 15)))
    expect(said.text).toEqual([
      `Your free month ended on 16 October 2026, ${LOOK}`,
      'Keel keeps your ledger until the 15th of March 2027. If you haven’t subscribed by then, your data will be deleted.',
    ])
    expect(said.warn).toBe(false)
  })

  it('is said with the Dashboard’s warning within 30 days of it, and once it has passed', () => {
    const near = settingWords(over, undefined, now, WEB, removal(at(2027, 1, 14)))
    expect(near.text[1]).toBe(
      'Keel keeps your ledger until the 14th of January 2027. That’s in 20 days. If you haven’t subscribed by then, your data will be deleted. You can export your payments first.',
    )
    expect(near.warn).toBe(true)
    const passed = settingWords(over, undefined, now, APP, removal(at(2026, 12, 20)))
    expect(passed.text[1]).toBe(
      'Your data can be deleted any day now. Keel kept your ledger until the 20th of December 2026. Subscribe to keep it, or export your payments first.',
    )
  })

  it('says what keeps it after a failed payment: Apple taking it', () => {
    const failed = ent({ state: 'billing_retry', entitled: false })
    const said = settingWords(failed, undefined, now, APP, removal(at(2027, 3, 15), 'payment-failed'))
    expect(said.text[1]).toBe(
      'Keel keeps your ledger until the 15th of March 2027. If Apple still can’t take your payment by then, your data will be deleted.',
    )
  })

  it('is not said where there is no day to name', () => {
    expect(settingWords(over, undefined, now, APP, null).text).toEqual([
      `Your free month ended on 16 October 2026, ${LOOK}`,
    ])
  })
})

describe('only the server’s yes entitles', () => {
  it('reads an answer that leaves out whether she may write as one Keel cannot say, whatever its state', () => {
    for (const entitled of [undefined, false]) {
      const said = settingWords(
        { state: 'paying', ...(entitled === undefined ? {} : { entitled }), renews: true, until: at(2027, 2, 20) },
        undefined,
        Date.parse(at(2027, 1, 1)),
        APP,
      )
      expect(said).toBe(CANT_CHECK)
    }
  })
})
