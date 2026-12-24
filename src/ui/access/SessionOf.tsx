import { useMemo, type ReactNode } from 'react'
import { accountHere } from '#src/data/accountHere.ts'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { UNUSED_DAYS, countsDays } from '#src/data/unusedDays.ts'
import { SessionContext, type Session } from './sessionContext'

/** Tells what is inside of the session the app is open on, whether the server has named the person or a copy does. */
export function SessionOf({
  access,
  copyOwner,
  ask,
  signedOut,
  children,
}: {
  access: AccessStatusResponse | null
  copyOwner: string | null | undefined
  ask: Session['ask']
  signedOut: Session['signedOut']
  children: ReactNode
}) {
  // The browser's note says which address a copy is from, as it does for the copy itself (`personOfCopy`).
  const own = access ? access.via === 'session' : accountHere() !== null
  const account = access?.account ?? copyOwner
  const session = useMemo(() => {
    if (!own || !account) return null
    const onComputer = access ? access.idleDays === UNUSED_DAYS : countsDays(account)
    return {
      account,
      signIns: access?.signIns,
      sessions: access?.sessions,
      entitlement: access?.entitlement,
      freeMonth: access?.freeMonth,
      onComputer,
      ask,
      signedOut,
    }
  }, [own, account, access, ask, signedOut])
  return <SessionContext value={session}>{children}</SessionContext>
}
