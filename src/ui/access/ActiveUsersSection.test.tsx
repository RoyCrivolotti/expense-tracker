import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActiveAccessUser } from '#src/data/accessApi.ts'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { ActiveUsersSection } from './ActiveUsersSection'

const api = vi.hoisted(() => ({
  fetchAccessGroups: vi.fn(),
  revokeAccessUser: vi.fn(),
  updateUserGroupGrants: vi.fn(),
}))

// The access API is the live one; these never reach a server.
vi.mock('#src/data/accessApi.ts', () => api)

const GROUPS = [
  { id: 'expenses', label: 'Expense Tracker' },
  { id: 'finance', label: 'Financial documents' },
] as const

function person(email: string): ActiveAccessUser {
  return {
    email,
    grantedAt: '2026-01-05T10:00:00Z',
    grantedBy: 'owner@example.com',
    lastSeenAt: null,
    isOwner: false,
    groups: { expenses: true, finance: false, legacy: false, oncall: false },
  }
}

function Screen({ initial }: { initial: ActiveAccessUser[] }) {
  const [users, setUsers] = useState(initial)
  return <ActiveUsersSection users={users} onChange={setUsers} />
}

async function renderPeople(...emails: string[]) {
  render(<Screen initial={emails.map(person)} />)
  await screen.findAllByLabelText('Financial documents')
}

/** Revoke all on one person's card, answered yes. */
function revokeAll(email: string) {
  fireEvent.click(within(card(email)).getByRole('button', { name: 'Revoke all' }))
  fireEvent.click(within(sheet()).getByRole('button', { name: 'Remove access' }))
}

/** The next revoke answers only when `finish` is called. */
function slowRevoke(email: string) {
  let finish: () => void = () => undefined
  api.revokeAccessUser.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ email, revoked: true, dataPurged: true })
      }),
  )
  return { finish: () => finish() }
}

const card = (email: string) => screen.getByText(email).closest('li') as HTMLElement
const sheet = () => screen.getByRole('alertdialog')

