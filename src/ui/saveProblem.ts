import { isNotSaved } from '#src/data/apiClient.ts'

/**
 * What a form says when its save failed. Null when the sign-in had ended: that is said over the form, with the way to sign
 * in again (`useSignInAgain`), and is not said twice.
 */
export function saveProblem(
  error: unknown,
  otherwise: string,
): string | null {
  if (isNotSaved(error)) return null
  return error instanceof Error ? error.message : otherwise
}

/**
 * For a change nobody waits on (`void actions.x()`): a refusal said over the form already (the sign-in ended, or there is
 * no subscription) is dropped, and anything else still reaches the last line of defence (`useFailureToast`).
 */
export function unlessSaidElsewhere(change: Promise<unknown>): Promise<void> {
  return change.then(
    () => undefined,
    (error: unknown) => {
      if (!isNotSaved(error)) throw error
    },
  )
}
