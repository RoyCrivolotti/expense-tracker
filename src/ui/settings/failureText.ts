import { ApiError, isNotSaved } from '#src/data/apiClient.ts'

/** Why a request failed: what the app or its server says, or plain words where the browser's own are all there is. */
export const failureText = (error: unknown): string =>
  error instanceof ApiError || isNotSaved(error)
    ? (error as Error).message
    : 'Can\u2019t reach Keel. Check your connection and try again.'
