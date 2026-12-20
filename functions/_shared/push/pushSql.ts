import {
  MAX_PUSH_DEVICES,
  type NewPushSubscription,
  type PushDevice,
  type PushSettings,
  type PushTarget,
} from '#src/domain/ports/pushRepository.ts'
import { liveSessionSql, overSinceSql } from '../auth/liveSession'

/**
 * Whether the device `p` may still be told things at `at`: it was saved in no session (Cloudflare Access), or the
 * session it was saved in is live. A session whose year is up is deleted, so one that is missing is over.
 */
const signedIn = (at: string): string =>
  `(p.session_hash IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.token_hash = p.session_hash AND ${liveSessionSql(at)}))`

/**
 * Makes room for a device when the owner holds the most allowed: those whose session is over go, since the list does
 * not show them and the person could not remove one. Until then they are kept, for their next sign-in to take up again.
 */
export const DROP_SIGNED_OUT_IF_FULL_SQL = `DELETE FROM push_subscriptions WHERE id IN (
  SELECT p.id FROM push_subscriptions p WHERE p.owner = ?1 AND NOT ${signedIn('?3')})
AND (SELECT COUNT(*) FROM push_subscriptions WHERE owner = ?1 AND endpoint <> ?2) >= ${MAX_PUSH_DEVICES}`

/**
 * The cap is checked inside the insert, so two devices saved at once cannot both pass it, and it counts the owner's
 * other endpoints only, so refreshing a stored device never hits it. The endpoint is unique: saving one already stored
 * refreshes that row for whoever is signed in on the device, in the session they are using, keeps its id and its first
 * save and last send times, and forgets the last send's status, which was about keys that may have changed.
 */
export const SAVE_SUBSCRIPTION_SQL = `INSERT INTO push_subscriptions (id, owner, endpoint, p256dh, auth, label, created_at, session_hash)
SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
WHERE (SELECT COUNT(*) FROM push_subscriptions WHERE owner = ?2 AND endpoint <> ?3) < ${MAX_PUSH_DEVICES}
ON CONFLICT(endpoint) DO UPDATE SET owner = excluded.owner, p256dh = excluded.p256dh, auth = excluded.auth,
  label = excluded.label, session_hash = excluded.session_hash, last_status = NULL`

export const ID_OF_ENDPOINT_SQL = 'SELECT id FROM push_subscriptions WHERE endpoint = ?1'

/** Without the devices whose session is over, so the card never says "on" for one that is told nothing. */
export const LIST_DEVICES_SQL = `SELECT id, label, created_at, last_sent_at, last_status FROM push_subscriptions p
WHERE owner = ?1 AND ${signedIn('?2')} ORDER BY created_at DESC, id DESC`

export const LIST_TARGETS_SQL = `SELECT id, endpoint, p256dh, auth, (SELECT min(s.idle_expires_at, s.expires_at)
  FROM sessions s WHERE s.token_hash = p.session_hash) AS signedInUntil FROM push_subscriptions p
WHERE owner = ?1 AND ${signedIn('?2')} ORDER BY created_at, id`

export const RECORD_SEND_SQL =
  'UPDATE push_subscriptions SET last_sent_at = ?3, last_status = ?4 WHERE owner = ?1 AND id = ?2'

export const DELETE_SUBSCRIPTION_SQL = 'DELETE FROM push_subscriptions WHERE owner = ?1 AND id = ?2'

/** Every device of the person: signing out everywhere stops every phone announcing their payments. */
export const DELETE_ALL_SUBSCRIPTIONS_SQL = 'DELETE FROM push_subscriptions WHERE owner = ?1'

/**
 * The sessions a browser sending the cookie of session ?1 may have saved its devices in: that one, and any made for the
 * same cookie before, whose answer it never got or it would be sending theirs.
 */
const SESSIONS_OF_BROWSER = '(SELECT ?1 UNION ALL SELECT token_hash FROM sessions WHERE replaces = ?1)'

