/** One answer to "Same payment?", about the two items it was asked of. */
export interface SameAnswer {
  a: string
  b: string
  same: boolean
}

/** What the person's earlier answers say about an item, by its key. */
export interface SameMemory {
  /** How many questions about it were answered, with those about every item that became one with it. */
  asked(key: string): number
  saidDifferent(
    a: string,
    b: string,
  ): boolean
}

interface Remembered {
  key: string
  entry?: { answeredBy: string | null }
}

const pairOf = (
  a: string,
  b: string,
) => [a, b].sort().join(' ')

/**
 * The answers as they stand for these items. An item is everything the person said is the same as it, and an entry is
 * also the payment that answers for it. So an answer holds for whatever its item later became, and no answer is ever
 * rewritten.
 */
export function memoryOf(
  items: readonly Remembered[],
  answers: readonly SameAnswer[],
): SameMemory {
  const partOf = new Map<string, string>()
  const whole = (key: string): string => {
    const next = partOf.get(key)
    return next === undefined ? key : whole(next)
  }
  const join = (
    a: string,
    b: string,
  ) => {
    if (whole(a) !== whole(b)) partOf.set(whole(a), whole(b))
  }
  for (const { key, entry } of items) if (entry?.answeredBy) join(entry.answeredBy, key)
  for (const { a, b, same } of answers) if (same) join(a, b)

  const asked = new Map<string, number>()
  const different = new Set<string>()
  for (const { a, b, same } of answers) {
    for (const item of new Set([whole(a), whole(b)])) asked.set(item, (asked.get(item) ?? 0) + 1)
    if (!same) different.add(pairOf(whole(a), whole(b)))
  }
  return {
    asked: (key) => asked.get(whole(key)) ?? 0,
    saidDifferent: (
      a,
      b,
    ) => different.has(pairOf(whole(a), whole(b))),
  }
}
