import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { accountHere } from '#src/data/accountHere.ts'
import { endedWhy, onEndedWhyChange } from '#src/data/endedWhy.ts'
import { appFontIsHere } from '../hooks/appFont'
import { useConnectivity } from '../hooks/useConnectivity'
import { lastProvider, startSignIn, sweepTrips } from './signInFlow'
import {
  FIRST_TIME,
  NO_WAYS,
  OFFLINE,
  PROVIDERS,
  SIGN_IN_HEADING,
  TRY_AGAIN,
  continueWith,
  lastTime,
  opening,
  problemLine,
  reasonLine,
  type Provider,
  type SignInProblem,
  type SignInReason,
} from './signInWords'
import { SignInLine } from './SignInLine'
import { useWays } from './useWays'
import appleLogo from './logos/apple-logo.svg'
import googleLogo from './logos/google-g.png'
import styles from './SignInScreen.module.css'

/** Each company's own artwork (`logos/README.md`). It is decoration: the button's words name it. */
const LOGOS: Record<Provider, { src: string; className: string | undefined }> = {
  apple: { src: appleLogo, className: styles.appleLogo },
  google: { src: googleLogo, className: styles.googleLogo },
}

interface Props {
  /**
   * The Keel mark, drawn by the gate: the start-up code has it already, and a screen loaded on demand that drew it too
   * would split it into a file of its own that every start then loads.
   */
  mark: ReactNode
  /** True when the session was ended on purpose; false when the server says no session is live. */
  ended: boolean
  /** What went wrong with the sign-in this page load came back from, if anything. */
  problem: SignInProblem | null
}

/**
 * Why the person is here, from what the browser was last told. A session that ended by itself is one whose account the
 * browser still names; one ended on purpose left a word; a browser that names nobody has never been signed in.
 */
function useReason(ended: boolean): SignInReason | null {
  const why = useSyncExternalStore(onEndedWhyChange, endedWhy)
  const here = accountHere()
  if (ended || here === '') return why
  return here ? 'ran-out' : null
}

/**
 * A button stays pressed until the provider's page has replaced this one. A browser that brings the page back from its
 * cache when the person goes back brings it with the button still pressed, so it is let go there.
 */
function usePressed(): [Provider | null, (provider: Provider | null) => void] {
  const [pressed, setPressed] = useState<Provider | null>(null)
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPressed(null)
    }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])
  return [pressed, setPressed]
}

/** The one line above the buttons: what stops a sign-in first, then what went wrong, then why the person is here. */
function lineFor({
  online,
  ways,
  problem,
  reason,
}: {
  online: boolean
  ways: readonly Provider[] | null
  problem: SignInProblem | null
  reason: SignInReason | null
}): string | null {
  if (!online) return OFFLINE
  if (ways?.length === 0) return NO_WAYS
  if (problem) return problemLine(problem)
  return reason ? reasonLine(reason) : null
}

/**
 * "Try again" goes when there are ways after all. Whoever pressed it and is still there is put on the first of them, and
 * not at the top of the page.
 */
function useFocusAfterTryAgain() {
  const triedRef = useRef(false)
  const tried = useCallback(() => {
    triedRef.current = true
  }, [])
  const takeFocus = useCallback((buttons: HTMLElement | null) => {
    if (buttons === null || !triedRef.current) return
    triedRef.current = false
    if (document.activeElement === document.body) buttons.querySelector('button')?.focus()
  }, [])
  return { tried, takeFocus }
}

/**
 * Off is said with `aria-disabled` and not `disabled`, which would throw whoever uses a keyboard back to the top of the
 * page with the press that turned the button off.
 */
function ProviderButton({
  provider,
  off,
  onPress,
}: {
  provider: Provider
  off: boolean
  onPress: (provider: Provider) => void
}) {
  return (
    <button
      type="button"
      className={styles.provider}
      data-provider={provider}
      aria-disabled={off}
      onClick={() => {
        if (!off) onPress(provider)
      }}
    >
      <span className={styles.mark}>
        <img src={LOGOS[provider].src} alt="" className={LOGOS[provider].className} />
      </span>
      {continueWith(provider)}
    </button>
  )
}

/**
 * Which button to choose, or, once one is pressed, what is happening. Each is laid out unseen in the same place, so the line
 * is as tall as the tallest of them whatever it says: a page that got shorter would be scrolled back by the browser, and
 * the buttons would move under a finger. For the same reason it keeps its place, unseen, where there are no buttons.
 */
function Hint({ pressed, unseen }: { pressed: Provider | null; unseen: boolean }) {
  const [last] = useState(() => lastProvider())
  const atRest = last ? lastTime(last) : FIRST_TIME
  return (
    <p className={unseen ? `${styles.hint} ${styles.unseen}` : styles.hint}>
      {[atRest, ...PROVIDERS.map(opening)].map((words) => (
        <span key={words} className={styles.unseen} aria-hidden>
          <span data-unsaid={words} />
        </span>
      ))}
      <span role="status">{pressed ? opening(pressed) : null}</span>
      <span>{pressed ? null : atRest}</span>
    </p>
  )
}

/**
 * Where a person signs in at a host of the app's own sign-in: the Keel mark, a button for each way this host offers,
 * and one line that says why they are here or what went wrong. Nothing is written on the buttons but Apple's and
 * Google's own words.
 */
export default function SignInScreen({ mark, ended, problem: returned }: Props) {
  // Decided once. A font that came later would break the messages' rows anew, and move the buttons under a finger.
  const [inAppFont] = useState(appFontIsHere)
  const online = useConnectivity()
  const reason = useReason(ended)
  const { ways, asking, askAgain } = useWays()
  const { tried, takeFocus } = useFocusAfterTryAgain()
  const [pressed, setPressed] = usePressed()
  const [problem, setProblem] = useState(returned)
  useEffect(sweepTrips, [])

  const none = ways?.length === 0
  const off = !online || ways === null || none || pressed !== null
  const press = (provider: Provider) => {
    setProblem(null)
    setPressed(provider)
    void startSignIn(provider).then((found) => {
      setPressed(null)
      setProblem(found)
    })
  }

  const againOff = !online || asking

  return (
    <main className={inAppFont ? styles.screen : `${styles.screen} ${styles.deviceFont}`}>
      {mark}
      <h1 className={styles.heading}>{SIGN_IN_HEADING}</h1>
      <SignInLine line={lineFor({ online, ways, problem, reason })} first={returned && problemLine(returned)} />
      {none ? (
        <div key="none" className={styles.buttons}>
          <button
            type="button"
            className={styles.again}
            aria-disabled={againOff}
            onClick={() => {
              if (againOff) return
              tried()
              askAgain()
            }}
          >
            {TRY_AGAIN}
          </button>
        </div>
      ) : (
        <div key="ways" className={styles.buttons} ref={takeFocus}>
          {(ways ?? PROVIDERS).map((provider) => (
            <ProviderButton key={provider} provider={provider} off={off} onPress={press} />
          ))}
        </div>
      )}
      <Hint pressed={pressed} unseen={none} />
    </main>
  )
}
