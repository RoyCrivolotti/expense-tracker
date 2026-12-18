import { accountHere } from '#src/data/accountHere.ts'
import { classifyAccessError, isStandaloneDisplay, type AccessErrorKind } from './accessErrorKind'
import { AccessDiagnosticsPanel } from './AccessDiagnosticsPanel'
import { goSignIn } from './signInAddress'
import styles from './AccessScreen.module.css'

interface Props {
  error: string
  onRetry: () => void
}

function wording(
  kind: AccessErrorKind,
  offline: boolean,
  error: string,
): { title: string; body: string } {
  if (offline) {
    return {
      title: 'You’re offline',
      body: 'There is no saved data on this device yet. Connect to the internet, then try again.',
    }
  }
  if (kind !== 'connection') {
    return {
      title: 'Couldn’t check access',
      body: kind === 'auth' ? 'Your session may have expired. Sign in again to continue.' : error,
    }
  }
  return {
    title: 'Can’t reach the server',
    body: isStandaloneDisplay()
      ? 'The home-screen app signs in separately from Safari. Use Sign in below to open the Google login in this app.'
      : 'Check your connection, then try again or sign in.',
  }
}

/**
 * At a host of the app's own sign-in, which this browser has been told of (`accountHere`), there is no Access to sign in
 * with, and the server's own words are no help to the person: the server did not answer, or answered with an error.
 */
function ownSignInWording(
  kind: AccessErrorKind,
  offline: boolean,
): { title: string; body: string } | null {
  if (offline || kind === 'auth' || accountHere() === null) return null
  return kind === 'connection'
    ? { title: 'Can’t reach Keel', body: 'Check your connection, then try again.' }
    : { title: 'Something went wrong in Keel', body: 'Try again in a few minutes.' }
}

export function AccessConnectionError({ error, onRetry }: Props) {
  const kind = classifyAccessError(error)
  // Sign in goes to `/`, which with no network lands on this screen again, so offline there is only a retry to offer.
  const offline = kind === 'connection' && navigator.onLine === false
  const own = ownSignInWording(kind, offline)
  if (own) {
    return (
      <div className={styles.center}>
        <h1 className={styles.title}>{own.title}</h1>
        <p className={styles.body}>{own.body}</p>
        <div className={styles.actions}>
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      </div>
    )
  }
  const { title, body } = wording(kind, offline, error)

  return (
    <div className={styles.center}>
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.body}>{body}</p>
      <div className={styles.actions}>
        {offline ? null : (
          <button type="button" onClick={() => goSignIn('/')}>
            Sign in
          </button>
        )}
        <button type="button" className={offline ? undefined : styles.secondaryBtn} onClick={onRetry}>
          Try again
        </button>
      </div>
      <AccessDiagnosticsPanel error={error} />
      {kind === 'other' ? <p className={styles.error}>{error}</p> : null}
    </div>
  )
}
