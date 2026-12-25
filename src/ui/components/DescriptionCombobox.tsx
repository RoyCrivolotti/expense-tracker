import { useId, useMemo, useRef, useState } from 'react'
import type { DescriptionIndex, DescriptionSuggestion } from '#src/data/descriptionIndex.ts'
import { ComboboxInput } from './ComboboxInput'
import styles from './DescriptionCombobox.module.css'
import { DescriptionSuggestionList } from './DescriptionSuggestionList'

interface DescriptionComboboxProps {
  value: string
  index: DescriptionIndex
  placeholder?: string
  /**
   * The box opens holding a saved description that is being corrected. The list then waits for typing instead of opening
   * with the focus, leaves out what the box already says (the row being edited is in the index too), and keeps Escape to
   * itself while it is open, so that the sheet stays.
   */
  correcting?: boolean
  onChange: (value: string) => void
  onAccept: (suggestion: DescriptionSuggestion) => void
}

/** What an index that holds every row suggests: its own matches. */
function useOwnSuggestions(
  index: DescriptionIndex,
  value: string,
): DescriptionSuggestion[] {
  return useMemo(() => (value.trim() ? index.search(value) : []), [value, index])
}

/** What the box offers, which of it is highlighted, and whether its list shows. */
function useOffered(
  index: DescriptionIndex,
  value: string,
  correcting: boolean,
) {
  // Whether the list may show: from the focus on, or from the first key typed when correcting.
  const [listening, setListening] = useState(false)
  // The suggestion that is highlighted, not its place in the list: older matches can arrive and move it, and Enter has to
  // accept the one the user chose.
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const useSuggestions = index.useSuggestions ?? useOwnSuggestions
  // Nothing is asked for a description that is only being looked at: an index of a window reads the server's.
  const found = useSuggestions(index, correcting && !listening ? '' : value)
  const suggestions = correcting ? found.filter((s) => s.label.trim() !== value.trim()) : found
  const highlight = suggestions.findIndex((s) => s.label === highlighted)
  const setHighlight = (next: number | ((h: number) => number)) => {
    const at = typeof next === 'function' ? next(highlight) : next
    setHighlighted(suggestions[at]?.label ?? null)
  }
  const dismiss = () => {
    setListening(false)
    setHighlighted(null)
  }
  return { suggestions, open: listening && suggestions.length > 0, setListening, highlight, setHighlight, dismiss }
}

export function DescriptionCombobox({
  value,
  index,
  placeholder,
  correcting = false,
  onChange,
  onAccept,
}: DescriptionComboboxProps) {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const { suggestions, open, setListening, highlight, setHighlight, dismiss } = useOffered(index, value, correcting)
  const pick = (suggestion: DescriptionSuggestion) => {
    onAccept(suggestion)
    dismiss()
  }

  return (
    <div className={correcting ? `${styles.combobox} ${styles.correcting}` : styles.combobox} ref={rootRef}>
      <ComboboxInput
        listId={listId}
        rootRef={rootRef}
        value={value}
        {...(placeholder !== undefined ? { placeholder } : {})}
        open={open}
        highlight={highlight}
        suggestions={suggestions}
        ownsEscape={correcting}
        onChange={(next) => {
          if (correcting) setListening(true)
          onChange(next)
        }}
        onFocus={() => {
          if (!correcting) setListening(true)
        }}
        onDismiss={dismiss}
        setHighlight={setHighlight}
        setFocused={setListening}
        onPick={pick}
      />
      {open && (
        <DescriptionSuggestionList
          listId={listId}
          suggestions={suggestions}
          highlight={highlight}
          inSight={correcting}
          onPick={pick}
        />
      )}
    </div>
  )
}
