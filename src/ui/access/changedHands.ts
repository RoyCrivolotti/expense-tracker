/**
 * A page loaded again because another account was signed in from another tab (`useAccessAnswer`) tells the page that
 * loads next, which says so to the person once it is open for them. Kept in the tab's own storage: it is about this tab.
 */
const KEY = 'keel:changed-hands'

/** What the person is told. It names nobody, and shows nothing of the person before. */
export const CHANGED_HANDS =
  'Another account was signed in from another tab, so this page was reloaded. Anything not saved here is gone.'

/** Says to the page loaded next that it was loaded again for another account, so it can tell the person why. */
export function noteChangedHands(): void {
  try {
    sessionStorage.setItem(KEY, '1')
  } catch {
    /* the page loads again all the same, only without the line that says why */
  }
}

/** Whether this page was loaded again for another account, said once. */
export function takeChangedHands(): boolean {
  try {
    const changed = sessionStorage.getItem(KEY) !== null
    sessionStorage.removeItem(KEY)
    return changed
  } catch {
    return false
  }
}
