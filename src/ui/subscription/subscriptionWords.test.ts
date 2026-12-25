/**
 * Every line the subscription's card and line say, as chosen, for every state and place. Dates are made in the person's
 * own calendar at noon, so the day shown is the same whatever zone the tests run in.
 */
import { describe, expect, it } from 'vitest'
import type { Barred, Standing } from './standing'
import { nthOf } from './subscriptionDays'
import { keepsUntil } from './removalWords'
import { nothingFound, sheetText } from './sheetWords'
import { cardWords, lineWords, notSavedWords, type Place } from './subscriptionWords'

const at = (
  y: number,
  m: number,
  d: number,
) => new Date(y, m - 1, d, 12).toISOString()
const now = new Date(2027, 1, 1, 12).getTime()

const GOOGLE = { provider: 'google', email: 'name@example.com' }
const APP: Place = { inApp: true, first: GOOGLE, empty: false }
const WEB: Place = { inApp: false, first: GOOGLE, empty: false }
const KEEPS =
  'Keel keeps your ledger until the 20th of April 2027. If you haven’t subscribed by then, your data will be deleted.'
const IN_APP = ' in the Keel iPhone app. Sign in there with Google (name@example.com), as you did here.'

const barred = (
  b: Barred,
  removeAfter: string | null = at(2027, 4, 20),
): Standing => ({
  kind: 'barred',
  barred: b,
  removeAfter,
})

describe('the card in the iPhone app', () => {
  it.each<[string, Standing, unknown]>([
    ['nothing to say', { kind: 'quiet' }, null],
    [
      'the last week',
      { kind: 'last-week', ends: at(2027, 2, 6) },
      {
        title: 'Your free month ends on 6 February 2027',
        text: 'After that you need a subscription to add or change anything.',
        acts: ['see-plans'],
        warn: true,
      },
    ],
    [
      'the month over',
      barred({ why: 'month-over', on: at(2027, 1, 20) }),
      {
        title: 'Your free month ended on 20 January 2027',
        text: 'You can still look at everything and export it. To add or change anything, subscribe.',
        acts: ['subscribe'],
        small: KEEPS,
        warn: false,
      },
    ],
    [
      'a subscription that ended',
      barred({ why: 'ended', on: at(2027, 2, 20) }, at(2027, 5, 21)),
      {
        title: 'Your subscription ended on 20 February 2027',
        text: 'You can still look at everything and export it. To add or change anything, subscribe again.',
        acts: ['subscribe'],
        small:
          'Keel keeps your ledger until the 21st of May 2027. If you haven’t subscribed by then, your data will be deleted.',
        warn: false,
      },
    ],
    [
      'a refund',
      barred({ why: 'refunded', on: at(2027, 2, 3) }, at(2027, 5, 4)),
      {
        title: 'Apple refunded your subscription on 3 February 2027',
        text: 'You can still look at everything and export it. To add or change anything, subscribe again.',
        acts: ['subscribe'],
        small:
          'Keel keeps your ledger until the 4th of May 2027. If you haven’t subscribed by then, your data will be deleted.',
        warn: false,
      },
    ],
    [
      'grace',
      { kind: 'grace', until: at(2027, 3, 8) },
      {
        title: 'Apple couldn’t take your payment',
        text: 'Everything still works until 8 March 2027. Before then, update how you pay in your Apple account.',
        acts: ['manage'],
        warn: true,
      },
    ],
    [
      'after grace',
      barred({ why: 'payment-failed' }, at(2027, 6, 6)),
      {
        title: 'Keel is read-only because Apple couldn’t take your payment',
        text: 'You can look and export. Update how you pay in your Apple account, and everything works again.',
        acts: ['manage'],
        small:
          'Keel keeps your ledger until the 6th of June 2027. If Apple still can’t take your payment by then, your data will be deleted.',
        warn: true,
      },
    ],
    [
      'can’t check',
      { kind: 'cant-check' },
      {
        title: 'Keel can’t check your subscription right now',
        text: 'Until it can, you can look but not add or change anything. Nothing is lost.',
        acts: ['try-again'],
        warn: true,
      },
    ],
  ])('says %s', (_, standing, words) => {
    expect(cardWords(standing, now, APP)).toEqual(words)
  })

  it('says only what there is when Apple gave no date of a refund', () => {
    expect(cardWords(barred({ why: 'refunded', on: null }), now, APP)?.title).toBe('Apple refunded your subscription')
  })

  it('says what an account with no free month and no subscription is, and nothing of a removal that never comes', () => {
    expect(cardWords(barred({ why: 'never' }, null), now, APP)).toEqual({
      title: 'You don’t have a subscription',
      text: 'Keel is read-only without a subscription.',
      acts: ['subscribe'],
      warn: false,
    })
    expect(cardWords(barred({ why: 'never' }), now, WEB)).toEqual({
      title: 'You don’t have a subscription',
      text: 'Keel is read-only without a subscription, which you buy in the Keel iPhone app. Sign in there with Google (name@example.com), as you did here.',
      acts: ['subscribed'],
      small: KEEPS,
      warn: false,
    })
  })

  it('has nothing to lose on an empty ledger', () => {
    expect(
      cardWords(barred({ why: 'month-over', on: at(2027, 1, 20) }, at(2027, 2, 10)), now, { ...APP, empty: true }),
    ).toEqual({
      title: 'Your free month ended on 20 January 2027',
      text: 'To add anything, subscribe.',
      acts: ['subscribe'],
      warn: false,
    })
  })
})

