import { checkFor, isOnComputer, resolveIdentity, type Identity } from '../_shared/auth/resolveIdentity'
import { isPublicRoute } from '../_shared/auth/publicRoutes'
import { clearedSessionCookie } from '../_shared/auth/sessionCookie'
import { START_PATH, refuseUntilStarted } from '../_shared/auth/startedGuard'
import { refuseUnentitledWrite } from '../_shared/entitlement/writeGuard'
import { requireAllowedEmail, requireExpensesGroupGrant, requireOwnerEmail } from '../_shared/access/accessAuthorizer'
import { touchLastSeenIfNeeded } from '../_shared/access/accessService'
import { createAccessDeps } from '../_shared/access/createAccessDeps'
import type { Env, ExpensesData } from '../_shared/env'
import { createD1AccessRepository } from '../_shared/adapters/d1AccessRepository'
import { createD1ExpenseRepository } from '../_shared/adapters/d1ExpenseRepository'
import { HttpError, error } from '../_shared/http'
import { routePath } from '../_shared/routePath'
import { withDefaultResponseHeaders, withNothingKept } from '../_shared/defaultResponseHeaders'
import { assertWriteIsSameOriginJson } from '../_shared/requestHygiene'
import { toHttpError } from '../_shared/mapAppError'
import { bumpRevision, bumpRevisionReadingPrevious } from '../_shared/dbRevision'
import { withWriteReceipt } from '../_shared/writeReceipt'

/**
 * The routes that answer to anyone Access has signed in, on the allow-list or not: a person asks for access, and asks
 * whether they have it, before anyone has approved them. The list is exact, so a route added under /api/access is
 * behind the allow-list until it is named here.
 */
const SIGNED_IN_ONLY_PATHS = new Set([
  '/api/access/request',
  '/api/access/status',
  '/api/access/grants',
  '/api/access/groups',
])

/** Everything under here is the owner's: the middleware refuses anyone else before the route runs. */
const ADMIN_PREFIX = '/api/access/admin/'

/**
 * The app's own sign-in, the person's account, and the store that sells its subscription. Their routes exist only on a
 * host in `SESSION_HOSTS`; anywhere else each prefix is a 404, so the old address never sees them.
 */
const SESSION_ONLY_PREFIXES = ['/api/auth', '/api/account', '/api/store']

const isUnder = (
  path: string,
  prefix: string,
) => path === prefix || path.startsWith(`${prefix}/`)

/**
 * Whether `path` exists for the check the host chose. The old address has no sign-in, account or store routes. A session
 * host has no access-request routes and no admin routes: who is let in there is decided by signing in, and the owner's
 * screens stay behind Cloudflare Access.
 */
function existsFor(
  via: Identity['via'],
  path: string,
): boolean {
  if (via === 'access') return !SESSION_ONLY_PREFIXES.some((prefix) => isUnder(path, prefix))
  return path === '/api/access/status' || !path.startsWith('/api/access/')
}

const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Leaving. Refused for want of a live session, it still clears the cookie, so a browser does not keep a dead one. */
const SIGN_OUT_PATHS = new Set(['/api/auth/sign-out', '/api/auth/sign-out-everywhere'])

async function identityOf(
  request: Request,
  env: Env,
  path: string,
): Promise<Identity> {
  try {
    return await resolveIdentity(request, env)
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 401 || request.method !== 'POST' || !SIGN_OUT_PATHS.has(path)) throw e
    const cleared = clearedSessionCookie(new URL(request.url).hostname)
    throw new HttpError(401, e.message, { ...e.headers, 'Set-Cookie': cleared })
  }
}

const PREFIXES_LEAVING_DATASET_ALONE = [
  '/api/capture-keys',
  '/api/push-subscriptions',
  '/api/push-settings',
  '/api/account/sign-ins',
  '/api/store',
  // A ledger is as empty after it was started as before.
  START_PATH,
]

/**
 * Writes that change nothing the dataset's readers see, so they leave its revision alone: replacing the token would
 * make every cached copy of the person's ledger miss for no reason. Capture keys, card links, un-ignoring a capture
 * template, forgetting a card-bill answer, a device's push subscription or the person's choice of notifications,
 * signing out, confirming it is the person or changing which sign-ins they have, and the store's writes, which change
 * only who is entitled, are such writes. So is deleting the account, which takes the revision with everything else.
 * Submitting a recommendation is not one of them, since it adds an expense, and nor is marking one a card's bill,
 * which marks a statement paid.
 */
function leavesDatasetAlone(path: string): boolean {
  if (PREFIXES_LEAVING_DATASET_ALONE.some((prefix) => isUnder(path, prefix))) return true
  if (path === '/api/capture-cards' || path === '/api/capture-card-bills') return true
  if (path === '/api/auth/sign-out' || path === '/api/auth/sign-out-everywhere') return true
  // A revision written after this one would be a row of somebody who is gone.
  if (path === '/api/account') return true
  if (/^\/api\/capture-templates\/[^/]+\/unignore$/.test(path)) return true
  return /^\/api\/recommendations\/[^/]+\/(dismiss|link|not-card-bill|same|different)$/.test(path)
}

