/**
 * What the chart's hidden set is keyed on: a saved scenario's id, or one of these for the two lines that are not a saved
 * scenario's. Below zero, where no id is.
 */
export const DRAFT_LINE = -1
export const FROM_TODAY_LINE = -2

/**
 * The key of the line being edited. While it is the loaded scenario as saved, the chart draws that one line for both,
 * so it is the scenario's own; with edits, or with no scenario loaded, it is a line beside the saved ones.
 */
export function openLineKey(
  activeId: number | null,
  dirty: boolean,
): number {
  return activeId !== null && !dirty ? activeId : DRAFT_LINE
}
