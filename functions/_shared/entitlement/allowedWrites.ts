/**
 * The writes a person who is not entitled may still make, on the app's own sign-in hosts. Every other write there is
 * refused with 402 until it is named here, exact method and path, with why. Each `:id` stands for one path segment.
 * Creating a capture key or card, answering a recommendation and saving a push subscription are not here: whether a
 * write moves the ledger's revision is a different question, answered by the middleware's own list.
 */
export const ALLOWED_WRITES: readonly { method: string; path: string; why: string }[] = [
  { method: 'POST', path: '/api/auth/sign-out', why: 'leaving' },
  { method: 'POST', path: '/api/auth/sign-out-everywhere', why: 'leaving' },
  { method: 'POST', path: '/api/auth/welcome', why: 'a new person confirms the ledger before anything else' },
  {
    method: 'POST',
    path: '/api/account/sign-ins/start',
    why: 'confirming it is you, and reaching the sign-in that pays',
  },
  {
    method: 'POST',
    path: '/api/account/sign-ins/finish',
    why: 'confirming it is you, and reaching the sign-in that pays',
  },
  { method: 'DELETE', path: '/api/account/sign-ins/:id', why: 'removing a way in' },
  { method: 'DELETE', path: '/api/account', why: 'deleting the account always works' },
  { method: 'DELETE', path: '/api/capture-keys/:id', why: 'switching things off' },
  { method: 'DELETE', path: '/api/push-subscriptions/:id', why: 'switching things off' },
]

/** Any write under here: the purchase that makes the person entitled. */
export const STORE_PREFIX = '/api/store/'

function matches(
  pattern: string,
  path: string,
): boolean {
  const want = pattern.split('/')
  const got = path.split('/')
  return want.length === got.length && want.every((part, i) => (part === ':id' ? got[i] !== '' : part === got[i]))
}

/** Whether `method` on `path` (without a trailing slash) is a write a person who is not entitled may make. */
export function isAllowedWrite(
  method: string,
  path: string,
): boolean {
  if (path.startsWith(STORE_PREFIX) && path.length > STORE_PREFIX.length) return true
  return ALLOWED_WRITES.some((write) => write.method === method && matches(write.path, path))
}
