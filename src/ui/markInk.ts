/**
 * A flag's or a label's own colour as its small mark is drawn. In the dark theme it is taken a quarter of the way to the
 * text colour: indigo, red and violet as they are picked are under 3:1 on a list or a row being pointed at.
 */
export function markInk(color: string): string {
  return `light-dark(${color}, color-mix(in srgb, ${color} 75%, var(--color-text)))`
}
