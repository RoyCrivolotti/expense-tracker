import { useContext, useEffect, useState } from 'react'
import { fetchCaptureKeys } from '#src/data/captureKeysApi.ts'
import { ACCESS_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import type { EndedWhy } from '#src/data/endedWhy.ts'
import type { Session } from '../access/sessionContext'
import { SignInEndedContext } from '../access/signInEnded'
import { useReviewCore } from '../capture/reviewContext'
import { Notice } from '../components/Notice'
import { PresenceValue } from '../components/Presence'
import { Card } from '../components/primitives'
import { EXIT_MS } from '../hooks/motion'
import { useConnectivity } from '../hooks/useConnectivity'
import { OfflineCloudIcon } from '../icons'
import type { ExpenseModel } from '../expenseModel'
import { SubscriptionSetting } from '../subscription/SubscriptionSetting'
import { DeleteAccountSetting } from './DeleteAccountSetting'
import { SignOutEverywhereQuestion } from './SignOutEverywhereQuestion'
import { signOut, signOutEverywhere, type SignOutOutcome } from './endSession'
import {
  ENDED_ACCOUNT,
  LAST_DAYS,
  OFFLINE_SIGN_OUT,
  SIGNING_OUT,
  SIGN_OUT,
  SIGN_OUT_EVERYWHERE,
  STILL_SIGNED_IN,
  signedInOn,
} from './sessionWords'
import { whoIs } from './whoIs'
import account from './AccountSetting.module.css'
import styles from './SessionSetting.module.css'

const STILL_SIGNED_IN_LINES = [STILL_SIGNED_IN] as const

/**
 * False once the server has said that no Shortcut sends the person's payments, asked when the section opens. Until it has,
 * and when it cannot, the question says what such a Shortcut goes on doing: it matters most to whoever lost a phone.
 */
function useMayCapture(live: boolean): boolean {
  const [none, setNone] = useState(false)
  useEffect(() => {
    if (!live) return
    let active = true
    fetchCaptureKeys()
      .then((keys) => active && setNone(keys.length === 0))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [live])
  return !none
}

/** The ways out: which is under way, which did not get through, and the question before the one for every device. */
function useSignOut({ account: who, ask, signedOut }: Session) {
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState(false)
  const review = useReviewCore()
  const leave = async (
    end: (account: string) => Promise<SignOutOutcome>,
    why: EndedWhy,
  ): Promise<SignOutOutcome> => {
    setWorking(true)
    setFailed(false)
    // What was decided about a payment and still waits out its Undo is the person's, and cannot be sent once they are out.
    await within(review?.flush() ?? Promise.resolve(), ACCESS_ANSWER_MS, undefined)
    const outcome = await end(who)
    if (outcome === 'ended') signedOut(why)
    // Nothing was ended on the other devices, and no more is said than that the person is out here.
    else if (outcome === 'nobody') signedOut('unsaid')
    else if (outcome === 'over') ask()
    setFailed(outcome === 'failed')
    setWorking(false)
    return outcome
  }
  return { working, failed, setFailed, leave }
}

function OutButton({ label, off, onPress }: { label: string; off: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      className={styles.out}
      aria-disabled={off}
      onClick={() => {
        if (!off) onPress()
      }}
    >
      {label}
    </button>
  )
}

/** The way out of every device, with how many there are, and its question. */
function EverywhereRow({
  sessions,
  off,
  capture,
  everywhere,
}: {
  sessions: number
  off: boolean
  capture: boolean
  everywhere: ReturnType<typeof useSignOut>
}) {
  const [question, setQuestion] = useState<{ capture: boolean } | null>(null)
  const confirmed = async () => {
    if ((await everywhere.leave(signOutEverywhere, 'everywhere')) !== 'failed') setQuestion(null)
  }
  return (
    <div className={`${account.row} ${styles.second}`}>
      <p className={styles.devices}>{signedInOn(sessions)}</p>
      <OutButton label={SIGN_OUT_EVERYWHERE} off={off} onPress={() => setQuestion({ capture })} />
      <PresenceValue value={question} exitMs={EXIT_MS.sheet}>
        {(asked) => (
          <SignOutEverywhereQuestion
            capture={asked.capture}
            working={everywhere.working}
            failed={everywhere.failed}
            onConfirm={() => void confirmed()}
            onCancel={() => {
              setQuestion(null)
              everywhere.setFailed(false)
            }}
          />
        )}
      </PresenceValue>
    </div>
  )
}

/** The one line the Account card says for all three parts: offline, or with the sign-in ended on a saved copy. */
function cardLine(
  online: boolean,
  ended: boolean,
  failed: readonly [string] | null,
): readonly [string, string?] | null {
  if (!online) return OFFLINE_SIGN_OUT
  return ended ? ENDED_ACCOUNT : failed
}

/**
 * Settings, Account at a host of the app's own sign-in: who is signed in, on how many devices, the two ways out, the
 * subscription, and the way to delete the account. The page says a session is over only once the server has ended it. Offline all three are
 * off, since nothing here can end one, and the card says so once for them all.
 */
export function SessionSetting({
  session,
  email,
  model,
}: {
  session: Session
  email: string | null
  model?: ExpenseModel | undefined
}) {
  const online = useConnectivity()
  const ended = useContext(SignInEndedContext)
  const here = useSignOut(session)
  const everywhere = useSignOut(session)
  const { sessions, ask } = session
  const live = sessions !== undefined
  const capture = useMayCapture(live && online)
  // The count may be as old as the app has been open, and it is what tells someone of a device they forgot.
  useEffect(() => {
    if (live && navigator.onLine) ask()
  }, [live, ask])

  const off = !online || here.working || everywhere.working
  const { label, detail } = whoIs(session, email)
  const failed = here.failed ? STILL_SIGNED_IN_LINES : null
  return (
    <>
      <Card title="Account">
        <div className={account.row}>
          <div className={styles.who}>
            <p className={account.label}>{label}</p>
            {detail ? <p className={account.email}>{detail}</p> : null}
          </div>
          <OutButton
            label={here.working ? SIGNING_OUT : SIGN_OUT}
            off={off}
            onPress={() => void here.leave(signOut, 'signed-out')}
          />
        </div>
        {live ? <EverywhereRow {...{ sessions, off, capture, everywhere }} /> : null}
        {session.onComputer ? <p className={styles.days}>{LAST_DAYS}</p> : null}
        {/* Under both rows, so that neither button moves when it comes. */}
        <div role="status" className={styles.line}>
          <PresenceValue value={cardLine(online, ended, failed)} exitMs={EXIT_MS.fold}>
            {(lines) => <Notice lines={lines} icon={lines === OFFLINE_SIGN_OUT ? <OfflineCloudIcon /> : null} />}
          </PresenceValue>
        </div>
      </Card>
      <SubscriptionSetting session={session} />
      <DeleteAccountSetting session={session} model={model} off={!online || ended || !live} />
    </>
  )
}
