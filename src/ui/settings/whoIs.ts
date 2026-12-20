import type { Session } from '../access/sessionContext'
import { APPLE_HIDES, SIGNED_IN, SIGNED_IN_AS, signedInWith } from './sessionWords'

/** Who is signed in, in two lines: with what, where there is one way and it is known, and the address, where there is one. */
export function whoIs(
  { signIns }: Pick<Session, 'signIns'>,
  email: string | null,
): { label: string; detail: string | null } {
  const [only, another] = signIns ?? []
  const label = only && !another ? signedInWith(only.provider) : null
  if (!only || label === null) return { label: email ? SIGNED_IN_AS : SIGNED_IN, detail: email }
  return { label, detail: only.email ?? email ?? (only.provider === 'apple' ? APPLE_HIDES : null) }
}
