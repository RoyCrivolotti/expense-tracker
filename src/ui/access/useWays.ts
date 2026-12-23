import { useCallback, useEffect, useState } from 'react'
import { ACCESS_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { req } from '#src/data/apiClient.ts'
import { PROVIDERS, type Provider } from './signInWords'

interface Ways {
  providers: readonly Provider[]
  /** Apple's reviewer may sign in with a code. */
  review: boolean
}

/** What a host that cannot be asked is taken to offer: both buttons, and no code. */
const GUESSED: Ways = { providers: PROVIDERS, review: false }

async function askWays(): Promise<Ways> {
  const sent = await req<{ providers?: unknown; review?: unknown } | null>('/api/auth/ways')
  const offered = Array.isArray(sent?.providers) ? sent.providers : []
  return { providers: PROVIDERS.filter((provider) => offered.includes(provider)), review: sent?.review === true }
}

/**
 * The ways this host offers, null until it has said, and whether it takes a reviewer's code. A host that cannot be asked,
 * or does not say in time, is taken to offer both buttons and no code: a press then says what is wrong. While it is
 * asked again, what it said before stays.
 */
export function useWays(): {
  ways: readonly Provider[] | null
  review: boolean
  asking: boolean
  askAgain: () => void
} {
  const [offered, setOffered] = useState<Ways | null>(null)
  const [asking, setAsking] = useState(true)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let active = true
    void within(
      askWays().catch(() => GUESSED),
      ACCESS_ANSWER_MS,
      GUESSED,
    ).then((said) => {
      if (!active) return
      setOffered(said)
      setAsking(false)
    })
    return () => {
      active = false
    }
  }, [asked])
  const askAgain = useCallback(() => {
    setAsking(true)
    setAsked((n) => n + 1)
  }, [])
  return { ways: offered?.providers ?? null, review: offered?.review ?? false, asking, askAgain }
}
