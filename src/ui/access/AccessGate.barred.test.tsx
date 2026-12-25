/**
 * An account that may read and not write, in a browser: what would change the ledger is still there to press, and brings
 * up where to buy the subscription, never by itself. The form a press opened stays, with what is typed in it, and says
 * why it was not saved. The server is stood in for (`gateHarness.tsx`), with invented people and dates.
 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { req } from '#src/data/apiClient.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  accessAnswer,
  canAdd,
  installServer,
  json,
  ledgerOf,
  OWNER,
  openGate,
  pass,
  sessionAnswer,
  shows,
} from '#src/testing/gateHarness.tsx'

const MONTH_OVER = {
  entitlement: {
    state: 'free_month_over',
    entitled: false,
    until: '2027-01-20T10:00:00.000Z',
    renews: false,
    productId: null,
    removeAfter: '2027-04-20T10:00:00.000Z',
  },
}
const NOT_SAVED = 'Not saved: your free month is over.'
/** What the source was asked to change, by the name of the call. */
const WRITES = /^(create|update|delete|set|upload)/

const server = installServer()

/** Whether the person's press is still fresh, as the browser says (`navigator.userActivation`). */
const pressed = (isActive: boolean) =>
  Object.defineProperty(navigator, 'userActivation', { value: { isActive }, configurable: true })

beforeEach(() => pressed(true))
afterEach(() => Object.defineProperty(navigator, 'userActivation', { value: undefined, configurable: true }))

async function anaOverOpens() {
  server.status = sessionAnswer(ANA, MONTH_OVER)
  const source = appSource(ledgerOf(ANA))
  openGate(source)
  await pass()
  return source
}

const sheet = () => screen.queryByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
const form = (name: string) => screen.queryByRole('dialog', { name })
const press = async (
  name: string,
  within_: HTMLElement | Document = document,
) => {
  fireEvent.click(within(within_ as HTMLElement).getByRole('button', { name }))
  await pass(300)
}

describe('adding, without a subscription', () => {
  it('brings up where to buy it, and the form only once there is one', async () => {
    await anaOverOpens()
    expect(canAdd()).toBe(true)
    await press('Add transaction')
    expect(sheet()).not.toBeNull()
    await press('Not now', sheet()!)
    expect(sheet()).toBeNull()
    expect(form('New transaction')).toBeNull()

    await press('Add transaction')
    server.status = sessionAnswer(ANA)
    await press('I’ve subscribed', sheet()!)
    await pass(300)
    expect(sheet()).toBeNull()
    expect(form('New transaction')).not.toBeNull()
  })

  it('says what [I’ve subscribed] found when there is nothing yet, and opens nothing', async () => {
    await anaOverOpens()
    await press('Add transaction')
    await press('I’ve subscribed', sheet()!)
    expect(within(sheet()!).getByText('No subscription found for this account yet.')).toBeTruthy()
    expect(form('New transaction')).toBeNull()
  })

  it('never brings it up without a press of the person’s', async () => {
    const source = await anaOverOpens()
    pressed(false)
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
    await pass(300)
    expect(sheet()).toBeNull()
    expect(form('New transaction')).toBeNull()
    expect(source.calls.filter((call) => WRITES.test(call))).toEqual([])
  })
})

describe('a subscription Keel can’t check', () => {
  const checking = () => screen.queryByRole('alertdialog', { name: 'Keel can’t check your subscription right now' })

  it('says so with Try again, never where to buy one, and opens the form once Keel can check', async () => {
    // A paying person whose subscription the server could not read: the status leaves it out.
    server.status = sessionAnswer(ANA, { entitlement: undefined })
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    await press('Add transaction')
    expect(sheet()).toBeNull()
    expect(checking()).not.toBeNull()
    expect(form('New transaction')).toBeNull()
    await press('Try again', checking()!)
    expect(within(checking()!).getByText('Keel can’t check your subscription right now.')).toBeTruthy()
    server.status = sessionAnswer(ANA)
    await press('Try again', checking()!)
    await pass(300)
    expect(checking()).toBeNull()
    expect(form('New transaction')).not.toBeNull()
  })

  it('keeps a change’s form, closed, and says why it was not saved', async () => {
    server.status = sessionAnswer(ANA, { entitlement: undefined })
    const source = appSource(ledgerOf(ANA))
    openGate(source)
    await pass()
    fireEvent.click(screen.getByRole('button', { name: 'Transactions' }))
    await pass(300)
    fireEvent.click(screen.getAllByText(/Only in the ledger of/)[0]!)
    await pass(300)
    await press('Save changes', form('Edit transaction')!)
    await press('Not now', checking()!)
    expect(form('Edit transaction')).not.toBeNull()
    expect(shows('Not saved: Keel can’t check your subscription.')).toBe(true)
    expect(source.calls.filter((call) => WRITES.test(call))).toEqual([])
  })
})

