/**
 * Settings, Account: deleting the account, from the press to the screen after. The breaking cases are the ones where the
 * person must not be told something untrue: nothing deleted when it may have been, or done when it was not. The server is
 * stood in for at the edge of the page (`accountApi.ts`, the trip's start), with invented people and dates.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteAccountHere } from '#src/data/accountHere.ts'
import type { Deleted, LeftToThem } from '#src/data/accountApi.ts'
import { noteProof, proofShown, proofWaiting, showDeleted, useDeleted } from '../access/accountDeleting'
import type { Session } from '../access/sessionContext'
import type { SignInProblem } from '../access/signInWords'
import type { ExpenseModel } from '../expenseModel'
import { makeDataset } from '#src/testing/factories.ts'
import { DeleteAccountSetting } from './DeleteAccountSetting'
import { FORGET_MS } from './DeleteAccountWindow'
import * as words from './deleteWords'
import { APPLE_SUBSCRIPTIONS } from './useManage'

const api = vi.hoisted(() => ({
  left: vi.fn<() => Promise<LeftToThem | null>>(),
  remove: vi.fn<() => Promise<Deleted>>(),
  check: vi.fn<() => Promise<'gone' | 'there' | 'unknown'>>(),
  startProof: vi.fn<(provider: string) => Promise<SignInProblem>>(),
  inTheApp: vi.fn(() => false),
  manageInApp: vi.fn(() => Promise.resolve({ outcome: 'managed' })),
  download: vi.fn(),
  drop: vi.fn<() => Promise<void>>(),
}))
vi.mock('#src/native/keelChannel.ts', () => ({ inTheApp: api.inTheApp }))
vi.mock('#src/native/storeOps.ts', () => ({ manageInApp: api.manageInApp }))
vi.mock('#src/data/exportCsv.ts', () => ({ downloadTransactionsCsv: api.download }))
vi.mock('#src/data/accountApi.ts', () => ({
  fetchLeftToThem: api.left,
  deleteAccount: api.remove,
  checkDeleted: api.check,
}))
vi.mock('../access/signInFlow', () => ({ startProof: api.startProof }))
vi.mock('../access/dropKept', () => ({ dropEverything: api.drop }))

const NONE: LeftToThem = { renewing: [], captureKey: false }
const RENEWS: LeftToThem = {
  renewing: [{ productId: 'keel.yearly', renewsAt: '2027-01-12T12:00:00.000Z', status: 1 }],
  captureKey: false,
}
const DONE: Extract<Deleted, { outcome: 'deleted' }> = {
  outcome: 'deleted',
  renewing: [],
  captureKey: false,
  photosLeft: 0,
  appleTold: true,
}

let session: Session
const ask = vi.fn()
const signedOut = vi.fn()

/** The screen the gate would show in place of everything, as it does with `useDeleted`. */
function Gate({ children }: { children: React.ReactNode }) {
  const deleted = useDeleted()
  return <>{deleted ? deleted(null) : children}</>
}

function open(props: Partial<{ off: boolean; who: Partial<Session>; model: ExpenseModel }> = {}) {
  session = {
    account: 'u7',
    signIns: [{ provider: 'google', email: 'name@example.com', first: true }],
    sessions: 1,
    onComputer: false,
    ask,
    signedOut,
    ...props.who,
  }
  return render(
    <Gate>
      <DeleteAccountSetting session={session} model={props.model} off={props.off ?? false} />
    </Gate>,
  )
}

const sheet = () => screen.getByRole('alertdialog')
const press = (
  name: string | RegExp,
  where: HTMLElement = document.body,
) => fireEvent.click(within(where).getByRole('button', { name }))
const pressDelete = () => press(/^Delete account$/)

async function toMain() {
  pressDelete()
  await screen.findByRole('heading', { name: words.MAIN_TITLE })
}

