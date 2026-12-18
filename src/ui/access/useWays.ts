import { useCallback, useEffect, useState } from 'react'
import { ACCESS_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { req } from '#src/data/apiClient.ts'
import { PROVIDERS, type Provider } from './signInWords'

async function askWays(): Promise<readonly Provider[]> {
  const sent = await req<{ providers?: unknown } | null>('/api/auth/ways')
  const offered = Array.isArray(sent?.providers) ? sent.providers : []
  return PROVIDERS.filter((provider) => offered.includes(provider))
}

/**
 * The ways this host offers, null until it has said. A host that cannot be asked, or does not say in time, is taken to
 * offer both: a press then says what is wrong. While it is asked again, what it said before stays.
 */
export function useWays(): { ways: readonly Provider[] | null; asking: boolean; askAgain: () => void } {
  const [ways, setWays] = useState<readonly Provider[] | null>(null)
  const [asking, setAsking] = useState(true)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let active = true
    void within(
      askWays().catch(() => PROVIDERS),
      ACCESS_ANSWER_MS,
      PROVIDERS,
    ).then((offered) => {
      if (!active) return
      setWays(offered)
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
  return { ways, asking, askAgain }
}
