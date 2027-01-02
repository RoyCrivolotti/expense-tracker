import type { DevicePlatform } from '#src/config/device.ts'
import type { CaptureKeyInfo } from '#src/data/captureKeysApi.ts'
import { shortDayLabel } from '../format'
import { localDay } from './localDay'

/**
 * What the shared shortcut is called. Shortcuts finds it by this name alone, so it is the same word in the recipe
 * (docs/CAPTURE-SHORTCUT.md), in the links and on the screen, and a phone where it was renamed finds nothing.
 */
export const SHORTCUT_NAME = 'Keel Capture'

const NAMED = `name=${encodeURIComponent(SHORTCUT_NAME)}`

/** Opens the shortcut itself, where another bank's app is added to its trigger. */
export const OPEN_SHORTCUT = `shortcuts://open-shortcut?${NAMED}`

/**
 * Runs the shortcut and hands it `key`. The address stays on the phone: Shortcuts takes it and the page stays where it
 * is, so it is in no history and no request. It holds a secret, so the link is in the page only for its own click.
 * A link, and not `location.assign`, because a check can stop a click: a browser lets no script stand in for the other,
 * and on a Mac with the shortcut in its Shortcuts app a check would run it with a made-up key.
 */
export function openShortcutsWith(key: string): void {
  const link = document.createElement('a')
  link.href = `shortcuts://run-shortcut?${NAMED}&input=text&text=${encodeURIComponent(key)}`
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
}

/**
 * The keys this browser has handed over, by their public ids: the newest, and the ones before it that have yet to be
 * switched off. Only keys made by Connect here are ever listed, so a key somebody made by hand is never switched off.
 */
export interface Handed {
  keyId: string
  replaces: string[]
  /** When the newest was last used, as first read here: its hello, unless a payment came before this page looked. */
  firstUse?: string
  /**
   * The one the person said is this phone's, which another browser handed over. A wrong answer makes it another phone's,
   * so it is never switched off on the strength of that answer: only when the person disconnects it.
   */
  claimed?: string
}

/** Every key Connect gave this phone that may still be in use. */
export const handedIds = (handed: Handed | undefined): string[] => (handed ? [handed.keyId, ...handed.replaces] : [])

/**
 * The key this phone sends with: of those it was handed, the one used last. Not simply the newest, since a question
 * answered with Cancel leaves the phone sending with the key before it.
 */
export const sendingKey = (
  handed: Handed | undefined,
  keys: readonly CaptureKeyInfo[] | null,
): CaptureKeyInfo | undefined =>
  (keys ?? [])
    .filter((k) => k.lastUsedAt && handedIds(handed).includes(k.keyId))
    .reduce<CaptureKeyInfo | undefined>(
      (a, b) => (a && (a.lastUsedAt ?? '') >= (b.lastUsedAt ?? '') ? a : b),
      undefined,
    )

/** Whether the newest key handed over is still without a word from the phone. */
export const unanswered = (
  handed: Handed | undefined,
  keys: readonly CaptureKeyInfo[] | null,
): boolean => keys?.some((k) => k.keyId === handed?.keyId && !k.lastUsedAt) ?? false

/**
 * Whether the phone has sent something with its newest key. Its first use does not say so: that is the hello, and when the
 * answer to it is lost the phone keeps the key before. It says hello once, so a later use is a push.
 */
export const sendsWithNewest = (
  handed: Handed,
  keys: readonly CaptureKeyInfo[] | null,
): boolean => {
  const sending = sendingKey(handed, keys)
  return sending?.keyId === handed.keyId && (sending.lastUsedAt ?? '') > (handed.firstUse ?? '\uffff')
}

/** Nothing handed over, or the key is gone; handed over with no word from the phone yet; the phone sends with one. */
export type PhoneState = 'none' | 'asked' | 'connected'

export const phoneState = (
  handed: Handed | undefined,
  keys: readonly CaptureKeyInfo[] | null,
): PhoneState => (sendingKey(handed, keys) ? 'connected' : unanswered(handed, keys) ? 'asked' : 'none')

/** What this device is called on its own screen. One the browser cannot place is an iPhone: nothing else gets this far. */
export const deviceWord = (platform: DevicePlatform): string => (platform === 'ipad' ? 'iPad' : 'iPhone')

/** The name the key goes by in the list, so nobody has to type one: "iPhone, 12 Nov". */
export const keyLabel = (
  platform: DevicePlatform,
  now: Date,
): string => `${deviceWord(platform)}, ${shortDayLabel(localDay(now))}`

/**
 * What the keys say of a phone this browser has no memory of: Safari and the Home Screen app each keep their own. The one
 * key that may be this phone's, to ask about, or `several` when a wrong answer could name another phone. Only a key with
 * the name Connect gives on this kind of device counts: one made by hand is an older shortcut's.
 */
export function connectedElsewhere(
  platform: DevicePlatform,
  keys: readonly CaptureKeyInfo[] | null,
): CaptureKeyInfo | 'several' | undefined {
  const used = (keys ?? []).filter((k) => k.lastUsedAt)
  const maybe = used.find((k) => k.label === keyLabel(platform, new Date(k.createdAt)))
  return maybe && used.length > 1 ? 'several' : maybe
}

/** What was kept from an earlier visit, or nothing when it is not in the shape it was written in. */
export function readHanded(raw: unknown): Handed | undefined {
  const { keyId, replaces, firstUse, claimed } = (raw ?? {}) as Partial<Record<keyof Handed, unknown>>
  if (typeof keyId !== 'string' || !Array.isArray(replaces)) return undefined
  return {
    keyId,
    replaces: replaces.filter((id): id is string => typeof id === 'string'),
    ...(typeof firstUse === 'string' ? { firstUse } : {}),
    ...(typeof claimed === 'string' ? { claimed } : {}),
  }
}