describe('the card in a browser, where nothing is sold', () => {
  it('says where to buy the plans, and has no way into them', () => {
    expect(cardWords({ kind: 'last-week', ends: at(2027, 2, 6) }, now, WEB)).toMatchObject({
      text: 'After that you need a subscription, which you buy in the Keel iPhone app.',
      acts: [],
    })
    expect(cardWords(barred({ why: 'month-over', on: at(2027, 1, 20) }), now, WEB)).toEqual({
      title: 'Your free month ended on 20 January 2027',
      text: `You can still look at everything and export it. To add or change anything, subscribe${IN_APP}`,
      acts: ['subscribed'],
      small: KEEPS,
      warn: false,
    })
    expect(cardWords(barred({ why: 'ended', on: at(2027, 2, 20) }), now, WEB)?.text).toBe(
      `You can still look at everything and export it. To add or change anything, subscribe again${IN_APP}`,
    )
    expect(cardWords(barred({ why: 'month-over', on: at(2027, 1, 20) }), now, { ...WEB, empty: true })?.text).toBe(
      `To add anything, subscribe${IN_APP}`,
    )
  })

  it.each([
    [
      { provider: 'apple', email: 'relay.x7@example.com' },
      ' Sign in there with Apple (relay.x7@example.com), as you did here.',
    ],
    [{ provider: 'apple', email: null }, ' Sign in there with Apple, as you did here.'],
    [{ provider: 'apple', email: '' }, ' Sign in there with Apple, as you did here.'],
    [
      { provider: 'google', email: 'name@example.com', also: 'apple' },
      ' Sign in there with Google (name@example.com) or Apple, as you can here.',
    ],
    [{ provider: 'review', email: null }, ''],
    [null, ''],
  ])('names the sign-in to use there: %j', (first, sentence) => {
    expect(cardWords(barred({ why: 'refunded', on: null }), now, { ...WEB, first })?.text).toBe(
      `You can still look at everything and export it. To add or change anything, subscribe again in the Keel iPhone app.${sentence}`,
    )
  })

  it('keeps the payment’s own way, which is Apple’s page', () => {
    expect(cardWords({ kind: 'grace', until: at(2027, 3, 8) }, now, WEB)?.acts).toEqual(['manage'])
    expect(cardWords(barred({ why: 'payment-failed' }), now, WEB)?.acts).toEqual(['manage'])
  })
})

describe('the last 30 days before the ledger may be removed', () => {
  const removal = at(2027, 4, 20)
  const day = (
    d: number,
    m = 4,
  ) => new Date(2027, m - 1, d, 12).getTime()

  it.each([
    [day(20, 3), 'Your free month ended on 20 January 2027'],
    [day(21, 3), 'Keel keeps your ledger until the 20th of April 2027'],
    [day(19), 'Keel keeps your ledger until the 20th of April 2027'],
    [day(20), 'Your data can be deleted any day now'],
    [day(21), 'Your data can be deleted any day now'],
  ])('at %s the card says %s', (when, title) => {
    expect(cardWords(barred({ why: 'month-over', on: at(2027, 1, 20) }, removal), when, APP)?.title).toBe(title)
  })

  it('counts the days left, one of them as a day', () => {
    const text = (when: number) => cardWords(barred({ why: 'ended', on: at(2027, 2, 20) }, removal), when, APP)?.text
    expect(text(day(23, 3))).toBe(
      'That’s in 28 days. If you haven’t subscribed by then, your data will be deleted. You can export your payments first.',
    )
    expect(text(day(19))).toBe(
      'That’s in 1 day. If you haven’t subscribed by then, your data will be deleted. You can export your payments first.',
    )
    expect(text(day(20))).toBe(
      'Keel kept your ledger until the 20th of April 2027. Subscribe to keep it, or export your payments first.',
    )
  })

  it.each([
    [{ why: 'month-over', on: at(2027, 1, 20) }, APP, ['subscribe', 'export']],
    [{ why: 'never' }, APP, ['subscribe', 'export']],
    [{ why: 'month-over', on: at(2027, 1, 20) }, WEB, ['subscribed', 'export']],
    [{ why: 'payment-failed' }, APP, ['manage', 'export']],
    [{ why: 'payment-failed' }, WEB, ['manage', 'export']],
  ] as const)('offers a way back and the export, for %j', (why, place, acts) => {
    for (const when of [day(19), day(21)])
      expect(cardWords(barred(why, removal), when, place)).toMatchObject({ acts, warn: true })
  })

  it('tells someone whose payment failed what keeps the ledger: Apple taking it, not a subscription', () => {
    const card = (when: number) => cardWords(barred({ why: 'payment-failed' }, removal), when, APP)?.text
    expect(card(day(23, 3))).toBe(
      'That’s in 28 days. If Apple still can’t take your payment by then, your data will be deleted. You can export your payments first.',
    )
    expect(card(day(21))).toBe(
      'Keel kept your ledger until the 20th of April 2027. Update how you pay in your Apple account to keep it, or export your payments first.',
    )
  })

  it('says where to subscribe in a browser once the day has passed', () => {
    expect(cardWords(barred({ why: 'ended', on: at(2027, 2, 20) }, removal), day(21), WEB)?.text).toBe(
      'Keel kept your ledger until the 20th of April 2027. Subscribe in the Keel iPhone app to keep it, or export your payments first.',
    )
  })

  it('never comes on an empty ledger, which has nothing to lose', () => {
    expect(
      cardWords(barred({ why: 'month-over', on: at(2027, 1, 20) }, removal), day(19), { ...APP, empty: true })?.title,
    ).toBe('Your free month ended on 20 January 2027')
  })
})