describe('ActiveUsersSection', () => {
  let confirmSpy: { mockRestore: () => void }

  beforeEach(() => {
    api.fetchAccessGroups.mockResolvedValue({ groups: GROUPS })
    api.revokeAccessUser.mockReset()
    api.updateUserGroupGrants.mockReset()
    confirmSpy = vi.spyOn(window, 'confirm')
  })

  afterEach(() => {
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
    setMotionDisabledForTests(true)
  })

  it('says when each person was last active, or that they have not used the app yet', async () => {
    render(
      <Screen
        initial={[person('sam@example.com'), { ...person('alex@example.com'), lastSeenAt: '2026-01-06T10:00:00Z' }]}
      />,
    )
    await screen.findAllByLabelText('Financial documents')
    expect(within(card('sam@example.com')).getByText('No app activity yet')).toBeTruthy()
    expect(within(card('alex@example.com')).getByText(/^Last active /)).toBeTruthy()
  })

  it('asks before Revoke all, says what is deleted, and does nothing on Cancel', async () => {
    await renderPeople('sam@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Revoke all' }))

    expect(within(sheet()).getByRole('heading').textContent).toBe('Remove all access?')
    expect(
      within(sheet()).getByText(
        /sam@example.com loses every group\. Everything they keep in Expense Tracker \(expenses, receipts, goals, net worth\) will be deleted permanently\./,
      ),
    ).toBeTruthy()
    expect(
      within(sheet()).getByText(
        'Their device’s saved copy is wiped when it next connects. Backups age out on their own.',
      ),
    ).toBeTruthy()

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(api.revokeAccessUser).not.toHaveBeenCalled()
    expect(screen.getByText('sam@example.com')).toBeTruthy()
  })

  it('revokes once on a yes, even when the leaving sheet is answered twice, and takes the card away', async () => {
    setMotionDisabledForTests(false)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      api.revokeAccessUser.mockResolvedValue({ email: 'sam@example.com', revoked: true, dataPurged: true })
      await renderPeople('sam@example.com', 'alex@example.com')
      fireEvent.click(within(card('sam@example.com')).getByRole('button', { name: 'Revoke all' }))

      const yes = within(sheet()).getByRole('button', { name: 'Remove access' })
      fireEvent.click(yes)
      // Still on screen while it leaves; a second tap there must not revoke twice.
      expect(sheet().closest('[inert]')).toBeTruthy()
      fireEvent.click(yes)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(EXIT_MS.sheet + 50)
      })
      expect(api.revokeAccessUser).toHaveBeenCalledTimes(1)
      expect(api.revokeAccessUser).toHaveBeenCalledWith('sam@example.com')
      expect(screen.queryByText('sam@example.com')).toBeNull()
      expect(screen.getByText('alex@example.com')).toBeTruthy()
      expect(screen.queryByRole('alertdialog')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a second removal that answered first, when the first answers later', async () => {
    const first = slowRevoke('sam@example.com')
    api.revokeAccessUser.mockResolvedValueOnce({ email: 'alex@example.com', revoked: true, dataPurged: true })
    await renderPeople('sam@example.com', 'alex@example.com', 'kim@example.com')

    revokeAll('sam@example.com')
    expect(within(card('sam@example.com')).getByRole('button', { name: 'Revoking…' })).toBeTruthy()
    revokeAll('alex@example.com')
    await waitFor(() => expect(screen.queryByText('alex@example.com')).toBeNull())

    act(() => first.finish())
    await waitFor(() => expect(screen.queryByText('sam@example.com')).toBeNull())
    expect(screen.queryByText('alex@example.com')).toBeNull()
    expect(screen.getByText('kim@example.com')).toBeTruthy()
  })

  it('keeps a group change made while a removal runs, once the removal answers', async () => {
    const first = slowRevoke('sam@example.com')
    api.updateUserGroupGrants.mockResolvedValue({
      email: 'alex@example.com',
      groups: { expenses: true, finance: true, legacy: false, oncall: false },
    })
    await renderPeople('sam@example.com', 'alex@example.com')

    revokeAll('sam@example.com')
    fireEvent.click(within(card('alex@example.com')).getByLabelText('Financial documents'))
    await waitFor(() =>
      expect(within(card('alex@example.com')).getByLabelText<HTMLInputElement>('Financial documents').checked).toBe(
        true,
      ),
    )

    act(() => first.finish())
    await waitFor(() => expect(screen.queryByText('sam@example.com')).toBeNull())
    expect(within(card('alex@example.com')).getByLabelText<HTMLInputElement>('Financial documents').checked).toBe(true)
  })

  it('moves keyboard focus to the next Revoke all once a card goes, or the one before, never the owner, then the list', async () => {
    api.revokeAccessUser.mockImplementation((email: string) =>
      Promise.resolve({ email, revoked: true, dataPurged: true }),
    )
    const owner = { ...person('owner@example.com'), isOwner: true }
    render(
      <Screen initial={[owner, person('sam@example.com'), person('alex@example.com'), person('kim@example.com')]} />,
    )
    await screen.findAllByLabelText('Financial documents')
    const revokeOf = (email: string) => within(card(email)).getByRole('button', { name: 'Revoke all' })

    revokeAll('alex@example.com')
    await waitFor(() => expect(screen.queryByText('alex@example.com')).toBeNull())
    expect(document.activeElement).toBe(revokeOf('kim@example.com'))

    revokeAll('kim@example.com')
    await waitFor(() => expect(screen.queryByText('kim@example.com')).toBeNull())
    expect(document.activeElement).toBe(revokeOf('sam@example.com'))

    revokeAll('sam@example.com')
    await waitFor(() => expect(screen.queryByText('sam@example.com')).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('list'))
  })

  it('moves focus to the empty line once nobody is left', async () => {
    api.revokeAccessUser.mockResolvedValue({ email: 'sam@example.com', revoked: true, dataPurged: true })
    await renderPeople('sam@example.com')
    revokeAll('sam@example.com')
    await waitFor(() => expect(screen.queryByText('sam@example.com')).toBeNull())
    expect(document.activeElement).toBe(screen.getByText('No active users yet.'))
  })

  it('moves focus on when it is still on the leaving question, as WebKit keeps it there', async () => {
    setMotionDisabledForTests(false)
    api.revokeAccessUser.mockResolvedValue({ email: 'sam@example.com', revoked: true, dataPurged: true })
    await renderPeople('sam@example.com', 'alex@example.com')
    fireEvent.click(within(card('sam@example.com')).getByRole('button', { name: 'Revoke all' }))
    const yes = within(sheet()).getByRole('button', { name: 'Remove access' })
    yes.focus()
    fireEvent.click(yes)
    await waitFor(() => expect(screen.queryByText('sam@example.com')).toBeNull())
    expect(document.activeElement).toBe(within(card('alex@example.com')).getByRole('button', { name: 'Revoke all' }))
  })

  it('leaves focus where the owner moved it while a removal ran', async () => {
    const first = slowRevoke('sam@example.com')
    await renderPeople('sam@example.com', 'alex@example.com')
    revokeAll('sam@example.com')
    const elsewhere = within(card('alex@example.com')).getByLabelText('Financial documents')
    elsewhere.focus()

    act(() => first.finish())
    await waitFor(() => expect(screen.queryByText('sam@example.com')).toBeNull())
    expect(document.activeElement).toBe(elsewhere)
  })

  it('says why on the card when the server refuses, and keeps the person', async () => {
    api.revokeAccessUser.mockRejectedValue(new Error('Active user not found'))
    await renderPeople('sam@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Revoke all' }))
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Remove access' }))

    const alert = await within(card('sam@example.com')).findByRole('alert')
    expect(alert.textContent).toBe('Active user not found')
    expect(screen.getByRole('button', { name: 'Revoke all' })).toBeTruthy()
  })

  it('asks before unticking Expense Tracker, and removes only that group on a yes', async () => {
    api.updateUserGroupGrants.mockResolvedValue({
      email: 'sam@example.com',
      groups: { expenses: false, finance: false, legacy: false, oncall: false },
    })
    await renderPeople('sam@example.com')
    const expenses = screen.getByLabelText<HTMLInputElement>('Expense Tracker')
    fireEvent.click(expenses)

    expect(within(sheet()).getByRole('heading').textContent).toBe('Remove Expense Tracker access?')
    expect(
      within(sheet()).getByText(
        /^Everything sam@example.com keeps in Expense Tracker \(expenses, receipts, goals, net worth\) .* Their other groups stay\.$/,
      ),
    ).toBeTruthy()
    expect(expenses.checked).toBe(true)
    expect(api.updateUserGroupGrants).not.toHaveBeenCalled()

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(expenses.checked).toBe(false))
    expect(api.updateUserGroupGrants).toHaveBeenCalledWith('sam@example.com', { expenses: false })
  })

  it('changes other groups at once, without a question, and says why when that fails', async () => {
    api.updateUserGroupGrants.mockRejectedValue(new Error('Network down'))
    await renderPeople('sam@example.com')
    fireEvent.click(screen.getByLabelText('Financial documents'))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(api.updateUserGroupGrants).toHaveBeenCalledWith('sam@example.com', { finance: true })
    expect((await screen.findByRole('alert')).textContent).toBe('Network down')
  })

  it('says there is nobody left once the last person is removed', async () => {
    api.revokeAccessUser.mockResolvedValue({ email: 'sam@example.com', revoked: true, dataPurged: true })
    await renderPeople('sam@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Revoke all' }))
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Remove access' }))
    expect(await screen.findByText('No active users yet.')).toBeTruthy()
  })
})
