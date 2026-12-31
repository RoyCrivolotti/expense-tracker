import { useCallback, useState } from 'react'
import { OWNER_KEYS, ownerKey, useAccountOwner } from '#src/ui/hooks/accountOwner.ts'

/** What the chart's dashed line is: a typical month, or the month before. */
export type Against = 'average' | 'last'

export const AGAINST_OPTIONS: { value: Against; label: string }[] = [
  { value: 'average', label: 'Average' },
  { value: 'last', label: 'Last month' },
]

function saved(key: string): Against {
  try {
    return localStorage.getItem(key) === 'last' ? 'last' : 'average'
  } catch {
    return 'average'
  }
}

/** The line chosen, a typical month until the other is, and the way to choose. Kept on this device for whoever is signed in. */
export function useChartAgainst(): [Against, (next: Against) => void] {
  const key = ownerKey(OWNER_KEYS.monthChartAgainst, useAccountOwner())
  const [against, setAgainst] = useState(() => saved(key))
  const choose = useCallback(
    (next: Against) => {
      setAgainst(next)
      try {
        localStorage.setItem(key, next)
      } catch {
        /* a choice that cannot be kept still holds until the page is left */
      }
    },
    [key],
  )
  return [against, choose]
}
