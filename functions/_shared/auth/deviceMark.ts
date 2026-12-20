/**
 * The device mark: a cookie a successful redeem leaves in the browser, so that its next start of a sign-in travels in
 * the lane of browsers that have signed in before (`rateCounter.ts`), which a flood of strangers cannot fill. It is not
 * a session, and outlives signing out.
 *
 * Its value names the person who signed in, by a keyed hash of their number under `SIGN_IN_RATE_KEY`, followed by a
 * keyed hash of that, so the server can tell a mark it made from one made up without storing any. Only the server can
 * link it to the person. The lane counts the person the mark names: however many times one person signs in, in however
 * many browsers, their marks are one key, held to 10 starts a minute, and filling the lane takes 30 people. A forged
 * mark counts as no mark, and a copied one is its person's key.
 */
import { base64urlEncode } from '../es256'
import { sameBytes } from './sameBytes'
import { attributesFor, isLocalHostname } from './sessionCookie'

const DEPLOYED_NAME = '__Host-keel_seen'
const LOCAL_NAME = 'keel_seen'

/** 400 days, the longest Chrome keeps any cookie. */
export const DEVICE_MARK_MAX_AGE_SECONDS = 400 * 24 * 60 * 60

/** 16 bytes of the person's keyed hash and 16 of the hash of those, each in base64url without padding. */
const MARK_SHAPE = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})$/

/** Keep the mark's two hashes apart from each other and from anything else hashed under the same key. */
const PERSON = 'device-mark-person:'
const CHECK = 'device-mark:'

export function deviceMarkName(hostname: string): string {
  return isLocalHostname(hostname) ? LOCAL_NAME : DEPLOYED_NAME
}

async function keyedHash(
  secret: string,
  text: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return base64urlEncode(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))).slice(0, 16),
  )
}

/** The mark for person `userId`: the same in every browser they sign in on, and only the server can make it. */
export async function deviceMarkFor(
  secret: string,
  userId: number,
): Promise<string> {
  const person = await keyedHash(secret, `${PERSON}${userId}`)
  return `${person}.${await keyedHash(secret, `${CHECK}${person}`)}`
}

/**
 * The mark the request carries, when the server made it under `secret`; null when there is none, or what is there is
 * not a mark's shape or was not made here. The hash is compared in constant time.
 */
export async function readDeviceMark(
  request: Request,
  secret: string,
): Promise<string | null> {
  const name = deviceMarkName(new URL(request.url).hostname)
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || part.slice(0, at).trim() !== name) continue
    const value = part.slice(at + 1).trim()
    const shape = MARK_SHAPE.exec(value)
    if (shape === null) return null
    const expected = new TextEncoder().encode(await keyedHash(secret, `${CHECK}${shape[1] as string}`))
    return sameBytes(expected, new TextEncoder().encode(shape[2])) ? value : null
  }
  return null
}

/** The `Set-Cookie` value that leaves `mark` in the browser on `hostname`. */
export function deviceMarkCookie(
  hostname: string,
  mark: string,
): string {
  return `${deviceMarkName(hostname)}=${mark}; ${attributesFor(hostname)}; Max-Age=${DEVICE_MARK_MAX_AGE_SECONDS}`
}

/** The `Set-Cookie` value that makes the browser drop it: the person it names is gone. */
export function clearedDeviceMarkCookie(hostname: string): string {
  return `${deviceMarkName(hostname)}=; ${attributesFor(hostname)}; Max-Age=0`
}