/** Back from the trip with a proof: the window opens on the last question. */
async function backWithProof(left: LeftToThem = NONE) {
  api.left.mockResolvedValue(left)
  noteProof({ proved: true })
  open()
  await screen.findByRole('heading', { name: words.LAST_TITLE })
  // The red button waits for the sheet to stand still.
  await waitFor(() => expect(within(sheet()).getByRole('button', { name: 'Delete account' })).toBeEnabled())
  await waitFor(() =>
    expect(within(sheet()).getByRole('button', { name: 'Delete account' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    ),
  )
}

beforeEach(() => {
  noteAccountHere('u7')
  api.left.mockReset().mockResolvedValue(NONE)
  api.remove.mockReset()
  api.check.mockReset()
  api.startProof.mockReset()
  api.inTheApp.mockReset().mockReturnValue(false)
  api.manageInApp.mockClear()
  api.download.mockReset()
  api.drop.mockReset().mockResolvedValue(undefined)
  ask.mockReset()
  signedOut.mockReset()
})

afterEach(() => {
  act(() => showDeleted(null))
  proofShown()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the part in Settings', () => {
  it('says what pressing does, and that a subscription goes on when one renews', async () => {
    open()
    expect(screen.getByText(words.DELETES)).toBeInTheDocument()
    api.left.mockResolvedValue(RENEWS)
    open()
    expect(await screen.findByText(words.DELETES_RENEWING)).toBeInTheDocument()
  })

  it('a ledger from the old address cannot be deleted here, and nothing is asked', () => {
    open({ who: { account: 'ana@example.com' } })
    expect(screen.getByText(words.CARRIED_OVER)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete account$/ })).toBeNull()
    expect(api.left).not.toHaveBeenCalled()
  })

  it('off, the button stays in sight and opens nothing', async () => {
    open({ off: true })
    expect(screen.getByRole('button', { name: /^Delete account$/ })).toHaveAttribute('aria-disabled', 'true')
    pressDelete()
    await act(() => Promise.resolve())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('on a saved copy, asks nothing of the server', () => {
    open({ who: { sessions: undefined } })
    expect(api.left).not.toHaveBeenCalled()
  })
})

describe('what deleting means, and the trip', () => {
  it('says the three points, asks for the first sign-in, and Cancel closes it', async () => {
    open()
    await toMain()
    // On its title rather than Export, which a small phone would scroll the title away to show, and it stays there. The
    // title is drawn a moment before the window's effects run, so focus is waited for.
    const title = screen.getByRole('heading', { name: words.MAIN_TITLE })
    await waitFor(() => expect(title).toHaveFocus())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(title).toHaveFocus()
    // It is above what scrolls, and sticks where the whole sheet has to.
    expect(title.parentElement).toBe(sheet())
    expect(getComputedStyle(title).position).toBe('sticky')
    for (const point of words.POINTS) expect(within(sheet()).getByText(point)).toBeInTheDocument()
    expect(within(sheet()).queryByText(words.SHORTCUT_POINT)).toBeNull()
    expect(within(sheet()).getByText(words.confirmWith('google', 'name@example.com'))).toBeInTheDocument()
    press('Cancel', sheet())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it.each([
    ['running', 'google', 'Google'],
    ['over', 'apple', 'Apple'],
  ] as const)(
    'says the note of a free month that is %s stays a year, for its %s account',
    async (state, provider, name) => {
      api.left.mockResolvedValue({ renewing: [], captureKey: true })
      const month = { state, began: '2026-12-20T10:00:00.000Z', ends: '2027-01-20T10:00:00.000Z' }
      open({ who: { freeMonth: month, signIns: [{ provider, email: null, first: true }] } })
      await toMain()
      const point = `Keel remembers for one year that this ${name} account had its free month.`
      const listed = within(sheet())
        .getAllByRole('listitem')
        .map((item) => item.textContent)
      // The fourth point, before the Shortcut's.
      expect(listed).toEqual([...words.POINTS, point, words.SHORTCUT_POINT])
    },
  )

  it.each([
    ['never began', { state: 'none' }],
    ['could not be read', undefined],
  ] as const)('says nothing of a free month that %s', async (_, freeMonth) => {
    open({ who: { freeMonth } })
    await toMain()
    expect(within(sheet()).queryByText(/had its free month/)).toBeNull()
  })

  it('names a Shortcut, and a subscription that is cancelled and still runs', async () => {
    api.left.mockResolvedValue({ renewing: [], captureKey: true })
    open({
      who: { entitlement: { entitled: true, renews: false, until: '2099-01-12T12:00:00.000Z' } },
    })
    await toMain()
    expect(within(sheet()).getByText(words.SHORTCUT_POINT)).toBeInTheDocument()
    expect(within(sheet()).getByText(words.alreadyCancelled('2099-01-12T12:00:00.000Z'))).toBeInTheDocument()
  })

  it.each([
    ['a period that is over', { entitled: true, renews: false, until: '2001-01-12T12:00:00.000Z' }],
    // Apple goes on charging: "Apple won't charge you again" would be untrue.
    ['one that renews', { entitled: true, renews: true, until: '2099-01-12T12:00:00.000Z' }],
    ['one whose renewal is not known', { entitled: true, until: '2099-01-12T12:00:00.000Z' }],
    // Keel's own free month runs out as a cancelled subscription would, and is none.
    ['a free month', { state: 'free_month', entitled: true, renews: false, until: '2099-01-12T12:00:00.000Z' }],
    ['free access', { state: 'free', entitled: true, renews: false, until: '2099-01-12T12:00:00.000Z' }],
  ] as const)('%s is not said to be cancelled', async (_, entitlement) => {
    open({ who: { entitlement } })
    await toMain()
    expect(within(sheet()).queryByText(/already cancelled/)).toBeNull()
  })

  it('goes to Apple with an Apple first sign-in, and says no address where Apple hid it', async () => {
    api.startProof.mockReturnValue(new Promise(() => undefined))
    open({ who: { signIns: [{ provider: 'apple', email: null, first: true }] } })
    await toMain()
    expect(within(sheet()).getByText(words.confirmWith('apple', null))).toBeInTheDocument()
    press('Continue with Apple', sheet())
    expect(api.startProof).toHaveBeenCalledWith('apple')
    expect(await within(sheet()).findByText('Opening Apple…')).toBeInTheDocument()
    expect(within(sheet()).getByRole('button', { name: 'Continue with Apple' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('a trip that could not start says so over the button, and nothing was deleted', async () => {
    api.startProof.mockResolvedValue({ line: 'provider-down', provider: 'google' })
    open()
    await toMain()
    press('Continue with Google', sheet())
    expect(await within(sheet()).findByText(words.problemLine('provider-down', 'google'))).toBeInTheDocument()
    expect(api.remove).not.toHaveBeenCalled()
  })

  it('with no first sign-in it can use, the button is off and pressing it starts nothing', async () => {
    open({ who: { signIns: [{ provider: 'dev', email: null }] } })
    await toMain()
    press('Continue with Google', sheet())
    expect(api.startProof).not.toHaveBeenCalled()
  })

  it('back from a trip that went wrong, opens on the sheet before it with the line', async () => {
    noteProof({ proved: false, problem: { line: 'different-account' } })
    open()
    expect(await screen.findByText(words.problemLine('different-account', 'google'))).toBeInTheDocument()
    expect(proofWaiting()).toBeNull()
  })
})

describe('the subscription first', () => {
  it('when it renews, says when Apple charges, and goes on without cancelling', async () => {
    api.left.mockResolvedValue(RENEWS)
    open()
    pressDelete()
    expect(await screen.findByRole('heading', { name: words.SUBSCRIPTION_TITLE })).toBeInTheDocument()
    expect(within(sheet()).getByText(words.renewsLine('2027-01-12T12:00:00.000Z'))).toBeInTheDocument()
    press(words.WITHOUT_CANCELLING, sheet())
    expect(await screen.findByRole('heading', { name: words.MAIN_TITLE })).toHaveFocus()
  })

  it('a payment that failed is said as such', async () => {
    api.left.mockResolvedValue({ renewing: [{ productId: 'p', renewsAt: null, status: 3 }], captureKey: false })
    open()
    pressDelete()
    expect(await screen.findByText(words.PAYMENT_FAILED)).toBeInTheDocument()
  })

  it('when Keel cannot tell, says so', async () => {
    api.left.mockResolvedValue(null)
    open()
    pressDelete()
    expect(await screen.findByText(words.CANT_CHECK)).toBeInTheDocument()
  })

  it('opens Apple’s page in the press, and asks again once the person is back', async () => {
    const opened = vi.fn()
    vi.stubGlobal('open', opened)
    api.left.mockResolvedValue(RENEWS)
    open()
    pressDelete()
    await screen.findByRole('heading', { name: words.SUBSCRIPTION_TITLE })
    press(words.MANAGE, sheet())
    expect(opened).toHaveBeenCalledWith(APPLE_SUBSCRIPTIONS, '_blank', 'noopener')
    // Still renewing when they come back: Keel may hear of it late.
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(await screen.findByText(words.backStillRenews('2027-01-12T12:00:00.000Z'))).toBeInTheDocument()
    api.left.mockResolvedValue(NONE)
    press(words.MANAGE, sheet())
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(await screen.findByText(words.BACK_CANCELLED)).toBeInTheDocument()
    press(words.CONTINUE, sheet())
    expect(await screen.findByRole('heading', { name: words.MAIN_TITLE })).toBeInTheDocument()
  })

  it('a look at another tab that did not go to Apple asks nothing', async () => {
    api.left.mockResolvedValue(RENEWS)
    open()
    pressDelete()
    await screen.findByRole('heading', { name: words.SUBSCRIPTION_TITLE })
    const asked = api.left.mock.calls.length
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(() => Promise.resolve())
    expect(api.left.mock.calls.length).toBe(asked)
  })
})

describe('the last question', () => {
  it('deletes, shows what is left to do in place of the app, and closes the session here', async () => {
    api.remove.mockResolvedValue({ ...DONE, captureKey: true, photosLeft: null, appleTold: false })
    await backWithProof()
    press('Delete account', sheet())
    expect(await screen.findByRole('heading', { name: words.DELETED_TITLE })).toHaveFocus()
    for (const line of [words.DELETED_TEXT, words.PHOTOS_LEFT, words.DELETED_SHORTCUT, words.APPLE_NOT_TOLD])
      expect(screen.getByText(line)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: words.MANAGE })).toBeNull()
    expect(signedOut).toHaveBeenCalledWith('removed')
    press(words.DONE)
    await waitFor(() => expect(screen.queryByRole('heading', { name: words.DELETED_TITLE })).toBeNull())
  })

  it('says so only once this browser has forgotten them', async () => {
    let forgotten: () => void = () => undefined
    api.drop.mockReturnValue(new Promise((resolve) => (forgotten = resolve)))
    api.remove.mockResolvedValue(DONE)
    await backWithProof()
    press('Delete account', sheet())
    await waitFor(() => expect(api.drop).toHaveBeenCalled())
    await act(() => Promise.resolve())
    expect(screen.queryByRole('heading', { name: words.DELETED_TITLE })).toBeNull()
    expect(within(sheet()).getByRole('button', { name: words.DELETING })).toBeInTheDocument()
    expect(signedOut).not.toHaveBeenCalled()
    act(() => forgotten())
    expect(await screen.findByRole('heading', { name: words.DELETED_TITLE })).toBeInTheDocument()
    expect(signedOut).toHaveBeenCalledWith('removed')
  })

  it('says so anyway when the browser does not answer, after a few seconds', async () => {
    api.drop.mockReturnValue(new Promise(() => undefined))
    api.remove.mockResolvedValue(DONE)
    await backWithProof()
    vi.useFakeTimers()
    press('Delete account', sheet())
    await act(() => vi.advanceTimersByTimeAsync(FORGET_MS - 1))
    expect(api.drop).toHaveBeenCalled()
    expect(screen.queryByRole('heading', { name: words.DELETED_TITLE })).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByRole('heading', { name: words.DELETED_TITLE })).toBeInTheDocument()
    expect(signedOut).toHaveBeenCalledWith('removed')
  })

  it('says a subscription still runs before and after, with the way to cancel it standing out', async () => {
    api.remove.mockResolvedValue({ ...DONE, renewing: RENEWS.renewing })
    await backWithProof(RENEWS)
    expect(within(sheet()).getByText(words.STILL_RUNNING[0])).toBeInTheDocument()
    press('Delete account', sheet())
    await screen.findByRole('heading', { name: words.DELETED_TITLE })
    expect(screen.getByText(words.STILL_RUNNING[0])).toBeInTheDocument()
    expect(screen.queryByText(words.PHOTOS_LEFT)).toBeNull()
    const [manage, done] = screen
      .getAllByRole('button')
      .filter((b) => [words.MANAGE, words.DONE].includes(b.textContent ?? ''))
    expect([manage?.textContent, done?.textContent]).toEqual([words.MANAGE, words.DONE])
  })

  it('pressed twice, sends one deletion', async () => {
    let answer: (done: Deleted) => void = () => undefined
    api.remove.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await backWithProof()
    press('Delete account', sheet())
    expect(await within(sheet()).findByRole('button', { name: words.DELETING })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    press(words.DELETING, sheet())
    press('Cancel', sheet())
    expect(api.remove).toHaveBeenCalledTimes(1)
    expect(sheet()).toBeInTheDocument()
    act(() => answer(DONE))
    expect(await screen.findByRole('heading', { name: words.DELETED_TITLE })).toBeInTheDocument()
  })

  it.each([
    ['nothing_deleted', 'keel-error'],
    ['not_set_up', 'keel-error'],
    ['carried_over', 'carried-over'],
  ] as const)('a refusal with %s says %s, and nothing is closed', async (code, line) => {
    api.remove.mockResolvedValue({ outcome: 'refused', code })
    await backWithProof()
    press('Delete account', sheet())
    expect(await within(sheet()).findByText(words.problemLine(line, 'google'))).toBeInTheDocument()
    expect(signedOut).not.toHaveBeenCalled()
  })

  it('a proof that ran out goes back to confirming it again', async () => {
    api.remove.mockResolvedValue({ outcome: 'refused', code: 'proof_required' })
    await backWithProof()
    press('Delete account', sheet())
    expect(await screen.findByRole('heading', { name: words.MAIN_TITLE })).toBeInTheDocument()
    expect(await within(sheet()).findByText(words.problemLine('too-long', 'google'))).toBeInTheDocument()
  })

  it('an answer that says nothing is checked: still there is said so', async () => {
    api.remove.mockResolvedValue({ outcome: 'unknown' })
    api.check.mockResolvedValue('there')
    await backWithProof()
    press('Delete account', sheet())
    expect(await within(sheet()).findByText(words.problemLine('not-deleted', 'google'))).toBeInTheDocument()
  })

  it('and when the check cannot be made, it never guesses, and offers to try again', async () => {
    api.remove.mockResolvedValue({ outcome: 'unknown' })
    api.check.mockResolvedValue('unknown')
    await backWithProof()
    press('Delete account', sheet())
    expect(await within(sheet()).findByText(words.problemLine('unclear', 'google'))).toBeInTheDocument()
    expect(within(sheet()).getByRole('button', { name: words.TRY_AGAIN })).toBeInTheDocument()
  })

  it('found gone by the check, or by the answer, is done, with what renews unknown', async () => {
    for (const lost of [true, false]) {
      api.remove.mockResolvedValue(lost ? { outcome: 'unknown' } : { outcome: 'gone' })
      api.check.mockResolvedValue('gone')
      await backWithProof()
      press('Delete account', sheet())
      await screen.findByRole('heading', { name: words.DELETED_TITLE })
      expect(screen.getByText(words.DELETED_CANT_CHECK)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: words.MANAGE })).toBeInTheDocument()
      act(() => showDeleted(null))
      document.body.innerHTML = ''
    }
  })

  it('when nobody is signed in any more, closes the app without saying that the account was deleted', async () => {
    api.remove.mockResolvedValue({ outcome: 'signed-out', why: 'unsaid' })
    await backWithProof()
    press('Delete account', sheet())
    await waitFor(() => expect(signedOut).toHaveBeenCalledExactlyOnceWith('unsaid'))
  })

  it('leaves what is kept to the gate when somebody else has signed in meanwhile', async () => {
    api.remove.mockImplementation(() => {
      noteAccountHere('u8')
      return Promise.resolve({ outcome: 'signed-out', why: 'unsaid' })
    })
    await backWithProof()
    press('Delete account', sheet())
    await waitFor(() => expect(ask).toHaveBeenCalled())
    expect(signedOut).not.toHaveBeenCalled()
  })

  it('a page that is now somebody else’s sends nothing', async () => {
    await backWithProof()
    noteAccountHere('u8')
    press('Delete account', sheet())
    await waitFor(() => expect(ask).toHaveBeenCalled())
    expect(api.remove).not.toHaveBeenCalled()
  })
})

describe("Apple's reviewer", () => {
  it('goes on to the last question with no trip, which nothing could confirm, and deletes', async () => {
    api.remove.mockResolvedValue(DONE)
    open({ who: { signIns: [{ provider: 'review', email: null, first: true }] } })
    await toMain()
    // Nothing in the sheet names a provider they could confirm with.
    expect(sheet().textContent).not.toMatch(/Google|Apple/)
    expect(within(sheet()).queryByRole('button', { name: /^Continue with/ })).toBeNull()
    press(words.CONTINUE, sheet())
    await screen.findByRole('heading', { name: words.LAST_TITLE })
    expect(sheet().textContent).not.toMatch(/Google|Apple/)
    // Nor that they confirmed it was them.
    expect(within(sheet()).getByText(words.LAST_TEXT_UNCONFIRMED)).toBeInTheDocument()
    expect(within(sheet()).queryByText(words.LAST_TEXT)).toBeNull()
    await waitFor(() =>
      expect(within(sheet()).getByRole('button', { name: 'Delete account' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    )
    press('Delete account', sheet())
    await screen.findByRole('heading', { name: words.DELETED_TITLE })
    expect(api.startProof).not.toHaveBeenCalled()
    expect(api.remove).toHaveBeenCalledTimes(1)
  })
})

describe('everyone else is asked to confirm, as before', () => {
  it.each([
    ['one sign-in', [{ provider: 'google', email: 'name@example.com', first: true }]],
    ['one sign-in the server did not mark', [{ provider: 'google', email: 'name@example.com' }]],
    [
      'two sign-ins',
      [
        { provider: 'apple', email: null, first: true },
        { provider: 'google', email: 'name@example.com' },
      ],
    ],
    [
      'the review code as a later sign-in',
      [
        { provider: 'google', email: 'name@example.com', first: true },
        { provider: 'review', email: null },
      ],
    ],
  ])('with %s', async (_, signIns) => {
    open({ who: { signIns } })
    await toMain()
    const [first] = signIns
    expect(within(sheet()).getByRole('button', { name: /^Continue with/ })).toBeInTheDocument()
    expect(within(sheet()).queryByRole('button', { name: words.CONTINUE })).toBeNull()
    expect(
      within(sheet()).getByText(
        words.confirmWith(first?.provider === 'apple' ? 'apple' : 'google', first?.email ?? null),
      ),
    ).toBeInTheDocument()
  })
})

describe('on the way', () => {
  const model = { dataset: makeDataset() } as unknown as ExpenseModel

  it('offers the export first, which writes the file Settings, Data writes', async () => {
    open({ model })
    await toMain()
    expect(within(sheet()).getByText(words.EXPORT_DETAIL)).toBeInTheDocument()
    press(words.EXPORT, sheet())
    expect(api.download).toHaveBeenCalledWith(model.dataset, {})
  })

  it('says so when the file could not be written, and nothing is deleted', async () => {
    api.download.mockImplementation(() => {
      throw new Error('no room')
    })
    open({ model })
    await toMain()
    press(words.EXPORT, sheet())
    expect(await within(sheet()).findByRole('alert')).toHaveTextContent('Couldn’t save the file')
    expect(api.remove).not.toHaveBeenCalled()
  })

  it('a window kept offline has nothing to export from, and the button is off', async () => {
    open({ model: { ...model, exportAll: { count: 3, read: vi.fn() }, savedMonths: [] } as unknown as ExpenseModel })
    await toMain()
    expect(within(sheet()).getByRole('button', { name: words.EXPORT })).toHaveAttribute('aria-disabled', 'true')
  })

  it('in the iPhone app, Manage subscription opens its own sheet, and Keel asks again after it', async () => {
    api.inTheApp.mockReturnValue(true)
    api.remove.mockResolvedValue({ ...DONE, renewing: RENEWS.renewing })
    await backWithProof(RENEWS)
    const asked = api.left.mock.calls.length
    press(words.MANAGE, sheet())
    await waitFor(() => expect(api.left.mock.calls.length).toBe(asked + 1))
    expect(api.manageInApp).toHaveBeenCalledTimes(1)
    press('Delete account', sheet())
    await screen.findByRole('heading', { name: words.DELETED_TITLE })
    press(words.MANAGE)
    expect(api.manageInApp).toHaveBeenCalledTimes(2)
  })
})
