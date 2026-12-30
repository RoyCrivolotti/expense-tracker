import { describe, expect, it, vi } from 'vitest'
import {
  badgeOf,
  landingUrl,
  moneyText,
  notificationOf,
  openReview,
  parsePayload,
  REVIEW_CHANGED,
  showPush,
  tellWindows,
} from './push'
import { NOTICE_REASONS } from '#src/domain/capture/notice.ts'

const SCOPE = 'https://app.example/'
const payment = {
  v: 1,
  kind: 'payment',
  id: 'rec-1',
  url: '/?review=rec-1',
  amountCents: 1250,
  currency: 'EUR',
  merchant: 'Shop Example',
  open: 3,
}

describe('reading a push', () => {
  it('reads a payment and a summary, keeping only the fields it knows', () => {
    expect(parsePayload(JSON.stringify(payment))).toEqual({
      kind: 'payment',
      id: 'rec-1',
      url: '/?review=rec-1',
      amountCents: 1250,
      currency: 'EUR',
      merchant: 'Shop Example',
      open: 3,
    })
    expect(
      parsePayload(
        JSON.stringify({ v: 1, kind: 'summary', url: '/', count: 3, totalCents: 4820, currency: 'EUR', extra: 'x' }),
      ),
    ).toEqual({ kind: 'summary', url: '/', count: 3, totalCents: 4820, currency: 'EUR', open: undefined })
    expect(parsePayload(JSON.stringify({ v: 1, kind: 'payment', id: 'r', url: '/', merchant: null }))).toMatchObject({
      merchant: null,
      amountCents: undefined,
    })
  })

  it('reads nothing from an empty push, bad JSON, another version, a missing url or an unknown kind', () => {
    for (const text of [
      null,
      'not json',
      '[]',
      '"x"',
      JSON.stringify({ v: 2, kind: 'payment', id: 'r', url: '/' }),
      JSON.stringify({ v: 1, kind: 'payment', id: 'r' }),
      JSON.stringify({ v: 1, kind: 'other', url: '/' }),
      JSON.stringify({ v: 1, kind: 'payment', url: '/' }),
    ]) {
      expect(parsePayload(text), String(text)).toBeNull()
    }
  })
})

describe('the words on the lock screen', () => {
  it('say the amount in the device’s own way and the merchant, or that the payment is new', () => {
    const shown = notificationOf(parsePayload(JSON.stringify(payment)), 'es-ES')
    expect(shown.title).toBe('Payment to review')
    expect(shown.options.body).toBe(`${moneyText(1250, 'EUR', 'es-ES')} · Shop Example`)
    expect(shown.options.body).toContain('12,50')
    expect(shown.options.tag).toBe('review-rec-1')
    expect(shown.options.data).toEqual({ url: '/?review=rec-1' })
    expect(
      notificationOf({ kind: 'payment', id: 'r', url: '/', amountCents: 400, currency: 'USD', merchant: null }, 'en-US')
        .options.body,
    ).toBe('$4.00 · New payment')
    expect(notificationOf({ kind: 'payment', id: 'r', url: '/', merchant: 'Shop' }, 'en-US').options.body).toBe('Shop')
  })

  it('say the count and the total of a summary whose sender did not split it, or to open the app', () => {
    expect(
      notificationOf({ kind: 'summary', url: '/', count: 3, totalCents: 4820, currency: 'EUR' }, 'en-GB'),
    ).toMatchObject({
      title: '3 payments to review',
      options: { body: 'Total €48.20', tag: 'review-summary', data: { url: '/' } },
    })
    expect(notificationOf({ kind: 'summary', url: '/?review=r', count: 1 }, 'en-GB')).toMatchObject({
      title: '1 payment to review',
      options: { body: 'Open the app to go through them', data: { url: '/?review=r' } },
    })
    expect(notificationOf({ kind: 'summary', url: '/', count: 132 }, 'en-GB')).toMatchObject({
      title: '132 payments to review',
      options: { body: 'Open the app to go through them' },
    })
  })

  it('still say something for a push that could not be read, so the permission is never lost to a silent one', () => {
    expect(notificationOf(null, 'en-GB')).toMatchObject({
      title: 'Payment to review',
      options: { body: 'Tap to see it', tag: 'review', data: { url: '/' } },
    })
  })

  it('group thousands from four digits on, as the app writes money, where the locale alone would not', () => {
    expect(moneyText(320_000, 'EUR', 'es-ES')).toContain('3.200,00')
    expect(moneyText(124_900, 'EUR', 'es-ES')).toContain('1.249,00')
    expect(moneyText(1_248_035, 'EUR', 'es-ES')).toContain('12.480,35')
    expect(moneyText(99_999, 'EUR', 'es-ES')).toContain('999,99')
    expect(moneyText(320_000, 'EUR', 'en-GB')).toBe('€3,200.00')
  })

  it('write money in the locale, and the plain figure for a currency code that is not one', () => {
    expect(moneyText(1250, 'EUR', 'de-DE')).toContain('12,50')
    expect(moneyText(1250, 'NOPE', 'en-GB')).toBe('12.50 NOPE')
  })
})

