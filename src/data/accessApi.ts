import type { AccessGroupId, GroupGrants } from '../domain/accessGroups'
import { accountHere } from './accountHere'
import { NO_ANSWER } from './answerLimits'
import { req } from './apiClient'

export type { AccessGroupId, GroupGrants }

export type AccessStatus = 'allowed' | 'pending' | 'rejected' | 'none'

/** What both addresses answer alike. */
interface AnswerOnBoth {
  status: AccessStatus
  isOwner?: boolean
  pendingCount?: number
  requestedAt?: string
  groups?: GroupGrants
  /** How many sessions the person has, this one included. Only the app's own sign-in says so, and the next two. */
  sessions?: number
  signIns?: SignIn[]
  /** How many days this session may go unused: 7 on a computer, 60 on a phone. */
  idleDays?: number
}

/** The status answer as it is sent. The old address sends none of `via`, `account`, `entitlement` and `isNew`. */
interface SentStatus extends AnswerOnBoth {
  via?: 'session'
  account?: string
  email: string | null
  entitlement?: Entitlement
  freeMonth?: FreeMonth
  isNew?: boolean
}

/** Why the person may or may not write, as the server decides it (docs/SUBSCRIPTIONS.md, "The states"). */
export type EntitlementState =
  | 'free'
  | 'free_month'
  | 'free_month_over'
  | 'trial'
  | 'paying'
  | 'renewing'
  | 'grace'
  | 'billing_retry'
  | 'lapsed'
  | 'refunded'

/**
 * What the person's subscription allows, as far as the page reads it. Every field is the server's, and may be missing from
 * an answer of an older server: only `entitled` decides anything, and the screens read the rest to say why.
 */
export interface Entitlement {
  state?: EntitlementState
  entitled?: boolean
  /** End of the period they have, null when there is none. */
  until?: string | null
  /** Apple goes on charging. */
  renews?: boolean
  /** When the account may be removed while it may not write, null when there is no such day. */
  removeAfter?: string | null
  /** The daily removal is switched on: until it is, no removal day is true to name. */
  removalOn?: boolean
  /** Which plan the subscription is, where the server's settings say, null where they do not: for the words alone. */
  plan?: 'monthly' | 'yearly' | null
}

/**
 * Keel's own free month. Before the ledger is started, what starting it will give (`none`: a new month from the press);
 * after, the person's own.
 */
export type FreeMonth = { state: 'none' } | { state: 'running' | 'over'; began: string; ends: string }

/** One way the person signs in, as far as the page shows it. */
export interface SignIn {
  provider: string
  email: string | null
  /** The sign-in the account was made with: the one that confirms it is the person. */
  first?: boolean
}

/** The status answer as the app reads it (`readStatus`), the same on both addresses. */
export interface AccessStatusResponse extends AnswerOnBoth {
  /** Which check let the person in: Cloudflare Access at the old address, or the app's own sign-in. */
  via: 'access' | 'session'
  /** What the browser keeps of the person's is kept under this, and never under `email`. */
  account: string
  /** An address to show, null when there is none. It may be a relay of Apple's, and it may change. */
  email: string | null
  /**
   * False when the account may read and not write. The old address is never asked and always may. On the app's own
   * sign-in only a plain yes is one: an answer without the entitlement is one whose server could not read it.
   */
  mayWrite: boolean
  /** True until the person has started a ledger: until then nothing but that is open to them. Never at the old address. */
  isNew: boolean
  /** Missing when the server could not read it: the person may not write, and the screens say Keel can't check. */
  entitlement?: Entitlement
  /** Missing when the server could not read it, and then nothing promises a month. */
  freeMonth?: FreeMonth
}

export interface AccessGroupMeta {
  id: AccessGroupId
  label: string
}

export interface PendingAccessRequest {
  id: string
  email: string
  requestedAt: string
}

export interface ActiveAccessUser {
  email: string
  grantedAt: string
  grantedBy: string | null
  lastSeenAt: string | null
  isOwner: boolean
  groups: GroupGrants
}

/**
 * The one reader of the status answer. The old address says who it is by their address alone, which is then their
 * account too, so what today's build saved under it is found. An answer of the app's own sign-in that names no account
 * gives nothing to keep their data under, so it counts as no answer.
 */
export function readStatus(sent: SentStatus): AccessStatusResponse {
  if (sent.via === undefined)
    return { ...sent, via: 'access', account: sent.email as string, mayWrite: true, isNew: false }
  if (!sent.account) throw new Error(NO_ANSWER)
  return {
    ...sent,
    via: sent.via,
    account: sent.account,
    mayWrite: sent.entitlement?.entitled === true,
    isNew: sent.isNew === true,
  }
}

/**
 * Who a saved copy is for, while the server has not said. The copy names an account, which is the person's address only
 * where it has the form of one: `u1042` is never shown to them as theirs.
 */
export function personOfCopy(account: string): AccessStatusResponse {
  return {
    status: 'allowed',
    via: accountHere() === null ? 'access' : 'session',
    account,
    email: account.includes('@') ? account : null,
    // Nothing is known of it, and nothing can be changed on a copy whoever it is for.
    mayWrite: true,
    // Only somebody who has a ledger has a copy of it.
    isNew: false,
  }
}

/**
 * Who is signed in and what they may open. Redirects are not followed, so that a session that has ended, which Access
 * answers with a redirect to its sign-in page, can be told from a network that does not answer (`SignInWantedError`).
 *
 * On a host of the app's own sign-in it is asked past the browser's cache. Chromium keeps a request waiting while the
 * same one is out, from any tab, so someone who has just signed in would wait for the answer about the person before.
 *
 * Being asked is a use of the app for a computer's session, and starts its 7 days again, unless it is `unattended`.
 */
export async function fetchAccessStatus(unattended = false): Promise<AccessStatusResponse> {
  const fresh: RequestInit = accountHere() === null ? {} : { cache: 'no-store' }
  const path = unattended ? '/api/access/status?unattended' : '/api/access/status'
  return readStatus(await req<SentStatus>(path, { redirect: 'manual', ...fresh }))
}

export function fetchAccessGroups(): Promise<{ groups: AccessGroupMeta[] }> {
  return req<{ groups: AccessGroupMeta[] }>('/api/access/groups')
}

export function requestAccess(): Promise<{ status: 'pending' }> {
  return req('/api/access/request', { method: 'POST' })
}

export function fetchPendingAccessRequests(): Promise<{ requests: PendingAccessRequest[] }> {
  return req('/api/access/admin/pending')
}

export function fetchActiveAccessUsers(): Promise<{ users: ActiveAccessUser[] }> {
  return req('/api/access/admin/users')
}

export function approveAccessRequest(requestId: string): Promise<{ email: string; approved: true }> {
  return req('/api/access/admin/approve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId }),
  })
}

export function rejectAccessRequest(requestId: string): Promise<{ email: string; rejected: true }> {
  return req('/api/access/admin/reject', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId }),
  })
}

export function updateUserGroupGrants(
  email: string,
  groups: Partial<Record<AccessGroupId, boolean>>,
): Promise<{ email: string; groups: GroupGrants }> {
  return req(`/api/access/admin/users/${encodeURIComponent(email)}/grants`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ groups }),
  })
}

export function revokeAccessUser(email: string): Promise<{ email: string; revoked: true; dataPurged: true }> {
  return req('/api/access/admin/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  })
}
