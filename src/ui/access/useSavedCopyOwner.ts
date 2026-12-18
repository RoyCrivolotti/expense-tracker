import { useEffect, useState } from 'react'
import { loadPart } from '#src/boot/loadPart.ts'
import { ACCESS_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import type { GroupGrants } from '#src/domain/accessGroups.ts'

/**
 * What a person with a saved copy may open when the server cannot say: Expenses, and no link to another app, whose
 * own gate would refuse it.
 */
export const OFFLINE_GROUPS: GroupGrants = { expenses: true, finance: false, legacy: false, oncall: false }

/**
 * The person this device's saved copy names, once `wanted`: undefined while it is being looked up (and while it is
 * not wanted), null when there is no copy the app can open. The lookup is a chunk of its own, so the sign-in path of
 * a browser the server answers carries none of it.
 */
export function useSavedCopyOwner(wanted: boolean): string | null | undefined {
  const [found, setFound] = useState<{ owner: string | null } | null>(null)
  useEffect(() => {
    if (!wanted) return
    let active = true
    const looked = loadPart(() => import('#src/data/savedCopy.ts'))
      .then((copy) => copy.savedCopyOwner())
      .catch(() => null)
    // A file that never comes counts as no copy: the person is waiting on a screen with nothing to press.
    void within(looked, ACCESS_ANSWER_MS, null).then((owner) => {
      if (active) setFound({ owner })
    })
    return () => {
      active = false
      setFound(null)
    }
  }, [wanted])
  return wanted ? found?.owner : undefined
}