const eur = (cents: number) => moneyText(cents, 'EUR', 'es-ES')
const LONG = 'Gym membership north side annual plan renewal and locker'

describe('what a payment would be saved as', () => {
  const one = (facts: Record<string, unknown>) =>
    notificationOf(parsePayload(JSON.stringify({ ...payment, ...facts })), 'es-ES')
  const words = (facts: Record<string, unknown>) => {
    const shown = one(facts)
    return [shown.title, shown.options.body]
  }

  it('puts the payment in the title and the verdict under it, for an expense, a refund and income', () => {
    expect(
      words({ amountCents: 5730, merchant: 'Supermarket', ready: true, type: 'expense', category: 'Groceries' }),
    ).toEqual([`${eur(5730)} · Supermarket`, 'Ready to add as Groceries'])
    expect(eur(5730)).toContain('57,30')
    expect(words({ amountCents: 1890, merchant: 'Pharmacy', ready: true, type: 'refund', category: 'Health' })).toEqual(
      [`${eur(1890)} · Pharmacy`, 'Ready to add as a refund · Health'],
    )
    expect(
      words({ amountCents: 320_000, merchant: 'Payroll', ready: true, type: 'income', category: 'Salary' }),
    ).toEqual([`${eur(320_000)} · Payroll`, 'Ready to add as income · Salary'])
  })

  it.each([
    ['card-bill', 'card bill?'],
    ['same-payment', 'duplicate?'],
    ['foreign', 'not in euros'],
    ['no-amount', 'amount missing'],
    ['zero-amount', 'amount is zero'],
    ['amount-relearned', 'check the amount'],
    ['pick-type', 'pick a type'],
    ['check-type', 'check the type'],
    ['refund', 'is it a refund?'],
    ['no-account', 'which account?'],
    ['which-monthly', 'which monthly bill?'],
    ['which-monthly-in', 'which monthly payment?'],
    ['moved-account', 'check the account'],
    ['other-price', 'not the usual price'],
    ['monthly', 'monthly bill?'],
    ['monthly-in', 'monthly payment?'],
    ['month-edge', 'budget month?'],
    ['no-merchant', 'no merchant'],
    ['no-category', 'no category'],
    ['mixed-description', 'name not settled'],
    ['new-merchant', 'new name'],
    ['still-learning', 'still learning'],
    ['saved-once', 'saved once'],
    ['new-spelling', 'new spelling'],
    ['new-shape', 'new wording'],
  ])('says why a payment needs a look: %s', (reason, said) => {
    expect(words({ ready: false, reason })).toEqual([`${eur(1250)} · Shop Example`, `Needs a look: ${said}`])
  })

  it('has words for every reason the sender can give', () => {
    for (const reason of NOTICE_REASONS) {
      expect(one({ ready: false, reason }).options.body, reason).not.toBe('Needs a look')
    }
  })

  it('names a payment the bank announced with its day, as the review row does, and never as ready', () => {
    expect(words({ ready: false, reason: 'announced', due: '2026-12-14' })).toEqual([
      `${eur(1250)} · Shop Example`,
      'Announced, due 14 Dec',
    ])
    expect(words({ ready: false, reason: 'announced', due: '2027-01-02', type: 'income' })[1]).toBe(
      'Announced, arrives 2 Jan',
    )
    expect(words({ ready: false, reason: 'announced', due: '2026-12-14', type: 'investment' })[1]).toBe(
      'Announced, due 14 Dec',
    )
    // Without a day it can read, it says only that the payment was announced.
    for (const due of [undefined, '14/12/2026', 20261214, ''])
      expect(words({ ready: false, reason: 'announced', due })[1], String(due)).toBe('Needs a look: announced')
  })

  it('names an announced payment with its day under a summary too', () => {
    const lookOne = { amountCents: 4715, currency: 'EUR', merchant: 'Power Co', ready: false, reason: 'announced' }
    const summary = (one: Record<string, unknown>) =>
      notificationOf(
        parsePayload(JSON.stringify({ v: 1, kind: 'summary', url: '/', count: 3, ready: 2, look: 1, lookOne: one })),
        'es-ES',
      ).options.body
    expect(summary({ ...lookOne, due: '2026-12-14' })).toBe(
      `2 ready to add · 1 needs a look\n${eur(4715)} · Power Co: announced, due 14 Dec`,
    )
    expect(summary(lookOne)).toBe(`2 ready to add · 1 needs a look\n${eur(4715)} · Power Co: announced`)
    expect(summary({ ...lookOne, merchant: 'Green Grocer', reason: 'saved-once' })).toBe(
      `2 ready to add · 1 needs a look\n${eur(4715)} · Green Grocer: saved once`,
    )
  })

  it('says only that a look is needed for a reason it has no words for, or none', () => {
    expect(words({ ready: false, reason: 'something-newer' })[1]).toBe('Needs a look')
    expect(words({ ready: false, reason: 'constructor' })[1]).toBe('Needs a look')
    expect(words({ ready: false })[1]).toBe('Needs a look')
  })

  it('still says ready when the sender names no category or an unknown type', () => {
    expect(words({ ready: true })[1]).toBe('Ready to add')
    expect(words({ ready: true, type: 'transfer', category: 'Groceries' })[1]).toBe('Ready to add as Groceries')
  })

  it('keeps the amount first and the verdict whole for a very long name and an amount in the thousands', () => {
    const [title, body] = words({ amountCents: 1_248_035, merchant: LONG, ready: true, category: 'Health' })
    expect(title).toBe(`${eur(1_248_035)} · ${LONG}`)
    expect(title?.startsWith(eur(1_248_035))).toBe(true)
    expect(body).toBe('Ready to add as Health')
  })

  it('stands "New payment" in for a name the bank’s words lack, and shows another currency as its own', () => {
    expect(words({ merchant: null, ready: false, reason: 'no-merchant' })).toEqual([
      `${eur(1250)} · New payment`,
      'Needs a look: no merchant',
    ])
    expect(
      words({ amountCents: 1820, currency: 'USD', merchant: 'Bookshop', ready: false, reason: 'foreign' })[0],
    ).toBe(`${moneyText(1820, 'USD', 'es-ES')} · Bookshop`)
  })

  it('keeps the tag and the tap of a payment, whatever it says', () => {
    expect(one({ ready: true, category: 'Groceries' }).options).toMatchObject({
      tag: 'review-rec-1',
      data: { url: '/?review=rec-1' },
    })
  })

  it('reads the verdict only when it is one: anything else is a sender that gave none', () => {
    expect(words({ ready: 'yes', category: 7, reason: 3, type: 1 })).toEqual([
      'Payment to review',
      `${eur(1250)} · Shop Example`,
    ])
  })
})

