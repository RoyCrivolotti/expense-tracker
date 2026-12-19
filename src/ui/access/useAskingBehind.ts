import { type Dispatch, type RefObject, type SetStateAction, useCallback } from 'react'
import { accountHere } from '#src/data/accountHere.ts'
import { isUseDue } from '#src/data/unusedDays.ts'
import { UNASKED, type Gate } from './gateState'

/** The two ways to ask. Neither takes anything, so that either can be given to an event. */
export interface Asks {
  ask: () => void
  askNobodyThere: () => void
}

/** The ways to ask with nothing pressed. `unaskedRef` is set, so that the answer leaves what is being typed. */
export function useAskingBehind(
  { ask, askNobodyThere }: Asks,
  unaskedRef: RefObject<boolean>,
  setGate: Dispatch<SetStateAction<Gate>>,
) {
  const askBehind = useCallback(() => {
    unaskedRef.current = true
    ask()
  }, [ask, unaskedRef])
  /** Asks with nobody there. A copy goes from the screen first, so that it is looked up again once there is an answer. */
  const askUnattended = useCallback(
    (onCopy: boolean) => {
      unaskedRef.current = true
      if (onCopy) setGate(UNASKED)
      askNobodyThere()
    },
    [askNobodyThere, unaskedRef, setGate],
  )
  /** The network is back, which says nothing of anybody being there. */
  const askBackOnline = useCallback(
    () => (isUseDue(accountHere() ?? '') ? askNobodyThere() : ask()),
    [ask, askNobodyThere],
  )
  return { askBehind, askUnattended, askBackOnline }
}