describe('the line on every other tab', () => {
  it.each<[Standing, unknown]>([
    [{ kind: 'quiet' }, null],
    [{ kind: 'last-week', ends: at(2027, 1, 20) }, null],
    [{ kind: 'grace', until: at(2027, 3, 8) }, null],
    [{ kind: 'cant-check' }, { text: 'Keel can’t check your subscription.', act: 'try-again' }],
    [barred({ why: 'month-over', on: at(2027, 1, 20) }), { text: 'Your free month is over.', act: 'subscribe' }],
    [barred({ why: 'ended', on: at(2027, 2, 20) }), { text: 'Your subscription has ended.', act: 'subscribe' }],
    [barred({ why: 'refunded', on: null }), { text: 'Apple refunded your subscription.', act: 'subscribe' }],
    [barred({ why: 'payment-failed' }), { text: 'Apple couldn’t take your payment.', act: 'manage' }],
    [barred({ why: 'never' }, null), { text: 'You don’t have a subscription.', act: 'subscribe' }],
  ])('for %j', (standing, words) => {
    expect(lineWords(standing)).toEqual(words)
  })
})

describe('the words around [I’ve subscribed]', () => {
  it('names what to check in the app', () => {
    expect(nothingFound(GOOGLE)).toEqual([
      'No subscription found for this account yet.',
      'Check that the iPhone app is signed in with Google (name@example.com) too, then try again.',
    ])
    expect(nothingFound({ provider: 'apple', email: null })[1]).toBe(
      'Check that the iPhone app is signed in with Apple too, then try again.',
    )
    expect(nothingFound(null)[1]).toBe('Check that the iPhone app is signed in too, then try again.')
    expect(nothingFound({ ...GOOGLE, also: 'apple' })[1]).toBe(
      'Check that the iPhone app is signed in with Google (name@example.com) or Apple too, then try again.',
    )
  })

  it('says where to buy in the browser’s sheet', () => {
    expect(sheetText(GOOGLE)).toBe(
      'To add or change anything you need a subscription, and Keel sells it only in its iPhone app. Sign in there with Google (name@example.com), as you did here.',
    )
  })
})

describe('Roy’s own way of writing a day', () => {
  it.each([
    [at(2027, 4, 1), 'the 1st of April 2027'],
    [at(2027, 4, 2), 'the 2nd of April 2027'],
    [at(2027, 4, 3), 'the 3rd of April 2027'],
    [at(2027, 4, 11), 'the 11th of April 2027'],
    [at(2027, 4, 12), 'the 12th of April 2027'],
    [at(2027, 4, 22), 'the 22nd of April 2027'],
    [at(2028, 2, 29), 'the 29th of February 2028'],
  ])('writes %s as %s', (iso, words) => {
    expect(nthOf(iso)).toBe(words)
  })

  it('is the day of the ledger’s removal', () => {
    expect(keepsUntil(at(2027, 3, 27))).toBe(
      'Keel keeps your ledger until the 27th of March 2027. If you haven’t subscribed by then, your data will be deleted.',
    )
  })
})

/** "20 January 2027", or Roy's own "the 20th of April 2027": each keeps its year. */
const DAY_MONTH =
  /\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/g
