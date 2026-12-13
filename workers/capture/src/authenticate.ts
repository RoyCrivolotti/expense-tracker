import { isEmailAllowed, requireExpensesGroupGrant } from '#functions/_shared/access/accessAuthorizer.ts'
import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { HttpError } from '#functions/_shared/http.ts'
import type { AccessRepository } from '#src/domain/ports/accessRepository.ts'
import type { CaptureKey } from '#src/domain/ports/captureKeys.ts'
import type { CaptureRepository } from '#src/domain/ports/captureRepository.ts'
import { parseCaptureKey, secretMatches } from '#src/domain/capture/index.ts'
import type { CaptureEnv } from './env'

const BEARER = /^Bearer (xpk_[0-9a-f]{16}_[0-9a-f]{64})$/

/** Compared against when the id is unknown, so a miss takes about as long as a wrong secret. */
const DUMMY_HASH = '0'.repeat(64)

/**
 * The text of a well-formed `Authorization: Bearer <key>` header, or null. Two headers arrive joined with a comma and
 * fail the pattern, as does any other scheme. Nothing here touches the database.
 */
export function bearerKey(request: Request): string | null {
  const match = BEARER.exec(request.headers.get('authorization') ?? '')
  return match ? (match[1] as string) : null
}

/**
 * Whether the key's owner may still use the app: the allow-list says yes, or the person the owner names is entitled.
 * The allow-list is asked first and settles everyone on it, so their key never waits on, or fails with, the newer
 * tables. Either half throws on a database failure rather than answer.
 */
async function stillAllowed(
  access: AccessRepository,
  env: CaptureEnv,
  owner: string,
): Promise<boolean> {
  return (await onAllowList(access, env, owner)) || (await isEntitled(env.DB, owner))
}

async function onAllowList(
  access: AccessRepository,
  env: CaptureEnv,
  owner: string,
): Promise<boolean> {
  try {
    if (!(await isEmailAllowed(access, env, owner))) return false
    await requireExpensesGroupGrant(access, env, owner)
    return true
  } catch (e) {
    // The authorizer says no by throwing 403. Any other failure is the database's, and must not read as a no.
    if (e instanceof HttpError && e.status === 403) return false
    throw e
  }
}

/** An owner with no person row, such as one approved by address after the people were carried over, is not entitled. */
async function isEntitled(
  db: D1Database,
  owner: string,
): Promise<boolean> {
  const user = await createD1UserRepository({ DB: db }).findByOwner(owner)
  return user !== null && (await getEntitlement(db, user.id)).entitled
}

/**
 * The key row for a well-formed key that is live and whose owner may still use the app, or null for every other
 * reason. Which reason is never told apart. A database failure throws, so it is never answered as a success.
 */
export async function authenticate(
  key: string,
  env: CaptureEnv,
  captures: CaptureRepository,
  access: AccessRepository,
): Promise<CaptureKey | null> {
  const parts = parseCaptureKey(key)
  if (!parts) return null
  const row = await captures.findKey(parts.keyId)
  const matched = await secretMatches(row?.secretHash ?? DUMMY_HASH, parts.secret)
  if (!row || !matched || row.revokedAt !== null) return null
  return (await stillAllowed(access, env, row.owner)) ? row : null
}
