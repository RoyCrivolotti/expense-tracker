import { useCallback, useEffect, useRef, useState } from 'react'
import { inTheApp } from '#src/native/keelChannel.ts'
import type { Entitlement } from '#src/data/accessApi.ts'
import { claimUnfinished, refreshWithApple, subscribe } from '#src/native/purchase.ts'
import { claimsSay, visitSays, type Outcome } from './purchaseOutcome'

const MINUTE = 60_000
/**
 * While Apple has a purchase the server could not answer for, it is claimed again after these waits, each from the try
 * before (about an hour in all), besides each return to the front; then the card says Keel stopped trying by itself.
 */
export const RETRY_AFTER_MS: readonly number[] = [1, 2, 4, 8, 16, 32].map((minutes) => minutes * MINUTE)

export interface Purchase {
  /** What the last purchase came to, until it is closed or something newer is said. */
  outcome: Outcome | null
  /** A purchase waits for approval, and the card that said so was closed: a quiet line says it still does. */
  waitingNoted: boolean
  /**
   * Opens the plans in the iPhone app. Resolves true once the server says the purchase is the person's and they may write.
   * `quietly`: for something the person tried, which goes on by itself then, so the thanks are only `thanked`.
   */
  buy: (quietly?: boolean) => Promise<boolean>
  /** Claims again what Apple has handed over and the server has not answered for. */
  tryNow: () => void
  close: () => void
}

/** One claim or purchase at a time, and only the newest one's answer is shown: a late one never replaces it. */
function useOneAtATime() {
  const running = useRef<Promise<unknown> | null>(null)
  const newest = useRef(0)
  /** Runs `work` once nothing else runs, and gives it a way to tell whether it is still the newest. */
  const queue = useCallback(async <T>(work: (newestYet: () => boolean) => Promise<T>): Promise<T> => {
    while (running.current) await running.current.catch(() => undefined)
    const mine = ++newest.current
    const job = work(() => newest.current === mine)
    running.current = job
    try {
      return await job
    } finally {
      if (running.current === job) running.current = null
    }
  }, [])
  const busy = () => running.current !== null
  /** Something newer was said (a press, a close): whatever runs now answers for nothing. */
  const supersede = () => void ++newest.current
  return { queue, busy, supersede }
}

/** Claims again after each wait while Apple has a purchase the server could not answer for, then stops. */
function useRetries(
  outcome: Outcome | null,
  claim: () => void,
  stop: () => void,
): void {
  const tries = useRef(0)
  const latest = useRef({ claim, stop })
  useEffect(() => {
    latest.current = { claim, stop }
  })
  // The count starts again only for a new purchase that is unconfirmed, never for Try now after Keel stopped.
  const kind = outcome?.kind
  useEffect(() => {
    if (kind !== 'unconfirmed') tries.current = 0
  }, [kind])
  const unconfirmed = outcome?.kind === 'unconfirmed' && !outcome.stopped ? outcome : null
  useEffect(() => {
    if (!unconfirmed) return
    const wait = RETRY_AFTER_MS[tries.current]
    if (wait === undefined) return latest.current.stop()
    const timer = setTimeout(() => {
      tries.current += 1
      latest.current.claim()
    }, wait)
    return () => clearTimeout(timer)
  }, [unconfirmed])
}

/**
 * Buying from the page in the iPhone app, and what came of it. What Apple has handed over and nobody has answered for is
 * claimed at the start and at each return to the front (an approved Ask to Buy arrives so); the server is then asked who
 * may write. Nothing is said of a purchase before the server has answered for it, and a claim nobody waited for says
 * nothing at all: a renewal, or a refund the app still holds, is no news to someone who could write already. Neither is
 * one made before the server has said whether she may write (`entitled` undefined: the page opened on its saved copy,
 * offline or with a slow status), since only its answer says she could not.
 */
export function usePurchase(
  ask: () => void,
  entitled: boolean | undefined,
  thanked: () => void,
): Purchase {
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [waitingNoted, setWaitingNoted] = useState(false)
  const { queue, busy, supersede } = useOneAtATime()
  // What a claim found is news only to someone who was waiting for a purchase, or whom the server said could not write.
  const waiting = outcome?.kind === 'waiting' || outcome?.kind === 'unconfirmed' || waitingNoted
  const news = useRef(false)
  // Once Keel stopped trying by itself, Try now is one fresh try, and the card still says it stopped.
  const stopped = useRef(false)
  useEffect(() => {
    news.current = waiting || entitled === false
    stopped.current = outcome?.kind === 'unconfirmed' && outcome.stopped === true
  })
  const buying = useRef(false)

  const claimLeft = useCallback(() => {
    if (!inTheApp() || busy()) return
    const speaks = news.current
    const after = stopped.current
    void queue(async (newestYet) => {
      const said = claimsSay(await claimUnfinished())
      if (said?.kind === 'thanks' || said?.kind === 'back') ask()
      if (!said || !speaks || !newestYet()) return
      if (said.kind === 'thanks' || said.kind === 'back') setWaitingNoted(false)
      setOutcome(said.kind === 'unconfirmed' && after ? { ...said, stopped: true } : said)
    })
  }, [ask, busy, queue])
  useOnStartAndReturn(claimLeft)
  useRetries(outcome, claimLeft, () => setOutcome({ kind: 'unconfirmed', stopped: true }))

  const buy = async (quietly = false): Promise<boolean> => {
    if (buying.current) return false
    buying.current = true
    try {
      return await queue(async (newestYet) => {
        const said = visitSays(await subscribe(() => newestYet() && setOutcome({ kind: 'confirming' })))
        ask()
        const bought = said?.kind === 'thanks' || said?.kind === 'back'
        if (newestYet()) setOutcome(bought && quietly ? null : said)
        if (bought && quietly) thanked()
        return bought
      })
    } finally {
      buying.current = false
    }
  }
  const close = () => {
    supersede()
    if (outcome?.kind === 'waiting') setWaitingNoted(true)
    setOutcome(null)
  }
  return { outcome, waitingNoted, buy, tryNow: claimLeft, close }
}

/** Runs `claim` once mounted, and each time the page is looked at again. */
function useOnStartAndReturn(claim: () => void): void {
  const latest = useRef(claim)
  useEffect(() => {
    latest.current = claim
  })
  useEffect(() => {
    latest.current()
    const seen = () => {
      if (document.visibilityState === 'visible') latest.current()
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [])
}

/**
 * While the server believes a renewal it has not heard of yet (`renewing`, up to a day past the expiry), it is asked to
 * ask Apple, once each time the state comes, and then the status again: a renewal whose notice never came is found so.
 */
export function useRefreshWhileRenewing(
  entitlement: Entitlement | undefined,
  ask: () => void,
): void {
  const renewing = entitlement?.state === 'renewing'
  useEffect(() => {
    if (renewing) void refreshWithApple().finally(ask)
  }, [renewing, ask])
}
