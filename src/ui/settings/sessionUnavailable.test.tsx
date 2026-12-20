/** Settings, Account at a host of the app's own sign-in, when the file of its section does not load. */
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CANT_REACH } from '#src/boot/startMessages.ts'
import { SessionContext, type Session } from '../access/sessionContext'
import { AccountView } from './AccountView'

vi.mock('./SessionSetting', () => {
  throw new Error('gone')
})
vi.mock('./AppVersionSetting', () => ({ AppVersionSetting: () => <p>version</p> }))
afterEach(() => vi.restoreAllMocks())

it('says so in its place, with a button, and leaves the rest of the view', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const nothing = () => undefined
  const session: Session = {
    account: 'u1',
    signIns: [],
    sessions: 1,
    onComputer: false,
    idleDays: 60,
    ask: nothing,
    signedOut: nothing,
  }
  render(
    <SessionContext value={session}>
      <AccountView ownerAccess={undefined} accountEmail={null} />
    </SessionContext>,
  )
  expect(await screen.findByText(CANT_REACH)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(screen.getByText('version')).toBeInTheDocument()
})