describe('what a summary says of several payments', () => {
  const summary = (facts: Record<string, unknown>) =>
    notificationOf(parsePayload(JSON.stringify({ v: 1, kind: 'summary', url: '/', count: 5, ...facts })), 'es-ES')
  const body = (facts: Record<string, unknown>) => summary(facts).options.body

  it('says the count, the split and the one payment that needs a look', () => {
    const shown = summary({
      ready: 4,
      look: 1,
      outCents: 12_940,
      inCents: 320_000,
      lookOne: { amountCents: 1890, currency: 'EUR', merchant: 'Pharmacy', ready: false, reason: 'new-merchant' },
    })
    expect(shown.title).toBe('5 payments to review')
    expect(shown.options.body).toBe(`4 ready to add · 1 needs a look\n${eur(1890)} · Pharmacy: new name`)
    expect(shown.options).toMatchObject({ tag: 'review-summary', data: { url: '/' } })
  })

  it('says the money each way when several need a look, a side with nothing left out', () => {
    expect(body({ ready: 3, look: 2, outCents: 12_940, inCents: 320_000 })).toBe(
      `3 ready to add · 2 need a look\n${eur(12_940)} out · ${eur(320_000)} in`,
    )
    expect(body({ ready: 3, look: 2, outCents: 12_940, inCents: 0 })).toBe(
      `3 ready to add · 2 need a look\n${eur(12_940)} out`,
    )
    expect(body({ ready: 3, look: 2, outCents: 0, inCents: 320_000 })).toBe(
      `3 ready to add · 2 need a look\n${eur(320_000)} in`,
    )
    expect(body({ ready: 3, look: 2, outCents: 0, inCents: 0 })).toBe('3 ready to add · 2 need a look')
    expect(body({ ready: 3, look: 2 })).toBe('3 ready to add · 2 need a look')
  })

  it.each([
    [2, 2, 0, 'Both ready to add'],
    [3, 3, 0, 'All 3 ready to add'],
    [2, 0, 2, 'Both need a look'],
    [4, 0, 4, 'All 4 need a look'],
    [2, 1, 1, '1 ready to add · 1 needs a look'],
    [24, 19, 5, '19 ready to add · 5 need a look'],
  ])('splits %i payments, %i ready and %i to look at, as "%s"', (count, ready, look, said) => {
    const shown = summary({ count, ready, look })
    expect(shown.title).toBe(`${count} payments to review`)
    expect(shown.options.body).toBe(said)
  })

  it('names the one that needs a look with a very long name, no name, no amount or a reason it has no words for', () => {
    const lookOne = { amountCents: 3500, currency: 'EUR', merchant: LONG, ready: false, reason: 'new-merchant' }
    expect(body({ ready: 1, look: 1, lookOne })).toBe(
      `1 ready to add · 1 needs a look\n${eur(3500)} · ${LONG}: new name`,
    )
    expect(body({ ready: 1, look: 1, lookOne: { ...lookOne, merchant: null, reason: 'no-merchant' } })).toBe(
      `1 ready to add · 1 needs a look\n${eur(3500)} · New payment: no merchant`,
    )
    expect(body({ ready: 1, look: 1, lookOne: { merchant: 'Bookshop', ready: false, reason: 'no-amount' } })).toBe(
      '1 ready to add · 1 needs a look\nBookshop: amount missing',
    )
    expect(body({ ready: 1, look: 1, lookOne: { ...lookOne, merchant: 'Shop', reason: 'newer' } })).toBe(
      `1 ready to add · 1 needs a look\n${eur(3500)} · Shop`,
    )
  })

  it('reads as that payment when only one waits, and still opens it and replaces the last summary', () => {
    const only = {
      amountCents: 5730,
      currency: 'EUR',
      merchant: 'Supermarket',
      ready: true,
      type: 'expense',
      category: 'Groceries',
    }
    const shown = summary({ count: 1, url: '/?review=rec-9', only })
    expect([shown.title, shown.options.body]).toEqual([`${eur(5730)} · Supermarket`, 'Ready to add as Groceries'])
    expect(shown.options).toMatchObject({ tag: 'review-summary', data: { url: '/?review=rec-9' } })
    expect(summary({ count: 1, only: { ...only, ready: false, reason: 'new-shape' } }).options.body).toBe(
      'Needs a look: new wording',
    )
  })

  it('falls back to the count and the total when the split is not whole', () => {
    expect(summary({ ready: 4, totalCents: 4820, currency: 'EUR' })).toMatchObject({
      title: '5 payments to review',
      options: { body: `Total ${eur(4820)}` },
    })
    expect(body({ look: 1, ready: 'four' })).toBe('Open the app to go through them')
    expect(body({ ready: 4, look: 1, lookOne: 'x', only: 7 })).toBe('4 ready to add · 1 needs a look')
  })
})

