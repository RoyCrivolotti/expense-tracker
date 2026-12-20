import type { ProofOutcome } from './accountDeleting'
import type { Trip } from './signInTrips'
import type { SignInProblem } from './signInWords'
import { post } from './signInPost'
import { HANDOVER, returnedWithout } from './tripAnswers'

/** What a confirmation came back with: a proof stamped on this session, or what went wrong. */
export async function finishProof(
  kind: string,
  value: string,
  trip: Trip,
): Promise<ProofOutcome> {
  const problem = (line: Exclude<SignInProblem['line'], 'provider-down'>): ProofOutcome => ({
    proved: false,
    problem: { line },
  })
  // Through another account than the first sign-in's, which is the one way a confirmation is turned back.
  if (kind !== 'signed-in' && value === 'not-first') return problem('different-account')
  if (kind !== 'signed-in') return { proved: false, problem: returnedWithout(value, trip) }
  if (trip.verifier === '') return problem('too-long')
  if (!HANDOVER.test(value)) return problem('failed')
  return post<ProofOutcome>(
    '/api/account/sign-ins/finish',
    () => Promise.resolve({ handover: value, verifier: trip.verifier }),
    (res) => {
      if (res.ok) return Promise.resolve({ proved: true })
      // A hand-over that is late, spent or not this session's: the 10 minutes are the likeliest reason.
      if (res.status === 409) return Promise.resolve(problem('too-long'))
      if (res.status === 429) return Promise.resolve(problem('too-many'))
      return Promise.resolve(problem(res.status >= 500 ? 'keel-error' : 'failed'))
    },
    problem('unreachable'),
  )
}
