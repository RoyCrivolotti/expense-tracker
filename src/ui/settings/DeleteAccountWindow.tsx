import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { isAccountHere } from '#src/data/accountHere.ts'
import { checkDeleted, deleteAccount, fetchLeftToThem, type Deleted, type LeftToThem } from '#src/data/accountApi.ts'
import { noteLeaving } from '#src/data/noteLeaving.ts'
import { showDeleted, type ProofOutcome } from '../access/accountDeleting'
import { dropEverything } from '../access/dropKept'
import type { Session } from '../access/sessionContext'
import { startProof } from '../access/signInFlow'
import type { Provider, SignInProblem } from '../access/signInWords'
import { ConfirmFrame } from '../components/ConfirmSheet'
import type { ExpenseModel } from '../expenseModel'
import { DeletedScreen } from './DeletedScreen'
import { LastSheet, MainSheet } from './deleteSheets'
import { SubscriptionSheet } from './SubscriptionSheet'
import type { DeleteProblem } from './deleteWords'
import { firstOf, isReviewer } from './useDeleteAccount'
import { useManage } from './useManage'

type Step = 'subscription' | 'main' | 'last'

/** What the trip's own words become in this window, where each also says that nothing was deleted. */
const FROM_TRIP: Record<SignInProblem['line'], DeleteProblem> = {
  cancelled: 'cancelled',
  'too-long': 'too-long',
  failed: 'failed',
  unfinished: 'failed',
  'needs-help': 'failed',
  'different-account': 'different-account',
  'provider-down': 'provider-down',
  unreachable: 'unreachable',
  'too-many': 'too-many',
  'keel-error': 'keel-error',
}

/**
 * A store that has not answered by now is not going to, and the account is gone whatever it does: the screen shows then,
 * and the next start finishes what is left (`finishDropping`).
 */
export const FORGET_MS = 3000

function forgottenWithin(forgetting: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const giveUp = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, FORGET_MS)
  })
  return Promise.race([forgetting, giveUp]).finally(() => clearTimeout(timer))
}

/** Where the window opens: the subscription first when Apple would charge or Keel can't tell, the last question on a proof. */
function firstStep(
  returned: ProofOutcome | null,
  left: LeftToThem | null,
): Step {
  if (returned?.proved) return 'last'
  if (returned) return 'main'
  return left === null || left.renewing.length > 0 ? 'subscription' : 'main'
}

/** Says what a deletion that came back with an answer means, or null for one that needs the check after it. */
function refusalOf(done: Extract<Deleted, { outcome: 'refused' }>): { problem: DeleteProblem; step?: Step } {
  if (done.code === 'proof_required') return { problem: 'too-long', step: 'main' }
  if (done.code === 'carried_over') return { problem: 'carried-over' }
  return { problem: 'keel-error' }
}

/** Deleting, from the press to the screen after; what the server said the person has left to do goes with it. */
function useDeleting(
  session: Session,
  setStep: (step: Step) => void,
) {
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<DeleteProblem | null>(null)
  const finished = async (done: Extract<Deleted, { outcome: 'deleted' }> | null) => {
    // Gone from this browser before the screen says so, which a tab closed on that screen would not wait for.
    await forgottenWithin(dropEverything())
    showDeleted((mark) => <DeletedScreen mark={mark} done={done} onDone={() => showDeleted(null)} />)
    // Every tab closes, as when the server says so of a session.
    session.signedOut('removed')
  }
  const remove = async () => {
    // The page now belongs to someone else, whose cookie the request would carry.
    if (!isAccountHere(session.account)) return session.ask()
    setWorking(true)
    setProblem(null)
    const stayed = await noteLeaving(session.account, 'removed')
    const done = await deleteAccount()
    if (done.outcome === 'deleted') return finished(done)
    if (done.outcome === 'gone') return finished(null)
    // Nobody is signed in any more: perhaps they left from another tab. Nothing was deleted by this.
    if (done.outcome === 'signed-out')
      return isAccountHere(session.account) ? session.signedOut(done.why) : session.ask()
    // With no answer the server may have deleted them all the same, and the note stays.
    if (done.outcome === 'refused') {
      stayed()
      const { problem: line, step } = refusalOf(done)
      if (step) setStep(step)
      setProblem(line)
      setWorking(false)
      return
    }
    setProblem('checking')
    const found = await checkDeleted()
    if (found === 'gone') return finished(null)
    setProblem(found === 'there' ? 'not-deleted' : 'unclear')
    setWorking(false)
  }
  return { working, problem, setProblem, remove }
}

