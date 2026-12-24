/**
 * How often anyone may start a sign-in, counted in D1 per minute (`sign_in_attempts`). Starting a sign-in and posting a
 * notice in the App Store's name are the two public routes that can write, so they are the ones counted; a callback or
 * hand-over the server does not know reads once and writes nothing, and needs no counter of its own.
 *
 * Starts travel in two lanes: `start:seen` for a browser that has finished a sign-in before, `start:new` for any other.
 * Each lane takes 300 a minute in all and 10 a minute from one key, and a flood that fills one lane leaves the other
 * alone. There is no ceiling past which every start fails: the totals bound what a flood can cost, and a flood can only
 * make the people in its own lane wait a minute.
 *
 * In the `seen` lane the key is the person the browser's device mark names, so one person is one key however many
 * marks they collect. In the `new` lane it is the address the request came from: an IPv4 address, or the /64 an IPv6
 * address is in, since one home or one server is given a whole /64 and counting single IPv6 addresses would be no limit
 * at all. Only a keyed hash of it is stored, never the address. A request with no address is counted under one shared
 * key, never under none.
 *
 * The store's claims and refreshes share the same counter in a third lane, `store-claim`, keyed by the person's number,
 * since only someone signed in reaches them. It is counted before Apple is asked anything.
 *
 * The App Store's notices have three lanes, since anyone can post one. Every notice is counted by address before it is
 * read: in `apple-notify` when it comes from the addresses Apple says it sends from, in `apple-notify:elsewhere` when it
 * does not, so a flood from anywhere else cannot turn Apple's own away. `apple-ask` counts the calls to Apple that notices lead to, by the person whose subscription it is,
 * so one who knows a subscription's id cannot spend Apple's limit from many addresses or with many notices at once.
 *
 * `review` counts wrong tries of the review code (`reviewSignIn.ts`) by address, as `start:new` does, in two steps. An
 * address is held to its own 5 a minute before its code is looked at (`holdToOwnLimit`), so once it has had them it
 * learns nothing more, right code or wrong, until the minute is over; only its own tries count there, so nobody else
 * can hold it. The 60 a minute from everyone is counted after the code is found wrong (`countInTotal`), since counted
 * before it would let a stranger shut the reviewer out from anywhere. The right code is never counted. Past the 60 a
 * wrong try still writes its own address's count, so filling the total frees no address from its five: that is one row
 * per address a minute, deleted with the rest after an hour, and a held address writes nothing.
 */
import { HttpError } from '../http'

export type Lane =
  'start:new' | 'start:seen' | 'store-claim' | 'apple-notify' | 'apple-notify:elsewhere' | 'apple-ask' | 'review'

/** Starts a lane takes in one minute, from everyone together. */
export const LANE_TOTAL_PER_MINUTE = 300
/** Starts a lane takes in one minute from one key. */
export const PER_KEY_PER_MINUTE = 10
/** Store claims and refreshes one person may make in a minute. */
export const STORE_CLAIMS_PER_MINUTE = 20
/** App Store notices read in a minute from one address, and from everyone in the same lane. */
export const NOTICES_PER_MINUTE = 120
export const NOTICES_TOTAL_PER_MINUTE = 1200
/** Calls to Apple that notices may lead to in a minute about one person, and about everyone. */
export const NOTICE_ASKS_PER_MINUTE = 5
export const NOTICE_ASKS_TOTAL_PER_MINUTE = 300
/**
 * Wrong tries of the review code from one address in a minute, past which the address is held before its code is
 * compared, and from everyone, past which a wrong try is a 429 instead of a 401.
 */
export const REVIEW_TRIES_PER_MINUTE = 5
export const REVIEW_TRIES_TOTAL_PER_MINUTE = 60

/**
 * What each lane takes in a minute, from one key and from everyone. The store's lane has no total: its callers are
 * signed in and each is held to their own count, and a ceiling a flood of sign-ups could fill would make every paying
 * person wait with them.
 *
 * The notices' totals are what a flood can cost. Apple takes 3,000 status calls a minute from Keel in all, so the
 * total of `apple-ask` leaves nine in ten of them to people claiming a purchase.
 */
const LIMITS: Record<Lane, { perKey: number; total: number }> = {
  'start:new': { perKey: PER_KEY_PER_MINUTE, total: LANE_TOTAL_PER_MINUTE },
  'start:seen': { perKey: PER_KEY_PER_MINUTE, total: LANE_TOTAL_PER_MINUTE },
  'store-claim': { perKey: STORE_CLAIMS_PER_MINUTE, total: Number.MAX_SAFE_INTEGER },
  'apple-notify': { perKey: NOTICES_PER_MINUTE, total: NOTICES_TOTAL_PER_MINUTE },
  'apple-notify:elsewhere': { perKey: NOTICES_PER_MINUTE, total: NOTICES_TOTAL_PER_MINUTE },
  'apple-ask': { perKey: NOTICE_ASKS_PER_MINUTE, total: NOTICE_ASKS_TOTAL_PER_MINUTE },
  review: { perKey: REVIEW_TRIES_PER_MINUTE, total: REVIEW_TRIES_TOTAL_PER_MINUTE },
}

