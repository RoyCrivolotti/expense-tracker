import { Suspense, useContext } from 'react'
import { SessionContext } from '../access/sessionContext'
import { chunked } from '../components/chunked'
import { AccessRequestsSetting } from './AccessRequestsSetting'
import { AccountSetting } from './AccountSetting'
import { AppVersionSetting } from './AppVersionSetting'

/** A chunk of its own: at the old address Settings never asks for it. */
const sessionSetting = chunked(
  () => import('./SessionSetting'),
  (found) => found.SessionSetting,
)

export function AccountView({
  ownerAccess,
  accountEmail,
}: {
  ownerAccess: { pendingCount: number } | undefined
  accountEmail: string | null | undefined
}) {
  const session = useContext(SessionContext)
  return (
    <>
      {session ? (
        <Suspense>
          <sessionSetting.Component session={session} email={accountEmail ?? null} />
        </Suspense>
      ) : accountEmail ? (
        <AccountSetting email={accountEmail} />
      ) : null}
      {ownerAccess ? <AccessRequestsSetting pendingCount={ownerAccess.pendingCount} /> : null}
      <AppVersionSetting />
    </>
  )
}
