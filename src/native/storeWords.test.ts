/**
 * The page's words for a store op that gave nothing, written out as they were approved, for each button. Only this file
 * fails when a word changes.
 */
import { describe, expect, it } from 'vitest'
import { failed, type StoreOutcome, type StoreProblem } from './storeOps'
import { troubleWords, type StoreAction } from './storeWords'

const said = (
  action: StoreAction,
  app: StoreOutcome,
) => {
  const words = troubleWords(action, app)
  return words && `${words.title}. ${words.text}`.replaceAll('’', "'")
}

const ACTIONS: StoreAction[] = ['subscribe', 'restore', 'manage']

const OFFLINE = "Can't reach the App Store. Check your connection and try again."
const NOT_ALLOWED =
  "Purchases are off on this iPhone. Screen Time, or whoever manages this iPhone, doesn't allow purchases. Once they're allowed, try again."
const NOT_SOLD = "Keel isn't sold in your country. Keel's plans aren't on sale in the country of your Apple account."
const KEEL_UNREACHABLE = "Can't reach Keel. Check your connection and try again."

const APPROVED: Record<StoreAction, Record<StoreProblem, string | null>> = {
  subscribe: {
    'update-app': "Update Keel. This version of the app can't subscribe. Update it in the App Store, then try again.",
    'keel-unreachable': KEEL_UNREACHABLE,
    offline: OFFLINE,
    'not-allowed': NOT_ALLOWED,
    'not-sold-here': NOT_SOLD,
    failed: "The plans didn't open. Try again in a moment.",
    'no-click': "The plans didn't open. Try again in a moment.",
    busy: null,
    'no-app': null,
  },
  restore: {
    'update-app':
      "Update Keel. This version of the app can't restore purchases. Update it in the App Store, then try again.",
    'keel-unreachable': KEEL_UNREACHABLE,
    offline: OFFLINE,
    'not-allowed': NOT_ALLOWED,
    'not-sold-here': NOT_SOLD,
    failed: "Your purchases couldn't be restored. Try again in a moment. If it keeps failing, check your connection.",
    'no-click':
      "Your purchases couldn't be restored. Try again in a moment. If it keeps failing, check your connection.",
    busy: null,
    'no-app': null,
  },
  manage: {
    'update-app':
      "Update Keel. This version of the app can't open your subscription settings. Update it in the App Store, then try again.",
    'keel-unreachable': KEEL_UNREACHABLE,
    offline: OFFLINE,
    'not-allowed': NOT_ALLOWED,
    'not-sold-here': NOT_SOLD,
    failed:
      "Your subscription settings didn't open. Try again in a moment, or open the iPhone's Settings, tap your name, then Subscriptions.",
    'no-click':
      "Your subscription settings didn't open. Try again in a moment, or open the iPhone's Settings, tap your name, then Subscriptions.",
    busy: null,
    'no-app': null,
  },
}

describe('what the page says when nothing came of it', () => {
  it.each(
    ACTIONS.flatMap((action) =>
      Object.entries(APPROVED[action]).map(([why, approved]) => [action, why as StoreProblem, approved] as const),
    ),
  )('after %s, %s, untold', (action, why, approved) => {
    expect(said(action, failed(why))).toBe(approved)
  })

  it.each(
    ACTIONS.flatMap((action) =>
      (['offline', 'not-allowed', 'not-sold-here', 'failed', 'update-app'] as const).map(
        (why) => [action, why] as const,
      ),
    ),
  )('nothing more once the app has told the person, after %s: %s', (action, why) => {
    expect(said(action, failed(why, true))).toBeNull()
  })

  it('says that a restore found nothing', () => {
    expect(said('restore', { outcome: 'nothingToRestore' })).toBe(
      'Nothing to restore. This Apple account has no Keel subscription running.',
    )
  })

  it.each<[StoreAction, StoreOutcome]>([
    ['subscribe', { outcome: 'purchased', ids: ['1'] }],
    ['subscribe', { outcome: 'alreadySubscribed', ids: ['1'] }],
    ['subscribe', { outcome: 'awaitingApproval' }],
    ['subscribe', { outcome: 'cancelled' }],
    ['restore', { outcome: 'restored', ids: ['1'] }],
    ['restore', { outcome: 'cancelled' }],
    ['manage', { outcome: 'managed' }],
  ])('after %s, leaves %o to the subscription screens', (action, app) => {
    expect(said(action, app)).toBeNull()
  })
})
