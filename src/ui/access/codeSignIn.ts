/**
 * Apple's reviewer signing in with a code instead of a trip to a provider (`POST /api/auth/review`), which the server
 * offers only while a build is in review.
 */
import { noteAccountHere, noteSignInOver, noteSigningIn } from '#src/data/accountHere.ts'
import { forgetEndedWhy } from '#src/data/endedWhy.ts'
import { forgetLeaving } from '#src/data/leaving.ts'
import { noteSignedIn } from '#src/data/unusedDays.ts'
import { appHere } from '#src/native/keelChannel.ts'
import type { Redeemed } from './signInFlow'
import { post } from './signInPost'
import { surfaceHere } from './surfaceHere'
import type { CodeProblem } from './signInWords'

/** What a code that was not taken means for the reviewer. */
function refusedCode(status: number): CodeProblem {
  if (status === 401) return { line: 'wrong-code' }
  if (status === 404) return { line: 'closed' }
  if (status === 429) return { line: 'too-many' }
  return { line: 'keel-error' }
}

/**
 * Signs Apple's reviewer in with the code they were given (`POST /api/auth/review`), and on the way the redeem of a trip
 * does: the browser's note of whose session it is changes first, then the page is loaded anew by `go`, so nothing of
 * whoever was here before goes on. Resolves with what went wrong, and does not resolve once the page is on its way.
 */
export async function signInWithCode(
  code: string,
  go: () => void = () => window.location.reload(),
): Promise<CodeProblem> {
  const surface = (await appHere()) === 'ready' ? 'ios' : surfaceHere()
  noteSigningIn()
  const answer = await post<CodeProblem | Redeemed>(
    '/api/auth/review',
    () => Promise.resolve({ code, surface }),
    async (res) => {
      if (!res.ok) return refusedCode(res.status)
      const sent = (await res.json().catch(() => null)) as { account?: unknown } | null
      return { account: typeof sent?.account === 'string' ? sent.account : '', isNew: false }
    },
    { line: 'unfinished' },
  )
  if ('line' in answer) {
    if (answer.line === 'unfinished') noteAccountHere('')
    noteSignInOver(false)
    return answer
  }
  noteAccountHere(answer.account)
  noteSignedIn(answer.account)
  forgetLeaving()
  noteSignInOver(true)
  forgetEndedWhy()
  go()
  return new Promise<never>(() => undefined)
}