/**
 * Replace the owner's dataset revision before the handler runs and again after it, whether it
 * returned, answered with an error or threw (a write can land and the request still fail).
 *
 * The token the first bump replaced goes to the handler as `revisionBeforeWrite`, so that a write
 * made from a view of the ledger can be refused when the ledger has changed since that view.
 *
 * Before: if the Worker is cut off mid-write, nothing after the handler runs, and the token has
 * still moved for everyone who cached earlier. After: a reader who arrives mid-write caches the old
 * data under the first token, and only the second bump makes that copy miss. That one is retried
 * once, because a write with no bump after it leaves such a copy valid until the owner's next write.
 *
 * A write that worked answers with the token it found and the one it left (`withWriteReceipt`), so that
 * the browser that made it can keep its revision. The second is sent only if the second bump replaced
 * the token the first one left: otherwise another write began or ended in between, and the ledger at
 * the new token is not just the old one plus this write.
 */
async function aroundWrite(
  db: D1Database,
  owner: string,
  data: ExpensesData,
  run: () => Promise<Response>,
): Promise<Response> {
  const first = await bumpRevisionReadingPrevious(db, owner)
  data.revisionBeforeWrite = first.previous
  let response: Response
  try {
    response = await run()
  } catch (e) {
    await bumpRevision(db, owner).catch((bumpError) => {
      console.error('revision bump after a failed write also failed', bumpError)
    })
    throw e
  }
  const last = await bumpRevisionReadingPrevious(db, owner).catch(() => bumpRevisionReadingPrevious(db, owner))
  const consecutive = first.token !== null && last.previous === first.token
  return withWriteReceipt(response, { before: first.previous, after: consecutive ? last.token : null })
}

/** Request checks, auth gate and uniform error handling for every /api/* route. */
const handle: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    const pathname = new URL(context.request.url).pathname
    assertWriteIsSameOriginJson(context.request, pathname)
    // Every rule below compares this form, which matches what the router serves (routePath.ts).
    const path = routePath(pathname)
    // The hostname chooses the check before any credential is read (resolveIdentity.ts).
    const via = checkFor(context.request, context.env)
    if (!existsFor(via, path)) return error(404, 'Not found')
    // Signing in, and the App Store's notices, are all a session host does with no one signed in (publicRoutes.ts).
    if (via === 'session' && isPublicRoute(context.request.method, path)) return await context.next()
    const identity = await identityOf(context.request, context.env, path)
    context.data.identity = identity
    context.data.repo = createD1ExpenseRepository(context.env)
    if (identity.via === 'session') {
      const response = await onSessionHost(context, identity, path)
      return isOnComputer(identity) ? withNothingKept(response) : response
    }

    const email = identity.owner
    const accessRepo = createD1AccessRepository(context.env)
    context.data.authenticatedEmail = email
    context.data.accessRepo = accessRepo
    context.data.owner = ''

    if (SIGNED_IN_ONLY_PATHS.has(path)) {
      return await context.next()
    }
    if (path.startsWith(ADMIN_PREFIX)) {
      // The owner may not be on the allow-list (a fresh database), so this is not the group check below. Each
      // admin service function checks again; this one covers a route added without it.
      requireOwnerEmail(context.env, email)
      return await context.next()
    }

    await requireAllowedEmail(accessRepo, context.env, email)
    await requireExpensesGroupGrant(accessRepo, context.env, email)
    context.data.owner = email
    const deps = createAccessDeps(context.env)
    await touchLastSeenIfNeeded(deps, email)
    if (READ_ONLY_METHODS.has(context.request.method) || leavesDatasetAlone(path)) return await context.next()
    return await aroundWrite(context.env.DB, email, context.data, () => context.next())
  } catch (e) {
    // Routes that do not catch their own errors land here, and used to answer a
    // validation failure with 500 while the routes that did catch answered 400. The
    // same mapping in both places makes the status depend on the error, not the route.
    const mapped = toHttpError(e)
    return error(mapped.status, mapped.message, mapped.headers, mapped.code)
  }
}

/**
 * A request on a session host, from a live session. Anyone signed in may use the app, once they have started a ledger;
 * the allow-list and its groups are the old address's. A write must then pass the entitlement guard. Both are asked here
 * and nowhere on the Access path, so the old address can never be refused by either.
 */
async function onSessionHost(
  context: Parameters<PagesFunction<Env, string, ExpensesData>>[0],
  identity: Identity,
  path: string,
): Promise<Response> {
  context.data.owner = identity.owner
  context.data.authenticatedEmail = ''
  context.data.accessRepo = createD1AccessRepository(context.env)
  const { method } = context.request
  const refused =
    refuseUntilStarted(identity, method, path) ??
    (await refuseUnentitledWrite(context.env.DB, identity.userId, method, path))
  if (refused) return refused
  if (READ_ONLY_METHODS.has(method) || leavesDatasetAlone(path)) return await context.next()
  return await aroundWrite(context.env.DB, identity.owner, context.data, () => context.next())
}

export const onRequest: PagesFunction<Env, string, ExpensesData> = async (context) =>
  withDefaultResponseHeaders(await handle(context))
