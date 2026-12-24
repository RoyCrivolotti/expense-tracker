import { useContext } from 'react'
import { SessionContext } from '../access/sessionContext'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { chunked } from '../components/chunked'
import { CardUnavailable } from '../components/ChunkFallbacks'
import { AccessRequestsSetting } from './AccessRequestsSetting'
import { AccountSetting } from './AccountSetting'
import { AppVersionSetting } from './AppVersionSetting'
import type { ExpenseModel } from '../useExpenseData'

/** A chunk of its own: at the old address Settings never asks for it. */
const sessionSetting = chunked(
  () => import('./SessionSetting'),
  (found) => found.SessionSetting,
)

export function AccountView({
  ownerAccess,
  accountEmail,
  model,
}: {
  ownerAccess: { pendingCount: number } | undefined
  accountEmail: string | null | undefined
  /** For the export offered before deleting the account. */
  model?: ExpenseModel | undefined
}) {
  const session = useContext(SessionContext)
  return (
    <>
      {session ? (
        <ChunkBoundary fallback={(retry) => <CardUnavailable retry={retry} />}>
          <sessionSetting.Component session={session} email={accountEmail ?? null} model={model} />
        </ChunkBoundary>
      ) : accountEmail ? (
        <AccountSetting email={accountEmail} />
      ) : null}
      {ownerAccess ? <AccessRequestsSetting pendingCount={ownerAccess.pendingCount} /> : null}
      <AppVersionSetting />
    </>
  )
}
