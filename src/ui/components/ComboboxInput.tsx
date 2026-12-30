import type { RefObject } from 'react'
import type { DescriptionSuggestion } from '#src/data/descriptionIndex.ts'
import { handleComboboxKeyDown, useBlurDismiss } from './descriptionComboboxUtils'
import styles from './DescriptionCombobox.module.css'

interface ComboboxInputProps {
  listId: string
  rootRef: RefObject<HTMLDivElement | null>
  value: string
  placeholder?: string
  open: boolean
  highlight: number
  suggestions: DescriptionSuggestion[]
  onChange: (value: string) => void
  onFocus: () => void
  onDismiss: () => void
  setHighlight: (value: number | ((h: number) => number)) => void
  setFocused: (value: boolean) => void
  onPick: (suggestion: DescriptionSuggestion) => void
}

export function ComboboxInput({
  listId,
  rootRef,
  value,
  placeholder,
  open,
  highlight,
  suggestions,
  onChange,
  onFocus,
  onDismiss,
  setHighlight,
  setFocused,
  onPick,
}: ComboboxInputProps) {
  const onBlur = useBlurDismiss(rootRef, onDismiss)
  return (
    <input
      className={styles.input}
      role="combobox"
      // The caption's <label> holds the list as well, whose first row would be read as part of the name.
      aria-label="Description"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-activedescendant={highlight >= 0 ? `${listId}-opt-${highlight}` : undefined}
      aria-autocomplete="list"
      value={value}
      placeholder={placeholder}
      onChange={(e) => {
        setHighlight(-1)
        onChange(e.target.value)
      }}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={(e) =>
        handleComboboxKeyDown(e, {
          open,
          suggestions,
          highlight,
          setHighlight,
          setFocused,
          accept: onPick,
        })
      }
    />
  )
}
