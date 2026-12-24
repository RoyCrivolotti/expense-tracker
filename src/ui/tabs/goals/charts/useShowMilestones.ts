import { useCallback, useState } from 'react'

const STORAGE_KEY = 'exp-goals-show-milestones'

function readShown(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on'
  } catch {
    /* private mode or blocked storage: the lines are off, as they are by default */
    return false
  }
}

/**
 * Whether the chart draws the milestone lines. They are off until someone switches them on, since a ladder of dotted
 * lines under the plan is most of what the chart shows otherwise, and the choice is kept on the device: it is a way of
 * looking, not part of a plan. A device that had them switched off before keeps them off.
 */
export function useShowMilestones(): [boolean, (shown: boolean) => void] {
  const [shown, setShownState] = useState(readShown)
  const setShown = useCallback((next: boolean) => {
    setShownState(next)
    try {
      if (next) localStorage.setItem(STORAGE_KEY, 'on')
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* the choice holds for this visit */
    }
  }, [])
  return [shown, setShown]
}
