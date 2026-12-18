/**
 * Where the page keeps a trip to a provider while the person is there (`signInFlow.ts`): its secret, which provider,
 * when it started and where the person was. One per tab, in the tab's own storage, so that two tabs each finish their
 * own; and a list in the browser's, for an installed app that the provider sends back in a new tab.
 */
import type { Provider } from './signInWords'

/** As long as the server keeps a trip: a secret older than this is no use to anyone, and is not kept. */
export const TRIP_MS = 10 * 60 * 1000

/** Every trip of the browser's. `signInArrival.ts` names the same key, so that a start can see one is left over. */
const TRIPS_KEY = 'keel:sign-in-trips'
/** The trip of this tab, which a return to this tab finishes. */
const TAB_KEY = 'keel:sign-in'
/** The provider of the last sign-in that worked in this browser, for the line under the buttons. */
const LAST_KEY = 'keel:last-provider'

export interface Trip {
  /** Empty once the trip is older than `TRIP_MS`: what is left only says that it took too long. */
  verifier: string
  provider: Provider
  startedAt: number
  /** Where the person was, a path of this site, to go back to once signed in. */
  where: string
}

/** Where trips are kept: the tab's own storage, and the browser's for an installed app that comes back in a new one. */
export interface TripStores {
  tab: Storage
  shared: Storage
}

export const browserStores = (): TripStores => ({ tab: sessionStorage, shared: localStorage })

function read<T>(
  store: Storage,
  key: string,
): T | null {
  try {
    const text = store.getItem(key)
    return text === null ? null : (JSON.parse(text) as T)
  } catch {
    return null
  }
}

function write(
  store: Storage,
  key: string,
  value: unknown,
): void {
  try {
    if (value === null) store.removeItem(key)
    else store.setItem(key, JSON.stringify(value))
  } catch {
    /* a browser that keeps nothing cannot finish a trip, and says so when the person comes back */
  }
}

const isTrip = (value: unknown): value is Trip =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Trip).verifier === 'string' &&
  ((value as Trip).provider === 'apple' || (value as Trip).provider === 'google') &&
  typeof (value as Trip).startedAt === 'number' &&
  typeof (value as Trip).where === 'string'

const tooOld = (
  trip: Trip,
  now: number,
): boolean => now - trip.startedAt > TRIP_MS

/** The trip as it may be kept now: past `TRIP_MS` without its secret. */
const kept = (
  trip: Trip,
  now: number,
): Trip => (tooOld(trip, now) ? { ...trip, verifier: '' } : trip)

function sharedTrips(stores: TripStores): Trip[] {
  const trips = read<unknown>(stores.shared, TRIPS_KEY)
  return Array.isArray(trips) ? trips.filter(isTrip) : []
}

/**
 * Takes the secret out of every trip older than `TRIP_MS`, and drops the shared ones altogether. The tab keeps what is
 * left of its own, so that its return can still say it took too long.
 */
export function sweepTrips(
  stores: TripStores = browserStores(),
  now = Date.now(),
): void {
  const own = read<unknown>(stores.tab, TAB_KEY)
  if (isTrip(own)) write(stores.tab, TAB_KEY, kept(own, now))
  const live = sharedTrips(stores).filter((trip) => !tooOld(trip, now))
  write(stores.shared, TRIPS_KEY, live.length > 0 ? live : null)
}

export function keepTrip(
  trip: Trip,
  stores: TripStores,
): void {
  write(stores.tab, TAB_KEY, trip)
  const others = sharedTrips(stores).filter((other) => !tooOld(other, trip.startedAt))
  write(stores.shared, TRIPS_KEY, [...others, trip])
}

export function dropTrip(
  trip: Trip,
  stores: TripStores,
): void {
  if (read<Trip>(stores.tab, TAB_KEY)?.verifier === trip.verifier) write(stores.tab, TAB_KEY, null)
  const left = sharedTrips(stores).filter((other) => other.verifier !== trip.verifier)
  write(stores.shared, TRIPS_KEY, left.length > 0 ? left : null)
}

/**
 * The trip a return to this tab finishes, taken out of storage so that it is used once: this tab's own, or else the
 * newest the browser keeps, for an installed app the provider sent back in a new tab. Null when this browser started
 * none, and then nothing is sent.
 */
export function takeTrip(
  stores: TripStores,
  now: number,
): Trip | null {
  const own = read<unknown>(stores.tab, TAB_KEY)
  const trip = isTrip(own) ? own : (sharedTrips(stores).at(-1) ?? null)
  if (trip === null) return null
  dropTrip(trip, stores)
  write(stores.tab, TAB_KEY, null)
  return kept(trip, now)
}

/** The provider of the last sign-in that worked in this browser, if any. */
export function lastProvider(stores: TripStores = browserStores()): Provider | null {
  const last = read<unknown>(stores.shared, LAST_KEY)
  return last === 'apple' || last === 'google' ? last : null
}

export function noteLastProvider(
  provider: Provider,
  stores: TripStores,
): void {
  write(stores.shared, LAST_KEY, provider)
}