/** The key a person is counted under in the `store-claim` and `apple-ask` lanes: their number, which is no address. */
export function personKey(userId: number): string {
  return `user:${userId}`
}
/** Counts are kept this many minutes, then deleted by a later start. */
export const KEEP_MINUTES = 60

/** The `who` of a lane's total; every other `who` is 32 hex characters. */
const TOTAL = '*'

const MINUTE_MS = 60_000

/** The minute a moment falls in, counted from the epoch. */
export function minuteOf(now: Date): number {
  return Math.floor(now.getTime() / MINUTE_MS)
}

const IPV4 = /^(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}$/
const HEXTET = /^[0-9a-f]{1,4}$/

/** The eight groups of an IPv6 address, or null when it is not one. A trailing dotted IPv4 counts as two groups. */
function ipv6Groups(address: string): string[] | null {
  let text = address.toLowerCase()
  const zone = text.indexOf('%')
  if (zone >= 0) text = text.slice(0, zone)
  const lastColon = text.lastIndexOf(':')
  const tail = text.slice(lastColon + 1)
  if (tail.includes('.')) {
    if (!IPV4.test(tail)) return null
    const [a, b, c, d] = tail.split('.').map(Number) as [number, number, number, number]
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const part = (half: string | undefined) => (half === undefined || half === '' ? [] : half.split(':'))
  const head = part(halves[0])
  const rest = part(halves[1])
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const groups = [...head, ...Array<string>(halves.length === 1 ? 0 : missing).fill('0'), ...rest]
  if (!groups.every((group) => HEXTET.test(group))) return null
  return groups.map((group) => parseInt(group, 16).toString(16))
}

/**
 * The block an address is counted under: the address itself for IPv4 (an IPv4 address written as IPv6 included), the
 * first four groups for IPv6, or null when the text is not an address.
 */
export function addressBlock(address: string): string | null {
  const text = address.trim()
  if (IPV4.test(text)) return `v4:${text}`
  const groups = ipv6Groups(text)
  if (groups === null) return null
  const mapped = groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff'
  if (mapped) {
    const [high, low] = [parseInt(groups[6] as string, 16), parseInt(groups[7] as string, 16)]
    return `v4:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
  }
  return `v6:${groups.slice(0, 4).join(':')}`
}

/** Every request without a readable address shares this one key. */
const NO_ADDRESS = 'no-address'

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
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))
  return [...mac.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The `who` a request is counted under in the `new` lane: a keyed hash of its address block, never the address. */
export function addressKey(
  request: Request,
  secret: string,
): Promise<string> {
  const address = request.headers.get('cf-connecting-ip')
  const block = address === null ? null : addressBlock(address)
  return keyedHash(secret, block ?? NO_ADDRESS)
}

/**
 * The lane a notice is counted in. Apple says its notices, of both environments, come from 17.0.0.0/8, all of it
 * Apple's own. That only chooses the lane: a notice from there is believed no more than any other. The address is the
 * one Cloudflare puts on the request, which a sender cannot choose, and never a forwarding header, which they can.
 */
export function noticeLane(request: Request): Lane {
  const block = addressBlock(request.headers.get('cf-connecting-ip') ?? '')
  return block?.startsWith('v4:17.') ? 'apple-notify' : 'apple-notify:elsewhere'
}

/**
 * The `who` a start is counted under in the `seen` lane: a keyed hash of the device mark (`deviceMark.ts`), which is the
 * same for one person in every browser, so a person, and a mark copied anywhere, is one key, held to 10 a minute.
 */
export function markKey(
  mark: string,
  secret: string,
): Promise<string> {
  return keyedHash(secret, `mark:${mark}`)
}

/** The lane's total this minute, read inside the statement that counts a key, so the two cannot disagree. */
const LANE_TOTAL = `(SELECT t.n FROM sign_in_attempts t WHERE t.bucket = ?1 AND t.who = '*' AND t.minute = ?3)`

/**
 * The statement to pass as `admitted` by a caller with nothing of its own to write: a row only when the count let the
 * request in.
 */
export function admittedOnly(db: D1Database): D1PreparedStatement {
  return db.prepare('SELECT 1 AS admitted WHERE changes() = 1')
}

/**
 * Lets one request into `lane` as `who` and runs `admitted` for it, or refuses it with 429 and `Retry-After` when the
 * key or the lane as a whole has had its limit this minute (`LIMITS`). The check and the count are one statement, in one
 * batch with the start's own write, and D1 runs a batch alone and in order: two starts sent at the same moment cannot both see the last free
 * place, so the limits hold exactly however many are in flight at once.
 *
 * In the batch: the key's count goes up only while the lane is under its limit (otherwise the `SELECT` gives no row,
 * so the upsert does nothing) and the key under its own; the lane's total goes up only if the key's did (`changes()`);
 * and `admitted`, which must be written `INSERT … SELECT … WHERE changes() = 1 RETURNING …`, runs only if the total did.
 * A refused start therefore writes nothing at all. The first start of a minute then deletes counts older than an hour, and tells the caller so that it
 * can do the same for what it keeps.
 */
export async function admitAndRun(
  db: D1Database,
  lane: Lane,
  who: string,
  now: Date,
  admitted: D1PreparedStatement,
): Promise<{ firstThisMinute: boolean }> {
  const minute = minuteOf(now)
  const [, total, run] = await db.batch<{ n?: number }>([
    db
      .prepare(
        `INSERT INTO sign_in_attempts (bucket, who, minute, n)
         SELECT ?1, ?2, ?3, 1 WHERE COALESCE(${LANE_TOTAL}, 0) < ?5
         ON CONFLICT (bucket, who, minute) DO UPDATE SET n = n + 1 WHERE n < ?4`,
      )
      .bind(lane, who, minute, LIMITS[lane].perKey, LIMITS[lane].total),
    db
      .prepare(
        `INSERT INTO sign_in_attempts (bucket, who, minute, n)
         SELECT ?1, '${TOTAL}', ?2, 1 WHERE changes() = 1
         ON CONFLICT (bucket, who, minute) DO UPDATE SET n = n + 1
         RETURNING n`,
      )
      .bind(lane, minute),
    admitted,
  ])
  if ((run?.results.length ?? 0) === 0) throw tooMany(now)
  const firstThisMinute = total?.results[0]?.n === 1
  if (firstThisMinute) await forgetOldCounts(db, minute)
  return { firstThisMinute }
}

/** The 429 of a refused request, with the seconds left in its minute. */
function tooMany(now: Date): HttpError {
  const retryAfter = Math.max(1, Math.ceil(((minuteOf(now) + 1) * MINUTE_MS - now.getTime()) / 1000))
  return new HttpError(429, 'Too many attempts. Wait a minute and try again.', { 'Retry-After': String(retryAfter) })
}

/** Deletes counts older than an hour; run by the first count of a minute. */
async function forgetOldCounts(
  db: D1Database,
  minute: number,
): Promise<void> {
  await db
    .prepare('DELETE FROM sign_in_attempts WHERE minute < ?')
    .bind(minute - KEEP_MINUTES)
    .run()
}

/**
 * Counts one request under `who` in `lane`, or refuses it with 429 when `who` has had its own limit this minute, before
 * anything the request carries is looked at. Only `who`'s own count is read, never the lane's total, so nobody else can
 * hold it. The check and the count are one statement, so requests sent at once cannot all see the last free place, and a
 * refused one writes nothing. A request that turns out not to count is given back with `giveBack`, at the same `now`.
 */
export async function holdToOwnLimit(
  db: D1Database,
  lane: Lane,
  who: string,
  now: Date,
): Promise<void> {
  const counted = await db
    .prepare(
      `INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT (bucket, who, minute) DO UPDATE SET n = n + 1 WHERE n < ?4
       RETURNING n`,
    )
    .bind(lane, who, minuteOf(now), LIMITS[lane].perKey)
    .first()
  if (counted === null) throw tooMany(now)
}

/** Takes back the count `holdToOwnLimit` made at `now`, leaving no row where there was none. */
export async function giveBack(
  db: D1Database,
  lane: Lane,
  who: string,
  now: Date,
): Promise<void> {
  const where = 'bucket = ?1 AND who = ?2 AND minute = ?3'
  const minute = minuteOf(now)
  await db.batch([
    db.prepare(`UPDATE sign_in_attempts SET n = n - 1 WHERE ${where}`).bind(lane, who, minute),
    db.prepare(`DELETE FROM sign_in_attempts WHERE ${where} AND n <= 0`).bind(lane, who, minute),
  ])
}

/** Counts one request in `lane`'s total for the minute, or refuses it with 429 when the total has been reached. */
export async function countInTotal(
  db: D1Database,
  lane: Lane,
  now: Date,
): Promise<void> {
  const minute = minuteOf(now)
  const total = await db
    .prepare(
      `INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES (?1, '${TOTAL}', ?2, 1)
       ON CONFLICT (bucket, who, minute) DO UPDATE SET n = n + 1 WHERE n < ?3
       RETURNING n`,
    )
    .bind(lane, minute, LIMITS[lane].total)
    .first<{ n: number }>()
  if (total === null) throw tooMany(now)
  if (total.n === 1) await forgetOldCounts(db, minute)
}
