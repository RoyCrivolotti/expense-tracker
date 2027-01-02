import type { ExpenseRepository } from '#src/domain/ports/expenseRepository.ts'
import type { AccessRepository } from '#src/domain/ports/accessRepository.ts'
import type { Identity } from './auth/resolveIdentity'

export interface Env {
  DB: D1Database
  BACKUPS?: R2Bucket
  /** Receipt bytes. Optional: unbound means the upload route 503s and nothing else changes. */
  RECEIPTS?: R2Bucket
  /**
   * Deployment files the app serves that are not user data (today only the capture Shortcut). Optional: unbound means
   * the files are simply not offered. Never receipts or anything else tied to a person.
   */
  APP_FILES?: R2Bucket
  /** Cloudflare Email Sending binding (optional; backup alerts only). */
  EMAIL?: SendEmail
  /** Bootstrap fallback when allowed_users is empty (comma-separated). Requires ALLOW_BOOTSTRAP=1. */
  ALLOWED_EMAILS?: string
  /** Set to "1" to allow ALLOWED_EMAILS env fallback when D1 allowlist is empty. */
  ALLOW_BOOTSTRAP?: string
  /** App owner — may approve access requests in the admin panel. */
  OWNER_EMAIL?: string
  /** `<team>.cloudflareaccess.com`. With ACCESS_AUD, makes every request prove its identity with Access's signed token. */
  ACCESS_TEAM_DOMAIN?: string
  /** The Access application's AUD tag; see ACCESS_TEAM_DOMAIN. */
  ACCESS_AUD?: string
  /**
   * Comma-separated hostnames where the app's own sign-in decides who is asking, instead of Cloudflare Access. Exact
   * names, compared lowercased. Unset or empty means none: every route answers as it did before the app had its own
   * sign-in, and `/api/auth/*` is a 404. See docs/SIGN-IN.md.
   */
  SESSION_HOSTS?: string
  /**
   * `1` turns on the test sign-in (`POST /api/auth/dev`), and only for a request to a local development host
   * (`functions/_shared/auth/devSignIn.ts`). Set by `npm run dev:local` and nowhere else.
   */
  AUTH_DEV_SIGN_IN?: string
  /**
   * The code Apple's reviewer signs in with (`POST /api/auth/review`), at least 24 random characters. A Pages secret,
   * set only while Apple is reviewing a build: unset, that sign-in is a 404 and every session it made ends
   * (`functions/_shared/auth/reviewSignIn.ts`).
   */
  REVIEW_SIGN_IN_CODE?: string
  /**
   * The capture Worker's public address for this environment, shown on the setup screen. A plain variable, not a secret.
   * Kept out of the repo because the hostname is private; unset, the screen asks the person to paste it.
   */
  CAPTURE_ENDPOINT?: string
  /**
   * The public iCloud share link of the generic capture Shortcut (`https://www.icloud.com/shortcuts/<id>`), behind the
   * setup card's "Add the shortcut" button. A plain variable, not a secret: anyone with the link can read what the
   * Shortcut holds, which is only placeholders and the Worker address. Anything else is treated as unset.
   */
  CAPTURE_SHORTCUT_URL?: string
  /**
   * The share link of the shortcut that takes its key from the "Connect this iPhone" button (docs/CAPTURE-SHORTCUT.md). A
   * name of its own, so the link of an older shortcut, which would take no key, is never offered for it. Same form and
   * same rules as `CAPTURE_SHORTCUT_URL`; unset, the setup card is as it was before Connect.
   */
  CAPTURE_CONNECT_SHORTCUT_URL?: string
  /**
   * The VAPID public key the app subscribes to web push with, base64url, the pair of the capture Worker's private key.
   * A plain variable, not a secret: the browser is given it. Unset, the Settings card says notifications are not set up.
   */
  VAPID_PUBLIC_KEY?: string
  BACKUP_RETENTION_DAYS?: string
  BACKUP_MAX_BUCKET_BYTES?: string
  BACKUP_MAX_SNAPSHOT_BYTES?: string
  BACKUP_BUCKET_ALERT_FRACTION?: string
  /** `chunked` switches the cron worker to the resumable backup; anything else keeps the daily snapshot. */
  BACKUP_MODE?: string
  /** Upper bound on D1 queries plus bucket calls per cron invocation in chunked mode. */
  BACKUP_STEP_MAX_OPERATIONS?: string
  /** Upper bound on rows read and written per cron invocation in chunked mode. */
  BACKUP_STEP_MAX_ROWS?: string
  /** Comma-separated alert recipients (synced from config/backup-alerts.json). */
  BACKUP_ALERT_TO?: string
  /** Verified sender address on your domain (must match Email Sending setup). */
  BACKUP_ALERT_FROM?: string
  BACKUP_ALERT_FROM_NAME?: string
  RECEIPT_MAX_FILE_BYTES?: string
  RECEIPT_MAX_PER_TRANSACTION?: string
  RECEIPT_MAX_OWNER_BYTES?: string
  /**
   * Apple's App Store Server API (`functions/_shared/apple/`). With `APPLE_BUNDLE_ID` or `APPLE_PRODUCT_IDS` unset the
   * store is off; with the three key settings unset as well it stays off, which is never an error. The In-App Purchase
   * key's id and its issuer id, from App Store Connect.
   */
  APPLE_IAP_KEY_ID?: string
  APPLE_IAP_ISSUER_ID?: string
  /** The In-App Purchase key's `.p8` contents. A Pages secret, never a variable in a file. */
  APPLE_IAP_PRIVATE_KEY?: string
  APPLE_BUNDLE_ID?: string
  /** The app's numeric Apple id, which production answers carry. */
  APPLE_APP_APPLE_ID?: string
  /** The subscription product ids, comma-separated. */
  APPLE_PRODUCT_IDS?: string
  /**
   * Which plan each product id is, as `id=monthly,id=yearly`, for the page's words alone (`store/plans.ts`). Read only for
   * an id `APPLE_PRODUCT_IDS` lists too. Unset, or for an id it does not name, the plan is null and no plan is named.
   */
  APPLE_PRODUCT_PLANS?: string
  /** `1` lets sandbox purchases be stored and brought up to date: during an App Review or a TestFlight round only. */
  APPLE_ACCEPT_SANDBOX?: string
  /** `fake` puts an in-memory Apple behind the store, and only for a request to a local development host. */
  APPLE_API?: string
  /**
   * Sign-in with Google and with Apple (`functions/_shared/auth/providers/`, `docs/SIGN-IN.md`). A provider with any of
   * its settings unset is not configured: it is not offered and its calls answer 503. The Google OAuth client's id.
   */
  GOOGLE_CLIENT_ID?: string
  /** The Google OAuth client's secret. A Pages secret. */
  GOOGLE_CLIENT_SECRET?: string
  /** The Services ID, Apple's `client_id` for sign-in on the web. */
  APPLE_SERVICES_ID?: string
  /** The developer team id, the issuer of Apple's client secret. */
  APPLE_TEAM_ID?: string
  /** The Sign in with Apple key's id. */
  APPLE_KEY_ID?: string
  /** The Sign in with Apple key's `.p8` contents. A Pages secret, never a variable in a file. */
  APPLE_PRIVATE_KEY?: string
  /**
   * Keys the hash under which an address is counted when someone starts a sign-in, so the counter never holds an
   * address. A Pages secret. Unset, no sign-in can start (`functions/_shared/auth/rateCounter.ts`).
   */
  SIGN_IN_RATE_KEY?: string
  /**
   * Keys the one-way hash a removed sign-in's free month is noted under, so the note holds nothing that names anyone
   * (`functions/_shared/auth/freeMonthNotes.ts`). A Pages secret of its own per environment, at least 32 characters.
   * Changing it forgets every note. Unset, no ledger can be started and nobody whose month began can be removed.
   */
  FREE_MONTH_NOTE_KEY?: string
  /**
   * `1` lets the daily sweep remove somebody 90 days after their access ended (`functions/_shared/sweep/`); unset, it
   * removes nobody and writes a report of whom it would. Read by both the daily Worker, which removes, and the site, whose
   * page warns of the removal day only while it is on, through the one reading of it (`auth/removalSwitch.ts`). Set on
   * the site first and the Worker second, and unset the other way round, so nobody is removed without being warned.
   */
  REMOVE_UNENTITLED?: string
  /** The most people one run of the sweep may remove; with more due, it removes none. Unset, 20. */
  SWEEP_MAX_REMOVALS?: string
  /**
   * The iPhone apps a sign-in may end in, `<team id>.<bundle id>`, comma-separated (`functions/_shared/auth/iosApp.ts`).
   * Not a secret: Keel's host tells them to anyone who asks. Unset, no sign-in starts from the iPhone app.
   */
  IOS_APP_IDS?: string
}

/**
 * Per-request data the auth middleware attaches to `context.data`. `owner` is
 * the key the person's data is stored under: the authenticated, lowercased email
 * at the old address, `identity.owner` on a session host. Every read and write is
 * scoped to it so each user only ever sees their own tracker (row-level multi-tenancy).
 */
export interface ExpensesData extends Record<string, unknown> {
  owner: string
  /** Who is asking and by which check; set by the middleware before any route runs. */
  identity?: Identity
  repo: ExpenseRepository
  authenticatedEmail: string
  accessRepo: AccessRepository
  /**
   * On a write request: the owner's dataset revision as it was before the middleware replaced it, or
   * null when the owner had none. A route that takes `expectedRevision` compares it with this.
   */
  revisionBeforeWrite?: string | null
}