describe('showing a push', () => {
  it('shows the notification and puts the open count on the badge', async () => {
    const registration = { showNotification: vi.fn(() => Promise.resolve()) }
    const badge = vi.fn(() => Promise.resolve())
    await showPush(JSON.stringify(payment), registration, badge, 'en-GB')
    expect(registration.showNotification).toHaveBeenCalledWith(
      'Payment to review',
      expect.objectContaining({ tag: 'review-rec-1' }),
    )
    expect(badge).toHaveBeenCalledWith(3)
  })

  it('shows the generic notification for a push it cannot read, and leaves the badge alone without a count or a badge', async () => {
    const registration = { showNotification: vi.fn(() => Promise.resolve()) }
    const badge = vi.fn(() => Promise.resolve())
    await showPush('garbage', registration, badge, 'en-GB')
    expect(registration.showNotification).toHaveBeenCalledWith(
      'Payment to review',
      expect.objectContaining({ body: 'Tap to see it' }),
    )
    expect(badge).not.toHaveBeenCalled()
    await showPush(JSON.stringify(payment), registration, null, 'en-GB')
    expect(registration.showNotification).toHaveBeenCalledTimes(2)
  })

  it('does not let a badge that fails fail the notification', async () => {
    const registration = { showNotification: vi.fn(() => Promise.resolve()) }
    await expect(
      showPush(JSON.stringify(payment), registration, () => Promise.reject(new Error('no badge')), 'en-GB'),
    ).resolves.toBeUndefined()
  })
})