/** The trip to the first sign-in, and what came of it on this page, before it left. */
function useTrip(provider: Provider | undefined) {
  const [pressed, setPressed] = useState(false)
  const [problem, setProblem] = useState<DeleteProblem | null>(null)
  const go = () => {
    if (!provider) return setProblem('failed')
    setProblem(null)
    setPressed(true)
    void startProof(provider).then((found) => {
      setPressed(false)
      setProblem(FROM_TRIP[found.line])
    })
  }
  return { pressed, problem, setProblem, go }
}

/**
 * Asks once, as the window opens, what renews, and opens it on its first sheet with what came back from a trip, if any.
 * `useManage` asks again after Apple's screen.
 */
function useOpening({
  returned,
  setLeft,
  setStep,
  setProblem,
}: {
  returned: ProofOutcome | null
  setLeft: (left: LeftToThem | null) => void
  setStep: Dispatch<SetStateAction<Step | null>>
  setProblem: (problem: DeleteProblem) => void
}) {
  const opened = useRef({ returned, setLeft, setStep, setProblem })
  useEffect(() => {
    const { returned: back, setLeft: found, setStep: open, setProblem: say } = opened.current
    let active = true
    void fetchLeftToThem().then((left) => {
      if (!active) return
      found(left)
      open((now) => now ?? firstStep(back, left))
      if (back && !back.proved) say(FROM_TRIP[back.problem.line])
    })
    return () => {
      active = false
    }
  }, [])
}

/**
 * A new sheet in the same frame: whoever listens is told where they are now. Opening on what deleting means, the keyboard
 * starts on its title too: the first button there is Export, low in what scrolls, and a small phone would scroll the
 * title away to show it.
 */
function useFocusOnStep(step: Step | null): RefObject<HTMLHeadingElement | null> {
  const heading = useRef<HTMLHeadingElement>(null)
  const shown = useRef<Step | null>(null)
  useEffect(() => {
    const moved = shown.current !== null && shown.current !== step
    if (moved || (shown.current === null && step === 'main')) heading.current?.focus()
    shown.current = step
  }, [step])
  return heading
}

/**
 * Deleting the account, in three sheets in one frame: the subscription first, when Apple would charge or Keel can't tell;
 * what deleting means, with the trip to the first sign-in; and, back from it, the last question. Nothing is drawn until
 * the server has said what renews, or could not, so that nothing comes in later and moves the buttons under a finger.
 */
export function DeleteAccountWindow({
  session,
  model,
  returned,
  onClose,
}: {
  session: Session
  model?: ExpenseModel | undefined
  returned: ProofOutcome | null
  onClose: () => void
}) {
  const [left, setLeft] = useState<LeftToThem | null | undefined>(undefined)
  const [step, setStep] = useState<Step | null>(null)
  const first = firstOf(session)
  const trip = useTrip(first?.provider)
  const deleting = useDeleting(session, setStep)
  const manage = useManage(setLeft)
  useOpening({ returned, setLeft, setStep, setProblem: trip.setProblem })
  const heading = useFocusOnStep(step)

  if (step === null || left === undefined) return null
  const cancel = () => {
    if (!deleting.working && !trip.pressed) onClose()
  }
  return (
    <ConfirmFrame onCancel={cancel} labelledBy="delete-title" describedBy="delete-text" long split={step === 'main'}>
      {step === 'subscription' ? (
        <SubscriptionSheet
          heading={heading}
          left={left}
          manage={manage}
          onContinue={() => setStep('main')}
          onCancel={cancel}
        />
      ) : step === 'main' ? (
        <MainSheet
          heading={heading}
          left={left}
          session={session}
          model={model}
          first={first}
          pressed={trip.pressed}
          problem={trip.problem ?? deleting.problem}
          onConfirm={isReviewer(session) ? () => setStep('last') : trip.go}
          onCancel={cancel}
        />
      ) : (
        <LastSheet
          heading={heading}
          left={left}
          manage={manage}
          session={session}
          working={deleting.working}
          problem={deleting.problem}
          onDelete={() => void deleting.remove()}
          onCancel={cancel}
        />
      )}
    </ConfirmFrame>
  )
}
