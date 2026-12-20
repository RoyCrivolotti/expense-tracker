import { useCallback, useEffect, useRef, useState } from 'react'
import { lastProvider } from '#src/data/lastProvider.ts'
import { useConnectivity } from '../hooks/useConnectivity'
import { startSignIn, sweepTrips } from './signInFlow'
import {
  FIRST_TIME,
  NO_WAYS,
  OFFLINE,
  PROVIDERS,
  TRY_AGAIN,
  continueWith,
  lastTime,
  opening,
  problemLine,
  reasonLine,
  roomFor,
  type Provider,
  type SignInProblem,
  type SignInReason,
} from './signInWords'
import { SignInLine } from './SignInLine'
import { useWays } from './useWays'
import appleLogo from './logos/apple-logo.svg'
import googleLogo from './logos/google-g.png'
import styles from './SignInScreen.module.css'

const picture = (
  src: string,
  className = '',
): HTMLImageElement => Object.assign(new Image(), { src, className, alt: '' })

/**
 * Each company's own artwork (`logos/README.md`). It is decoration: the button's words name it. The pictures are fetched
 * with this file, which the sheet that signs in again loads ahead of time, and these very elements are what is drawn: an
 * `<img>` made later asks for its file again, and by then a release can have removed it. One panel is drawn at a time.
 */
const LOGOS: Record<Provider, HTMLImageElement> = {
  apple: picture(appleLogo, styles.appleLogo),
  google: picture(googleLogo, styles.googleLogo),
}

function Logo({ provider }: { provider: Provider }) {
  const put = useCallback(
    (mark: HTMLElement | null) => {
      if (!mark) return
      const { complete, naturalWidth, src, className } = LOGOS[provider]
      // It did not come, and is asked for once more, with a new picture: Safari asks for nothing when one that failed is
      // given its address again.
      if (complete && naturalWidth === 0) LOGOS[provider] = picture(src, className)
      mark.append(LOGOS[provider])
    },
    [provider],
  )
  return <span className={styles.mark} ref={put} />
}

/** Long enough for the page to have gone, when the person did agree to leave. */
const STAYED_MS = 1000

/**
 * A button stays pressed until the provider's page has replaced this one. It is let go where the page stays after all: a
 * browser that brings it back from its cache when the person goes back brings it with the button still pressed, and one
 * that asks before unsaved edits are lost (`LeaveGuardProvider`) may be told to stay, which nothing else reports.
 */
function usePressed(): [Provider | null, (provider: Provider | null) => void] {
  const [pressed, setPressed] = useState<Provider | null>(null)
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPressed(null)
    }
    let stayed: ReturnType<typeof setTimeout> | undefined
    const asked = (event: BeforeUnloadEvent) => {
      if (event.defaultPrevented) stayed = setTimeout(() => setPressed(null), STAYED_MS)
    }
    window.addEventListener('pageshow', shown)
    window.addEventListener('beforeunload', asked)
    return () => {
      clearTimeout(stayed)
      window.removeEventListener('pageshow', shown)
      window.removeEventListener('beforeunload', asked)
    }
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
  if (!online) return reason === 'copy-hidden' ? reasonLine(reason) : OFFLINE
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
      <Logo provider={provider} />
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
 * The two buttons with the line over them and the one under them, for the sign-in screen and for the sheet that signs in
 * again. Nothing in it moves the buttons once they are there: each opens its own account.
 */
export function SignInPanel({
  reason,
  problem: returned,
  held = false,
}: {
  /** Why the person is here, or null. Left out where what is around the panel says it, which needs no room for it. */
  reason?: SignInReason | null | undefined
  /** What went wrong with the sign-in this page load came back from, if anything. */
  problem: SignInProblem | null
  /** True while what the panel is in still moves: a press then could land on the other button. */
  held?: boolean
}) {
  const online = useConnectivity()
  const { ways, asking, askAgain } = useWays()
  const { tried, takeFocus } = useFocusAfterTryAgain()
  const [pressed, setPressed] = usePressed()
  const [problem, setProblem] = useState(returned)
  useEffect(sweepTrips, [])

  const none = ways?.length === 0
  const off = !online || ways === null || none || pressed !== null || held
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
    <>
      <SignInLine
        line={lineFor({ online, ways, problem, reason: reason ?? null })}
        first={returned && problemLine(returned)}
        reasons={roomFor(reason)}
      />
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
    </>
  )
}
