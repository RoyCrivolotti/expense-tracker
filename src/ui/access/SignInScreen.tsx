import { type ReactNode, useState, useSyncExternalStore } from 'react'
import { accountHere } from '#src/data/accountHere.ts'
import { endedWhy, onEndedWhyChange } from '#src/data/endedWhy.ts'
import { isUnused } from '#src/data/unusedDays.ts'
import { appFontIsHere } from '../hooks/appFont'
import { ReviewCode } from './ReviewCode'
import { SignInPanel } from './SignInPanel'
import { SIGN_IN_HEADING, type SignInProblem, type SignInReason, type UnusedCopy } from './signInWords'
import styles from './SignInScreen.module.css'

interface Props {
  /**
   * The Keel mark, drawn by the gate: the start-up code has it already, and a screen loaded on demand that drew it too
   * would split it into a file of its own that every start then loads.
   */
  mark: ReactNode
  /** True when the session was ended on purpose; false when the server says no session is live. */
  ended: boolean
  /** Set when a copy is saved here that went unused for 7 days on a computer. */
  unusedCopy: UnusedCopy | null
  /** What went wrong with the sign-in this page load came back from, if anything. */
  problem: SignInProblem | null
}

/**
 * Why the person is here, from what the browser was last told. A session that ended by itself is one whose account the
 * browser still names; one ended on purpose left a word; a browser that names nobody has never been signed in.
 */
function useReason(
  ended: boolean,
  unusedCopy: UnusedCopy | null,
): SignInReason | null {
  const why = useSyncExternalStore(onEndedWhyChange, endedWhy)
  const here = accountHere()
  // The note outlives the copy, so a page that is loaded again says the same. Read once: the line keeps its room.
  const [unused] = useState(() => isUnused(here))
  if (unusedCopy === 'hidden') return 'copy-hidden'
  if (ended || here === '') return why
  if (unusedCopy || unused) return 'unused'
  return here ? 'ran-out' : null
}

/**
 * Where a person signs in at a host of the app's own sign-in: the Keel mark, a button for each way this host offers,
 * and one line that says why they are here or what went wrong. Nothing is written on the buttons but Apple's and
 * Google's own words. While Apple reviews a build, a link under them takes the reviewer's code.
 */
export default function SignInScreen({ mark, ended, unusedCopy, problem }: Props) {
  // Decided once. A font that came later would break the messages' rows anew, and move the buttons under a finger.
  const [inAppFont] = useState(appFontIsHere)
  return (
    <main className={inAppFont ? styles.screen : `${styles.screen} ${styles.deviceFont}`}>
      {mark}
      <h1 className={styles.heading}>{SIGN_IN_HEADING}</h1>
      <SignInPanel reason={useReason(ended, unusedCopy)} problem={problem} codeEntry={ReviewCode} />
    </main>
  )
}
