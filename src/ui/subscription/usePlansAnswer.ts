import { createElement, useCallback, useEffect, useRef } from 'react'
import { onWriteBarred } from '#src/data/apiClient.ts'
import { inTheApp } from '#src/native/keelChannel.ts'
import { LockIcon } from '../access/LockIcon'
import { HELD_NOTICE_ROOM, NOTICE_OVER_SHEETS } from '../access/signInEnded'
import { useToast } from '../hooks/useToast'
import { Egg } from './Egg'
import { keepSheetEndsInView } from './keepSheetEnds'
import { giveFocusBack } from './focusBack'
import { answerPlansWith, lastPressed, mayWriteNow, pressed, type PlansFor } from './plansAsk'
import { THANK_YOU } from './purchaseWords'
import type { Standing } from './standing'
import type { SheetAnswer, SheetKind } from './useSubscriptionActs'
import { LINE_BUTTON, lineWords, notSavedWords, type Act } from './subscriptionWords'

const THANKS = 'subscription-thanks'
const NOT_SAVED = 'subscription-not-saved'
/** "Thank you" is a word in passing, over what she went on to; "Not saved" stays a while to be read and pressed. */
const THANKS_MS = 4000
const NOT_SAVED_MS = 10_000

/**
 * The two lines said over whatever is open: "Thank you" when a purchase made for something the person tried is hers, and
 * "Not saved" with the way on when a change was refused for want of a subscription. Both are held toasts, which sit over
 * an open form, so what she typed stays where she can see it.
 */
export function useSubscriptionToasts(
  standing: Standing,
  run: (act: Act) => void,
) {
  const { showToast, dismissToast } = useToast()
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const letGo = useRef<(() => void) | null>(null)
  const takeDown = useCallback(() => {
    letGo.current?.()
    letGo.current = null
    document.documentElement.removeAttribute(NOTICE_OVER_SHEETS)
    dismissToast?.(NOT_SAVED)
  }, [dismissToast])
  const hold = useCallback(
    (heldAs: string, ms: number) => {
      clearTimeout(timers.current.get(heldAs))
      const down = heldAs === NOT_SAVED ? takeDown : () => dismissToast?.(heldAs)
      timers.current.set(heldAs, setTimeout(down, ms))
    },
    [dismissToast, takeDown],
  )
  useEffect(() => {
    const held = timers.current
    return () => {
      held.forEach((timer) => clearTimeout(timer))
      letGo.current?.()
      document.documentElement.removeAttribute(NOTICE_OVER_SHEETS)
    }
  }, [])
  const thanked = useCallback(() => {
    const egg = createElement(Egg, { share: 1, from: 0, size: 26, inverse: true })
    showToast(THANK_YOU, 'info', undefined, { heldAs: THANKS, icon: egg })
    hold(THANKS, THANKS_MS)
  }, [showToast, hold])
  /**
   * `tried`: a change was refused, so "Not saved"; without it, only what stands in the way, said of an add. `from` is the
   * button that change was pressed with.
   */
  const notSaved = useCallback(
    (tried = true, from = lastPressed()) => {
      const { text, act } = tried ? notSavedWords(standing) : (lineWords(standing) ?? notSavedWords(standing))
      const onAction = () => {
        takeDown()
        run(act)
      }
      const options = { heldAs: NOT_SAVED, icon: createElement(LockIcon), roomAs: HELD_NOTICE_ROOM }
      // Said over the open form, which then leaves it room at its foot and keeps its own buttons above it.
      letGo.current?.()
      letGo.current = keepSheetEndsInView(from)
      showToast(text, 'warning', { label: LINE_BUTTON[act], onAction }, options)
      document.documentElement.setAttribute(NOTICE_OVER_SHEETS, '')
      hold(NOT_SAVED, NOT_SAVED_MS)
    },
    [standing, run, showToast, takeDown, hold],
  )
  // Once she may write, there is nothing left to say it of.
  const writes = standing.kind !== 'barred' && standing.kind !== 'cant-check'
  useEffect(() => {
    if (writes) takeDown()
  }, [writes, takeDown])
  useEffect(() => mayWriteNow(writes), [writes])
  return { thanked, notSaved }
}

/**
 * Answers what the page asks the plans for (`plansAsk.ts`) while the subscription's chunk is there: the plans in the iPhone
 * app, where to buy them in a browser. A change she tried and did not get, and one the server refused because the
 * subscription ended while she typed, are said over what is open, once the server has said why.
 */
export function usePlansAnswer({
  buy,
  whereToBuy,
  notSaved,
  standing,
}: {
  buy: (quietly: boolean) => Promise<boolean>
  whereToBuy: (kind?: SheetKind) => Promise<SheetAnswer>
  notSaved: (
    tried?: boolean,
    from?: HTMLElement | null,
  ) => void
  standing: Standing
}): void {
  const latest = useRef({ buy, whereToBuy, notSaved, standing })
  useEffect(() => {
    latest.current = { buy, whereToBuy, notSaved, standing }
  })
  // A refusal comes before the server has said why: it is said once it has, and only of a change the person pressed for.
  const refusal = useRef(false)
  useEffect(() => {
    answerPlansWith(async (wanted: PlansFor) => {
      const { buy: plans, whereToBuy: sheet, notSaved: refused, standing: now } = latest.current
      // Read before a sheet of ours asks for a press of its own.
      const from = lastPressed()
      const finish = (may: boolean) => {
        if (!may && wanted === 'change') refused(true, from)
        return may
      }
      // Someone who has a subscription (its payment failed), or whose subscription Keel can't check, is never sent to buy
      // one: the line says what stands in the way, with its own button. The plans asked for by name open all the same.
      if (wanted !== 'see' && lineWords(now)?.act !== 'subscribe') {
        const answer = now.kind === 'cant-check' ? await sheet('cant-check') : false
        // Try again found that she has none: the line says so once the new answer is in, not what was known before.
        if (answer === 'none') refusal.current ||= wanted === 'change'
        else if (answer !== true) refused(wanted === 'change', from)
        return answer === true
      }
      if (!inTheApp()) return finish((await sheet()) === true)
      // Apple's plans have no trap of ours to give the keyboard back: it goes back to what was pressed for them. Asked for
      // by name, what the purchase came to is said where it was pressed, as the card's own button does.
      const bought = await plans(wanted !== 'see')
      giveFocusBack(from)
      return finish(bought)
    })
    return () => answerPlansWith(null)
  }, [])
  // A write the app makes by itself (the push check, say) is refused in silence.
  useEffect(() => onWriteBarred(() => (refusal.current = pressed())), [])
  const why = standing.kind === 'barred' || standing.kind === 'cant-check'
  useEffect(() => {
    if (!why || !refusal.current) return
    refusal.current = false
    latest.current.notSaved()
  }, [why, standing])
}
