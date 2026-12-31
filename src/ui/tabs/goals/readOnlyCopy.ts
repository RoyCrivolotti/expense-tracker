import { useConnectivityState } from '#src/ui/hooks/useConnectivityState.ts'

/**
 * What a read-only session says about scenarios. Edits are still allowed there (the charts answer
 * what-ifs), they just have nowhere to go, so once there are some the note says what that means
 * for them. Without a subscription it says so; offline, or on a saved copy, it is a read-only session.
 */
export function readOnlyScenarioNote(
  hasEdits: boolean,
  unsubscribed = false,
): string {
  if (unsubscribed)
    return hasEdits
      ? 'Without a subscription, these changes can’t be saved. They are lost when you leave Goals or reload.'
      : 'Without a subscription, scenarios can’t be saved.'
  return hasEdits
    ? 'This session is read-only, so these changes cannot be saved. They are lost when you leave Goals or reload.'
    : 'This session is read-only, so scenarios cannot be saved.'
}

/** Why the assumptions cannot be changed here. */
export const readOnlyAssumptions = (unsubscribed: boolean): string =>
  unsubscribed
    ? 'Without a subscription, assumptions can’t be changed.'
    : 'This session is read-only, so assumptions cannot be changed.'

/** The end of the discard question: what keeping the edits would take, which a read-only session cannot do. */
export function keepEditsHint(
  canSave: boolean,
  detached: boolean,
  unsubscribed = false,
): string {
  if (!canSave)
    return unsubscribed
      ? 'Without a subscription, they can’t be saved.'
      : 'This session is read-only, so they cannot be saved.'
  return detached ? 'Save the draft as a new scenario first to keep them.' : 'Save changes first to keep them.'
}

/** Read-only because there is no subscription, and not because the app is offline or showing a saved copy. */
export function useUnsubscribed(): boolean {
  const { barred, onCopy } = useConnectivityState()
  return barred && !onCopy
}
