/** Says when focus comes into an element from outside it and when it leaves it altogether. */
export function watchFocusInside(
  element: HTMLElement | null,
  onChange: (inside: boolean) => void,
): () => void {
  const enter = () => onChange(true)
  const leave = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && element?.contains(event.relatedTarget)) return
    onChange(false)
  }
  element?.addEventListener('focusin', enter)
  element?.addEventListener('focusout', leave)
  return () => {
    element?.removeEventListener('focusin', enter)
    element?.removeEventListener('focusout', leave)
  }
}
