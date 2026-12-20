import { createContext } from 'react'
import type { SignIn } from '#src/data/accessApi.ts'
import type { EndedWhy } from '#src/data/endedWhy.ts'

/**
 * The person's session on a host of the app's own sign-in, for Settings. `signIns` and `sessions` are undefined while the
 * app is open on a saved copy, where the server has not said.
 */
export interface Session {
  account: string
  signIns: readonly SignIn[] | undefined
  sessions: number | undefined
  /** The session ends, and the saved copy goes, after 7 days without use. */
  onComputer: boolean
  /** How many days the session may go unused, as the server said it. Undefined until it has. */
  idleDays: number | undefined
  /** Asks the server again: both can have changed on another device since the app opened. */
  ask: () => void
  /** The server has ended the session: everything the browser keeps goes, and the app with it. */
  signedOut: (why: EndedWhy) => void
}

/** Null at the old address, where Cloudflare Access signs people in and out. */
export const SessionContext = createContext<Session | null>(null)
