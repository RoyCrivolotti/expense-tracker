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