/**
 * A new sign-in takes up the devices its page names, whatever session each is in: ?1 the new one, ?3 the ids as a JSON
 * list. Only the person's own, and never one saved in no session, which goes on for ever (Cloudflare Access).
 */
export const CARRY_NAMED_SUBSCRIPTIONS_SQL = `UPDATE push_subscriptions SET session_hash = ?1
WHERE owner = ?2 AND session_hash IS NOT NULL AND id IN (SELECT value FROM json_each(?3))`

/**
 * The same for a page that does not say which are its own: those saved in the session it replaces, ?1 the old, ?2 the
 * new. A browser that shares its cookie with another may take up the other's.
 */
export const CARRY_SUBSCRIPTIONS_SQL = `UPDATE push_subscriptions SET session_hash = ?2
WHERE session_hash IN ${SESSIONS_OF_BROWSER} AND owner = ?3`

/**
 * The daily clean-up's: devices whose session was over by ?1, at most ?2 of them. Never one saved in no session, which
 * goes on for ever (Cloudflare Access). When the session's row is missing nothing says when it ended, so the device
 * counts as signed in until it was last sent something, or else saved.
 */
export const DROP_FORGOTTEN_SUBSCRIPTIONS_SQL = `DELETE FROM push_subscriptions WHERE id IN (
  SELECT p.id FROM push_subscriptions p LEFT JOIN sessions s ON s.token_hash = p.session_hash
  WHERE p.session_hash IS NOT NULL AND (${overSinceSql('?1')}
    OR (s.token_hash IS NULL AND julianday(COALESCE(p.last_sent_at, p.created_at)) <= julianday(?1)))
  LIMIT ?2)`

/** The same browser, now someone else's: the person before them is not announced on it any more. */
export const DROP_REPLACED_SUBSCRIPTIONS_SQL = `DELETE FROM push_subscriptions
WHERE session_hash IN ${SESSIONS_OF_BROWSER} AND owner <> ?2`

export const GET_SETTINGS_SQL = 'SELECT mode, time_zone, last_summary_at FROM push_settings WHERE owner = ?1'

export const SAVE_SETTINGS_SQL = `INSERT INTO push_settings (owner, mode, time_zone) VALUES (?1, ?2, ?3)
ON CONFLICT(owner) DO UPDATE SET mode = excluded.mode, time_zone = excluded.time_zone`

export const SAVE_SETTINGS_IF_MISSING_SQL =
  'INSERT OR IGNORE INTO push_settings (owner, mode, time_zone) VALUES (?1, ?2, ?3)'

export const LIST_SUMMARY_PEOPLE_SQL = `SELECT owner, mode, time_zone, last_summary_at FROM push_settings
WHERE mode IN ('daily', 'weekly') ORDER BY owner`

/** `IS` compares NULL as a value, so a person never sent a summary is claimed by passing null. */
export const CLAIM_SUMMARY_SQL = `UPDATE push_settings SET last_summary_at = ?3
WHERE owner = ?1 AND last_summary_at IS ?2 AND mode IN ('daily', 'weekly')`

export function subscriptionParams(s: NewPushSubscription): Array<string | null> {
  return [s.id, s.owner, s.endpoint, s.p256dh, s.auth, s.label, s.createdAt, s.sessionHash]
}

export interface DeviceRow {
  id: string
  label: string
  created_at: string
  last_sent_at: string | null
  last_status: number | null
}

export const toDevice = (row: DeviceRow): PushDevice => ({
  id: row.id,
  label: row.label,
  createdAt: row.created_at,
  lastSentAt: row.last_sent_at,
  lastStatus: row.last_status,
})

export interface SettingsRow {
  mode: PushSettings['mode']
  time_zone: string
  last_summary_at: string | null
}

export const toSettings = (row: SettingsRow): PushSettings => ({
  mode: row.mode,
  timeZone: row.time_zone,
  lastSummaryAt: row.last_summary_at,
})

export type SummaryRow = SettingsRow & { owner: string }

export type TargetRow = PushTarget
