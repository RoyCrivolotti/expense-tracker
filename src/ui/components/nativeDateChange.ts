import { useRef } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { lastDayOfBudgetMonth } from '#src/engine/dates.ts'
import { clampDateToRange } from './datePickerGrid'

/**
 * Whether the picker moving from `shown` to `next` can only be a tap on a day. The month
 * and year wheels report a change too, and they keep the day number, except when the new
 * month is too short for it (31 January to 28 February). A tap on that last day looks the
 * same, so it counts as the wheel: staying open costs a press on the tick, closing
 * mid-spin would cost the date. A month field has no day, so it never counts.
 */
export function isDayTap(
  shown: string,
  next: string,
): boolean {
  if (!shown || !next) return false
  const from = Number(shown.slice(8))
  const to = Number(next.slice(8))
  const shrankToFit = to < from && next === lastDayOfBudgetMonth(next.slice(0, 7))
  return to !== from && !shrankToFit
}

interface Field {
  value: string
  min?: string | undefined
  max?: string | undefined
  onChange: (value: string) => void
}

/**
 * The handlers that report a date from the iOS picker and close it once a day is tapped.
 * The picker has no close call and tells the page nothing about what was touched, so a
 * tap is worked out from the dates and taking focus off the input closes it.
 *
 * `shown` is the date the picker itself is on, or '' while that is unknown, and it is not
 * always the field's value. Opening an empty field picks today by itself, Reset moves the
 * picker and leaves the field alone, and a date outside the range stays on the picker
 * while the field holds the nearest allowed one.
 */
export function useNativeDateChange({ value, min, max, onChange }: Field) {
  const shown = useRef(value)
  return {
    onFocus: () => {
      shown.current = value
    },
    onInput: (e: FormEvent<HTMLInputElement>) => {
      // Reset is the one input event that leaves the field as it was.
      if (e.currentTarget.value === value) shown.current = ''
    },
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const input = e.currentTarget
      const next = input.value
      // The attributes are a hint, not a guard: iOS Safari's picker offers every
      // date regardless of them, so a field capped at today still hands back
      // tomorrow. Clamping here is what actually enforces the range, and it has to,
      // because the server allows a day of timezone slack and cannot tell a genuine
      // local "today" from one of these.
      const saved = clampDateToRange(next, min, max)
      const tapped = isDayTap(shown.current, next)
      shown.current = next
      onChange(saved)
      // A clamped date is not the one on the picker, so it stays up for a second look.
      if (tapped && saved === next) input.blur()
    },
  }
}
