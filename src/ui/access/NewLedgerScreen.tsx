import { useContext, useState, type ReactNode } from 'react'
import { NoticeRoom } from '../components/Notice'
import { appFontIsHere } from '../hooks/appFont'
import { useConnectivity } from '../hooks/useConnectivity'
import { OfflineCloudIcon } from '../icons'
import { SIGNING_OUT, SIGN_OUT, STILL_SIGNED_IN } from '../settings/sessionWords'
import { whoIs } from '../settings/whoIs'
import { useAskWhenLookedAt } from './askWhen'
import {
  CANT_START,
  NEW_LEDGER,
  OFFLINE_START,
  OTHER_ACCOUNT,
  PRIVACY,
  START,
  STARTING,
  START_FAILED,
  TERMS,
  TERMS_SENTENCE,
  WAY_BACK,
  monthLine,
} from './newLedgerWords'
import { SessionContext, type Session } from './sessionContext'
import { useStartOrLeave } from './useStartOrLeave'
import styles from './NewLedgerScreen.module.css'

const OFFLINE = OFFLINE_START.join(' ')
/** Every message that can come while the screen is open. Its room is as tall as the tallest, so no message moves a button. */
const MESSAGES = [OFFLINE, CANT_START, START_FAILED, STILL_SIGNED_IN]

const noticeOf = (words: string) =>
  words === OFFLINE ? { lines: OFFLINE_START, icon: <OfflineCloudIcon /> } : { lines: [words] as const }

/** Which account this is, and the way back if it is the wrong one: the doubt and its answer in one place. */
function AccountBox({ session, email, children }: { session: Session; email: string | null; children: ReactNode }) {
  const { label, detail } = whoIs(session, email)
  return (
    <div className={styles.account}>
      <p className={styles.label}>{label}</p>
      {detail ? <p className={styles.detail}>{detail}</p> : null}
      <p className={styles.other}>
        {OTHER_ACCOUNT} {WAY_BACK}
      </p>
      {children}
    </div>
  )
}

/** Off is said with `aria-disabled`, which keeps the keyboard's place (`ProviderButton`). */
function Press({
  className,
  off,
  onPress,
  children,
}: {
  className: string | undefined
  off: boolean
  onPress: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={className}
      aria-disabled={off}
      onClick={() => {
        if (!off) onPress()
      }}
    >
      {children}
    </button>
  )
}

function TermsSentence() {
  const [before, between, after] = TERMS_SENTENCE
  return (
    <p className={styles.terms}>
      {before}
      <a href="/terms">{TERMS}</a>
      {between}
      <a href="/privacy">{PRIVACY}</a>
      {after}
    </p>
  )
}

function Screen({
  mark,
  email,
  confirm,
  session,
}: {
  mark: ReactNode
  email: string | null
  confirm: () => Promise<boolean>
  session: Session
}) {
  // Decided once, as on the sign-in screen: a font that came later would move the buttons under a finger.
  const [inAppFont] = useState(appFontIsHere)
  const online = useConnectivity()
  const { doing, wrong, start, leave } = useStartOrLeave(session, confirm)
  // It may have been started in another tab or on another device since.
  useAskWhenLookedAt(session.ask)
  const off = !online || doing !== null
  const month = monthLine(session.freeMonth)
  return (
    <main className={inAppFont ? styles.screen : `${styles.screen} ${styles.deviceFont}`}>
      {mark}
      <h1 className={styles.heading}>{NEW_LEDGER}</h1>
      <AccountBox session={session} email={email}>
        <Press className={styles.out} off={off} onPress={() => void leave()}>
          {doing === 'leave' ? SIGNING_OUT : SIGN_OUT}
        </Press>
      </AccountBox>
      <NoticeRoom line={online ? wrong : OFFLINE} room={MESSAGES} noticeOf={noticeOf} />
      {month ? <p className={styles.month}>{month}</p> : null}
      <div className={styles.start}>
        <Press className={styles.primary} off={off} onPress={() => void start()}>
          {doing === 'start' ? STARTING : START}
        </Press>
        <TermsSentence />
      </div>
    </main>
  )
}

/**
 * What somebody sees who has signed in and has no ledger: which account this is, and the one button that starts a ledger
 * and accepts the terms. Nothing is kept for them before it is pressed. It never says that Keel knows them from before:
 * two sign-ins of one person look like two people to it.
 */
export default function NewLedgerScreen(props: {
  /** The Keel mark, drawn by the gate (`SignInScreen`). */
  mark: ReactNode
  email: string | null
  /** Asks the server who is signed in. True once it has said that they have a ledger, and the app is then open. */
  confirm: () => Promise<boolean>
}) {
  const session = useContext(SessionContext)
  return session ? <Screen session={session} {...props} /> : null
}
