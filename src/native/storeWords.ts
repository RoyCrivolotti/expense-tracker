/**
 * What the page tells a person when a store op gave nothing, and the app has not told them itself
 * (docs/IOS-PURCHASE.md, "What the person is told"). The app explains what only it knows, as an alert, and then answers
 * `told`; these are for what only the page knows, and for an app that said nothing: `restore`, `manage`, or an app
 * from before it explained. What a purchase or a restore ended in is said by the subscription screens, with the
 * server's claims, never from the app's word alone.
 */
import type { StoreOutcome, StoreProblem } from './storeOps'

export interface StoreWords {
  title: string
  text: string
}

/** The button the person pressed, which the words name when nothing else does. */
export type StoreAction = 'subscribe' | 'restore' | 'manage'

const updateApp = (cannot: string): StoreWords => ({
  title: 'Update Keel',
  text: `This version of the app can’t ${cannot}. Update it in the App Store, then try again.`,
})

/** An app too old for the op, and anything that went wrong that has no word of its own, said of what was pressed. */
const OWN: Readonly<Record<StoreAction, { tooOld: StoreWords; failed: StoreWords }>> = {
  subscribe: {
    tooOld: updateApp('subscribe'),
    failed: { title: 'The plans didn’t open', text: 'Try again in a moment.' },
  },
  restore: {
    tooOld: updateApp('restore purchases'),
    // The plans screen's own words for a restore that failed.
    failed: {
      title: 'Your purchases couldn’t be restored',
      text: 'Try again in a moment. If it keeps failing, check your connection.',
    },
  },
  manage: {
    tooOld: updateApp('open your subscription settings'),
    // Someone who wants to cancel always has a way, whatever is wrong with the app.
    failed: {
      title: 'Your subscription settings didn’t open',
      text: 'Try again in a moment, or open the iPhone’s Settings, tap your name, then Subscriptions.',
    },
  },
}

/** Words that read right whichever button was pressed. A null says nothing: what is on screen already, or the
 * browser's own sheet, is the answer. */
const SHARED: Readonly<Record<Exclude<StoreProblem, 'update-app' | 'failed' | 'no-click'>, StoreWords | null>> = {
  'keel-unreachable': { title: 'Can’t reach Keel', text: 'Check your connection and try again.' },
  offline: { title: 'Can’t reach the App Store', text: 'Check your connection and try again.' },
  'not-allowed': {
    title: 'Purchases are off on this iPhone',
    text: 'Screen Time, or whoever manages this iPhone, doesn’t allow purchases. Once they’re allowed, try again.',
  },
  'not-sold-here': {
    title: 'Keel isn’t sold in your country',
    text: 'Keel’s plans aren’t on sale in the country of your Apple account.',
  },
  busy: null,
  'no-app': null,
}

export const NOTHING_TO_RESTORE: StoreWords = {
  title: 'Nothing to restore',
  text: 'This Apple account has no Keel subscription running.',
}

/** The words for what `action` came to, or null when there is nothing for the page to say. */
export function troubleWords(
  action: StoreAction,
  app: StoreOutcome,
): StoreWords | null {
  if (app.outcome === 'nothingToRestore') return NOTHING_TO_RESTORE
  if (app.outcome !== 'failed' || app.told) return null
  switch (app.why) {
    case 'update-app':
      return OWN[action].tooOld
    // A tap that came too long before: a second one does it.
    case 'failed':
    case 'no-click':
      return OWN[action].failed
    default:
      return SHARED[app.why]
  }
}