describe('telling open windows', () => {
  const windows = () => [{ postMessage: vi.fn() }, { postMessage: vi.fn() }]

  it('sends every open window one message after the notification is shown', async () => {
    const open = windows()
    const clients = { matchAll: vi.fn(() => Promise.resolve(open)) }
    const order: string[] = []
    const registration = { showNotification: vi.fn(() => (order.push('shown'), Promise.resolve())) }
    open[0]?.postMessage.mockImplementation(() => order.push('told'))

    await showPush(JSON.stringify(payment), registration, null, 'en-GB', clients)

    expect(clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true })
    for (const w of open) expect(w.postMessage).toHaveBeenCalledExactlyOnceWith({ type: REVIEW_CHANGED })
    expect(order).toEqual(['shown', 'told'])
  })

  it('sets the badge before it reaches for the windows, so a slow list of them cannot delay it', async () => {
    const order: string[] = []
    const registration = { showNotification: vi.fn(() => Promise.resolve()) }
    const badge = vi.fn(() => (order.push('badge'), Promise.resolve()))
    const clients = { matchAll: vi.fn(() => (order.push('windows'), Promise.resolve([]))) }

    await showPush(JSON.stringify(payment), registration, badge, 'en-GB', clients)

    expect(order).toEqual(['badge', 'windows'])
  })

  it('tells them for a push it cannot read too, since the list may have changed', async () => {
    const open = windows()
    await showPush('garbage', { showNotification: vi.fn(() => Promise.resolve()) }, null, 'en-GB', {
      matchAll: () => Promise.resolve(open),
    })
    expect(open[0]?.postMessage).toHaveBeenCalledOnce()
  })

  it('never fails the push when the windows cannot be listed', async () => {
    const registration = { showNotification: vi.fn(() => Promise.resolve()) }
    const badge = vi.fn(() => Promise.resolve())
    await expect(tellWindows({ matchAll: () => Promise.reject(new Error('gone')) })).resolves.toBeUndefined()
    await showPush(JSON.stringify(payment), registration, badge, 'en-GB', {
      matchAll: () => Promise.reject(new Error('gone')),
    })
    expect(badge).toHaveBeenCalledWith(3)
  })
})

