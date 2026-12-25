/** How many letters two names must share at their start before the card keeps their endings in sight. */
const SHARED_START = 4

/** One name as the one-line card draws it: `head` gives way first, so `tail`, where its name differs, stays in sight. */
export interface NameParts {
  head: string
  tail: string
}

function sharedStart(
  a: string,
  b: string,
): number {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

/**
 * Where each name in a one-line card is cut when it does not fit. A name cut at its end can read the same as another
 * that starts alike ("Buy a flat in 2028, 20% down" and "…, 30% down" both become "Buy a flat in 20…"), so a name that
 * shares its start with another keeps, from the word where they part, its ending in sight and gives way before it.
 * Where it fits nothing is cut and it reads whole.
 */
export function nameParts(labels: readonly string[]): NameParts[] {
  return labels.map((label, i) => {
    const shared = Math.max(0, ...labels.map((other, j) => (j === i ? 0 : sharedStart(label, other))))
    if (shared < SHARED_START || shared >= label.length) return { head: label, tail: '' }
    const cut = label[shared] === ' ' ? shared + 1 : label.lastIndexOf(' ', shared - 1) + 1
    return cut === 0 ? { head: label, tail: '' } : { head: label.slice(0, cut), tail: label.slice(cut) }
  })
}
