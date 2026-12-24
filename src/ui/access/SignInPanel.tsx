import { type ComponentType, useCallback, useEffect, useState } from 'react'
import { lastProvider } from '#src/data/lastProvider.ts'
import { useConnectivity } from '../hooks/useConnectivity'
import { useFocusAfterTryAgain, usePressed } from './signInPanelHooks'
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
 * Off is said with `aria-disabled` and not `disabled`, which would throw whoever uses a keyboard back to the top of the
 * page with the press that turned the button off.
 */
export function ProviderButton({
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
 * When the buttons cannot be pressed: offline, before the host has said what it offers, when it offers nothing, while one
 * is on its way, or while the panel moves. `busy` is the same without what the host offers, for the reviewer's code.
 */
function offs({
  online,
  ways,
  pressed,
  held,
}: {
  online: boolean
  ways: readonly Provider[] | null
  pressed: Provider | null
  held: boolean
}): { none: boolean; off: boolean; busy: boolean } {
  const none = ways?.length === 0
  const busy = !online || pressed !== null || held
  return { none, off: busy || ways === null || none, busy }
}

/** In the buttons' place when the host offers no way to sign in, to ask it again. */
function TryAgain({ off, onPress }: { off: boolean; onPress: () => void }) {
  return (
    <div key="none" className={styles.buttons}>
      <button
        type="button"
        className={styles.again}
        aria-disabled={off}
        onClick={() => {
          if (!off) onPress()
        }}
      >
        {TRY_AGAIN}
      </button>
    </div>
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
  codeEntry: CodeEntry,
}: {
  /** Why the person is here, or null. Left out where what is around the panel says it, which needs no room for it. */
  reason?: SignInReason | null | undefined
  /** What went wrong with the sign-in this page load came back from, if anything. */
  problem: SignInProblem | null
  /** True while what the panel is in still moves: a press then could land on the other button. */
  held?: boolean
  /** Drawn under everything while the host takes a reviewer's code. Only the sign-in screen has it. */
  codeEntry?: ComponentType<{ off: boolean }>
}) {
  const online = useConnectivity()
  const { ways, review, asking, askAgain } = useWays()
  const { tried, takeFocus } = useFocusAfterTryAgain()
  const [pressed, setPressed] = usePressed()
  const [problem, setProblem] = useState(returned)
  useEffect(sweepTrips, [])

  const { none, off, busy } = offs({ online, ways, pressed, held })
  const press = (provider: Provider) => {
    setProblem(null)
    setPressed(provider)
    void startSignIn(provider).then((found) => {
      setPressed(null)
      setProblem(found)
    })
  }

  return (
    <>
      <SignInLine
        line={lineFor({ online, ways, problem, reason: reason ?? null })}
        first={returned && problemLine(returned)}
        reasons={roomFor(reason)}
      />
      {none ? (
        <TryAgain
          off={!online || asking}
          onPress={() => {
            tried()
            askAgain()
          }}
        />
      ) : (
        <div key="ways" className={styles.buttons} ref={takeFocus}>
          {(ways ?? PROVIDERS).map((provider) => (
            <ProviderButton key={provider} provider={provider} off={off} onPress={press} />
          ))}
        </div>
      )}
      <Hint pressed={pressed} unseen={none} />
      {review && CodeEntry ? <CodeEntry off={busy} /> : null}
    </>
  )
}
