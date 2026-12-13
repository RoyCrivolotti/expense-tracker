/**
 * The write guard of the app's own sign-in hosts. Closed unless entitled: there is no setting that turns it off, so an
 * address where nobody is entitled lets nobody write. It is never asked on a Cloudflare Access host, which is why the
 * middleware calls it from the session branch alone.
 */
import { error, json } from '../http'
import { getEntitlement } from './entitlement'
import { isAllowedWrite } from './allowedWrites'

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Null when the request may go on, or the answer that refuses it. Every read goes on, which is what keeps export
 * working for someone whose month ran out. A write on the allowed list goes on. Any other write is a 402 unless the
 * person is entitled; 402 rather than 403, because the page reads a 403 as "refused, drop your saved copies". A read of
 * the entitlement that fails, or a person with no number, is a 503: an error is never a pass.
 */
export async function refuseUnentitledWrite(
  db: D1Database,
  userId: number | null,
  method: string,
  path: string,
): Promise<Response | null> {
  if (READS.has(method) || isAllowedWrite(method, path)) return null
  if (userId === null) {
    console.error('entitlement: a session host request has no person; refusing the write')
    return error(503, 'Writing is unavailable right now')
  }
  let entitled: boolean
  try {
    entitled = (await getEntitlement(db, userId)).entitled
  } catch (e) {
    console.error(
      'entitlement: could not be read; refusing the write',
      e instanceof Error ? e.message : 'unknown error',
    )
    return error(503, 'Writing is unavailable right now')
  }
  if (entitled) return null
  return json({ error: 'A subscription is needed to make changes', code: 'subscription_required' }, 402)
}
