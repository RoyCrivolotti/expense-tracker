import { NO_ANSWER } from '#src/data/answerLimits.ts'

export type AccessErrorKind = 'connection' | 'auth' | 'other'

const CONNECTION = ['no-response', 'failed to fetch', 'networkerror', 'load failed', 'status":0', 'status: 0']
const AUTH = ['not authenticated', 'not authorised', 'signed out', '(401)', '(403)']

/** Classify access-check failures for recovery UI (PWA vs browser). */
export function classifyAccessError(message: string): AccessErrorKind {
  const lower = message.toLowerCase()
  const says = (words: string[]) => words.some((word) => lower.includes(word))
  if (message === NO_ANSWER || says(CONNECTION)) return 'connection'
  return says(AUTH) ? 'auth' : 'other'
}

export function isStandaloneDisplay(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  )
}