describe('a payment, without a subscription', () => {
  it('opens to read, and its Save asks; closed, the form stays and says why it was not saved', async () => {
    const source = await anaOverOpens()
    const writes = () => source.calls.filter((call) => WRITES.test(call)).length
    fireEvent.click(screen.getByRole('button', { name: 'Transactions' }))
    await pass(300)
    fireEvent.click(screen.getAllByText(/Only in the ledger of/)[0]!)
    await pass(300)
    const opened = form('Edit transaction')
    expect(opened).not.toBeNull()
    await press('Save changes', opened!)
    expect(sheet()).not.toBeNull()
    await press('Not now', sheet()!)
    expect(form('Edit transaction')).toBe(opened)
    expect(shows(NOT_SAVED)).toBe(true)
    expect(screen.getByRole('button', { name: `Subscribe: ${NOT_SAVED}` })).toBeTruthy()
    expect(writes()).toBe(0)
  })
})

describe('a subscription that ends while a form is open', () => {
  it('keeps the form, and says why once the server has', async () => {
    server.status = sessionAnswer(ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    await press('Add transaction')
    expect(form('New transaction')).not.toBeNull()
    server.status = sessionAnswer(ANA, MONTH_OVER)
    server.other = () =>
      Promise.resolve(json({ error: 'A subscription is needed', code: 'subscription_required' }, 402))
    await act(async () => {
      await req('/api/expenses/transactions', { method: 'POST' }).catch(() => undefined)
    })
    await pass(300)
    expect(form('New transaction')).not.toBeNull()
    expect(shows(NOT_SAVED)).toBe(true)
  })
})

describe('Goals, without a subscription', () => {
  it('lets the levers be tried and says why nothing is kept, which no move of them asks about', async () => {
    await anaOverOpens()
    fireEvent.click(screen.getByRole('button', { name: 'Goals' }))
    await pass(500)
    expect(shows('Without a subscription, scenarios can’t be saved.')).toBe(true)
    expect(sheet()).toBeNull()
  })
})

describe('the line said over a form', () => {
  it('comes down once the person may write', async () => {
    await anaOverOpens()
    fireEvent.click(screen.getByRole('button', { name: 'Transactions' }))
    await pass(300)
    fireEvent.click(screen.getAllByText(/Only in the ledger of/)[0]!)
    await pass(300)
    await press('Save changes', form('Edit transaction')!)
    await press('Not now', sheet()!)
    expect(shows(NOT_SAVED)).toBe(true)
    // Subscribed by way of the line on the tab, under the form, not the one over it, which would take itself down.
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe', hidden: true }))
    await pass(300)
    server.status = sessionAnswer(ANA)
    await press('I’ve subscribed', sheet()!)
    await pass(300)
    expect(shows(NOT_SAVED)).toBe(false)
  })

  it('is not said of a write nobody pressed for', async () => {
    server.status = sessionAnswer(ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = sessionAnswer(ANA, MONTH_OVER)
    server.other = () =>
      Promise.resolve(json({ error: 'A subscription is needed', code: 'subscription_required' }, 402))
    // The app writing by itself, as the push check in Settings does: no press is behind it.
    pressed(false)
    await act(async () => {
      await req('/api/expenses/push', { method: 'POST' }).catch(() => undefined)
    })
    await pass(300)
    expect(shows(NOT_SAVED)).toBe(false)
  })
})

describe('the old address', () => {
  it('adds as ever, with nothing to subscribe to', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    await press('Add transaction')
    expect(sheet()).toBeNull()
    expect(form('New transaction')).not.toBeNull()
  })
})