describe('where a tap lands', () => {
  it('is the notification’s URL inside the app, never another origin', () => {
    expect(landingUrl({ url: '/?review=rec-1' }, SCOPE)).toBe('https://app.example/?review=rec-1')
    expect(landingUrl({ url: 'https://evil.example/' }, SCOPE)).toBe(SCOPE)
    expect(landingUrl({ url: '//evil.example/x' }, SCOPE)).toBe(SCOPE)
    expect(landingUrl(undefined, SCOPE)).toBe(SCOPE)
    expect(landingUrl({ url: 'http://[bad' }, SCOPE)).toBe(SCOPE)
  })

  it('brings an open window of the app forward and sends it to the payment', async () => {
    const window = {
      url: 'https://app.example/',
      focus: vi.fn(() => Promise.resolve()),
      navigate: vi.fn(() => Promise.resolve()),
    }
    const other = { url: 'https://other.example/', focus: vi.fn(), navigate: vi.fn() }
    const clients = {
      matchAll: vi.fn(() => Promise.resolve([other, window])),
      openWindow: vi.fn(() => Promise.resolve()),
    }
    await openReview('https://app.example/?review=rec-1', clients)
    expect(window.focus).toHaveBeenCalled()
    expect(window.navigate).toHaveBeenCalledWith('https://app.example/?review=rec-1')
    expect(other.navigate).not.toHaveBeenCalled()
    expect(clients.openWindow).not.toHaveBeenCalled()
  })

  it('opens a window when none is open, or when the open one cannot be sent there', async () => {
    const clients = { matchAll: vi.fn(() => Promise.resolve([])), openWindow: vi.fn(() => Promise.resolve()) }
    await openReview('https://app.example/?review=rec-1', clients)
    expect(clients.openWindow).toHaveBeenCalledWith('https://app.example/?review=rec-1')
    const stuck = {
      url: 'https://app.example/',
      focus: vi.fn(() => Promise.reject(new Error('no'))),
      navigate: vi.fn(() => Promise.reject(new Error('no'))),
    }
    const clients2 = { matchAll: vi.fn(() => Promise.resolve([stuck])), openWindow: vi.fn(() => Promise.resolve()) }
    await openReview('https://app.example/?review=rec-1', clients2)
    expect(clients2.openWindow).toHaveBeenCalledWith('https://app.example/?review=rec-1')
  })
})

describe('the badge', () => {
  it('is the navigator’s setter where there is one, bound to it, and nothing elsewhere', async () => {
    const calls: number[] = []
    const nav = {
      setAppBadge(count: number) {
        calls.push(count)
        return Promise.resolve()
      },
    }
    await badgeOf(nav)?.(2)
    expect(calls).toEqual([2])
    expect(badgeOf({})).toBeNull()
    expect(badgeOf(undefined)).toBeNull()
  })
})
