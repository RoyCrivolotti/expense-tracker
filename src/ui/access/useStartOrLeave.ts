import { useState } from 'react'
import { STILL_SIGNED_IN } from '../settings/sessionWords'
import { signOut } from '../settings/endSession'
import { CANT_START, START_FAILED } from './newLedgerWords'
import type { Session } from './sessionContext'
import { startLedger } from './startLedger'

/** The two things the screen can do, one at a time, and what went wrong with the last of them. */
export function useStartOrLeave(
  { account, ask, signedOut }: Session,
  confirm: () => Promise<boolean>,
) {
  const [doing, setDoing] = useState<'start' | 'leave' | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)

  const start = async () => {
    setWrong(null)
    setDoing('start')
    const outcome = await startLedger()
    if (outcome === 'over') ask()
    // The app opens on the server's word that there is a ledger. Without it the press is made again, which is harmless.
    const open = outcome === 'started' && (await confirm())
    if (outcome === 'failed') setWrong(START_FAILED)
    else if (outcome === 'unreachable' || (outcome === 'started' && !open)) setWrong(CANT_START)
    setDoing(null)
  }

  const leave = async () => {
    setWrong(null)
    setDoing('leave')
    const outcome = await signOut(account)
    if (outcome === 'ended') signedOut('signed-out')
    else if (outcome === 'over') ask()
    else setWrong(STILL_SIGNED_IN)
    setDoing(null)
  }

  return { doing, wrong, start, leave }
}
