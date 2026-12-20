/**
 * Which button opened a ledger the last time somebody signed in to this browser, for the line under the buttons of the
 * sign-in screen. Only of a sign-in that has a ledger: somebody who pressed the other button by mistake and left without
 * starting one would otherwise be sent back to the wrong button.
 */
import type { AccessStatusResponse } from './accessApi'

const KEY = 'keel:last-provider'

export type KnownProvider = 'apple' | 'google'

const isKnown = (provider: unknown): provider is KnownProvider => provider === 'apple' || provider === 'google'

export function lastProvider(store: Storage = localStorage): KnownProvider | null {
  try {
    const last: unknown = JSON.parse(store.getItem(KEY) ?? 'null')
    return isKnown(last) ? last : null
  } catch {
    return null
  }
}

export function noteLastProvider(
  provider: string,
  store: Storage = localStorage,
): void {
  if (!isKnown(provider)) return
  try {
    store.setItem(KEY, JSON.stringify(provider))
  } catch {
    /* a browser that keeps nothing shows the line for a first visit */
  }
}

/**
 * The status answer does not say which sign-in the session was made with. With one sign-in it can only be that one, which
 * is always so for somebody who has just started a ledger. With more, the sign-in itself says it (`finishTrip`).
 */
export function noteProviderOf({ isNew, signIns }: Pick<AccessStatusResponse, 'isNew' | 'signIns'>): void {
  const [only, another] = signIns ?? []
  if (!isNew && only && !another) noteLastProvider(only.provider)
}