const NTH_OF = /\bthe \d{1,2}(st|nd|rd|th) of [A-Z][a-z]+ \d{4}\b/g
const forms = (words: string) => ({
  dayMonth: (words.match(DAY_MONTH) ?? []).length,
  nthOf: (words.match(NTH_OF) ?? []).length,
})

describe('the dates', () => {
  const REASONS: Barred[] = [
    { why: 'month-over', on: at(2027, 1, 20) },
    { why: 'ended', on: at(2027, 1, 20) },
    { why: 'refunded', on: at(2027, 1, 20) },
    { why: 'payment-failed' },
    { why: 'never' },
  ]
  const STANDINGS: Standing[] = [
    { kind: 'last-week', ends: at(2027, 2, 6) },
    { kind: 'grace', until: at(2027, 2, 6) },
    { kind: 'cant-check' },
    ...REASONS.flatMap((reason) => [
      barred(reason, null),
      barred(reason, at(2027, 6, 20)),
      barred(reason, at(2027, 2, 20)),
      barred(reason, at(2027, 1, 20)),
    ]),
  ]
  const PLACES = [APP, WEB, { ...WEB, empty: true }]

  it.each(STANDINGS.flatMap((standing) => PLACES.map((place) => [standing, place] as const)))(
    'never mix two forms in a card’s title and text, and the ledger’s day alone is Roy’s own form: %j %j',
    (standing, place) => {
      const words = cardWords(standing, now, place)
      if (!words) return
      const said = forms(`${words.title} ${words.text}`)
      expect(said.dayMonth === 0 || said.nthOf === 0).toBe(true)
      // "Keel keeps (kept) your ledger until the 20th of April 2027" is the one sentence written so, as Roy wrote it.
      const ledger =
        [words.title, words.text, words.small ?? ''].join(' ').match(/Keel (keeps|kept) your ledger until [^.]*/g) ?? []
      for (const sentence of ledger) expect(forms(sentence)).toEqual({ dayMonth: 0, nthOf: 1 })
      if (words.small) expect(forms(words.small)).toEqual({ dayMonth: 0, nthOf: 1 })
      expect(
        forms(`${words.title} ${words.text}`.replace(/Keel (keeps|kept) your ledger until [^.]*/g, '')).nthOf,
      ).toBe(0)
    },
  )
})

describe('what a refused change says over the form', () => {
  it.each<[Standing, string, string]>([
    [barred({ why: 'month-over', on: at(2027, 1, 20) }), 'Not saved: your free month is over.', 'subscribe'],
    [barred({ why: 'ended', on: at(2027, 1, 20) }), 'Not saved: your subscription has ended.', 'subscribe'],
    [barred({ why: 'refunded', on: null }), 'Not saved: Apple refunded your subscription.', 'subscribe'],
    [barred({ why: 'payment-failed' }), 'Not saved: Apple couldn’t take your payment.', 'manage'],
    [barred({ why: 'never' }), 'Not saved: you don’t have a subscription.', 'subscribe'],
    [{ kind: 'cant-check' }, 'Not saved: Keel can’t check your subscription.', 'try-again'],
  ])('%j', (standing, text, act) => {
    expect(notSavedWords(standing)).toEqual({ text, act })
  })
})

describe('the card’s day, on either side of today', () => {
  const today = new Date(2027, 1, 1, 12).getTime()
  const days = { yesterday: at(2027, 1, 31), tomorrow: at(2027, 2, 2) }
  const FUTURE = /ends on|still works until|After that/
  const PAST = /ended on|worked until/

  it.each<[string, (day: string) => Standing]>([
    ['the free month’s last week', (ends) => ({ kind: 'last-week', ends })],
    ['grace', (until) => ({ kind: 'grace', until })],
  ])('is never said in the future once it has passed, nor in the past before it: %s', (_, standing) => {
    for (const place of [APP, WEB]) {
      const before = cardWords(standing(days.yesterday), today, place)!
      const after = cardWords(standing(days.tomorrow), today, place)!
      expect(`${before.title} ${before.text}`).not.toMatch(FUTURE)
      expect(`${before.title} ${before.text}`).toMatch(PAST)
      expect(`${after.title} ${after.text}`).toMatch(FUTURE)
      expect(`${after.title} ${after.text}`).not.toMatch(PAST)
    }
  })

  it('says the free month ended, once its day has passed while the page was open', () => {
    expect(cardWords({ kind: 'last-week', ends: days.yesterday }, today, APP)).toEqual({
      title: 'Your free month ended on 31 January 2027',
      text: 'You need a subscription to add or change anything.',
      acts: ['see-plans'],
      warn: true,
    })
    expect(cardWords({ kind: 'last-week', ends: days.yesterday }, today, WEB)?.text).toBe(
      'You need a subscription, which you buy in the Keel iPhone app.',
    )
  })
})
