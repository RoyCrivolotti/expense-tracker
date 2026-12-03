import { useState } from 'react'

/** One item's place in a list. A place is kept after its item has gone, so the item can leave from where it was. */
export interface Place {
  key: string
  /** The item came after the list was first shown, or came back to it. */
  arrived: boolean
}

interface Places {
  keys: readonly string[]
  places: readonly Place[]
}

/** The places once the list holds `keys`: theirs in their order, and each gone one right after what it followed. */
function follow(
  was: Places,
  keys: readonly string[],
): Places {
  const staying = new Set(was.keys)
  const known = new Map(was.places.map((p) => [p.key, p]))
  const places = keys.map((key) => (staying.has(key) && known.get(key)) || { key, arrived: true })
  const here = new Set(keys)
  let after = 0
  for (const place of was.places) {
    if (here.has(place.key)) after = places.findIndex((p) => p.key === place.key) + 1
    else places.splice(after++, 0, place)
  }
  return { keys, places }
}

const same = (
  a: readonly string[],
  b: readonly string[],
) => a.length === b.length && a.every((key, i) => key === b[i])

/**
 * Where each item of a list is drawn, with the gone ones still in their place for `Presence` to play out. A place is
 * kept for as long as the list is mounted: once its exit is over it draws nothing.
 */
export function useKeptPlaces(
  keys: readonly string[],
  arriving = false,
): readonly Place[] {
  const [held, setHeld] = useState<Places>(() => ({ keys, places: keys.map((key) => ({ key, arrived: arriving })) }))
  if (!same(held.keys, keys)) setHeld(follow(held, keys))
  return held.places
}
