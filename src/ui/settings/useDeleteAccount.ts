import { useEffect, useState } from 'react'
import { fetchLeftToThem, type LeftToThem } from '#src/data/accountApi.ts'
import { proofShown, proofWaiting, type ProofOutcome } from '../access/accountDeleting'
import type { Session } from '../access/sessionContext'
import type { Provider } from '../access/signInWords'

/** A ledger carried over from the old address has an account named by its address, never `u<number>`. */
export const isCarriedOver = (account: string): boolean => !/^u\d+$/.test(account)

/** Undefined until the server has said whether a subscription of theirs still renews, and null when it could not. */
export function useLeftToThem(ask: boolean): LeftToThem | null | undefined {
  const [left, setLeft] = useState<LeftToThem | null | undefined>(undefined)
  useEffect(() => {
    if (!ask) return
    let active = true
    void fetchLeftToThem().then((found) => {
      if (active) setLeft(found)
    })
    return () => {
      active = false
    }
  }, [ask])
  return left
}

/**
 * The window, opened on what came back from confirming it is the person when the page was loaded for that (`noteProof`),
 * once: closing it and pressing again starts from the top.
 */
export function useDeleteWindow(): {
  opened: { returned: ProofOutcome | null } | null
  open: () => void
  close: () => void
} {
  const [opened, setOpened] = useState<{ returned: ProofOutcome | null } | null>(() => {
    const returned = proofWaiting()
    return returned ? { returned } : null
  })
  useEffect(() => {
    if (opened?.returned) proofShown()
  }, [opened])
  return { opened, open: () => setOpened({ returned: null }), close: () => setOpened(null) }
}

/** The first sign-in, which alone can confirm it is the person: its provider, and the address to show, if any. */
export function firstOf({ signIns }: Pick<Session, 'signIns'>): { provider: Provider; email: string | null } | null {
  const first = signIns?.find((signIn) => signIn.first) ?? (signIns?.length === 1 ? signIns[0] : undefined)
  if (first?.provider !== 'apple' && first?.provider !== 'google') return null
  return { provider: first.provider, email: first.email }
}
