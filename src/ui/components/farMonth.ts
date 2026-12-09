import { defaultBudgetMonth, fullMonthLabel, monthsBetweenBudget, shortDateLabel } from '#src/engine/dates.ts'

/** A save more than this many budget months from the current one asks first. */
export const FAR_MONTHS = 3

export interface FarQuestion {
  title: string
  message: string
}

interface Placed {
  date: string
  budgetMonth: string
}

/** Always plural: a gap of one month is never far. */
function distance(gap: number): string {
  return `${Math.abs(gap)} months ${gap < 0 ? 'back' : 'ahead'}`
}

/**
 * The question before saving a row far from `current`, the budget month today falls in (whichever month the screens
 * are showing), or null when it is near. The budget month is what decides where the row counts, so it is asked about
 * first; a date far away is asked about on its own, since it puts the row a long way down or up the list.
 */
export function farQuestion(
  saved: Placed,
  current: string,
  rolloverDay: number,
): FarQuestion | null {
  const month = fullMonthLabel(saved.budgetMonth)
  const monthGap = monthsBetweenBudget(current, saved.budgetMonth)
  if (Math.abs(monthGap) > FAR_MONTHS) {
    return {
      title: 'Check the month',
      message: `This will be saved in ${month}, ${distance(monthGap)}. Save it there?`,
    }
  }
  const dateGap = monthsBetweenBudget(current, defaultBudgetMonth(saved.date, rolloverDay))
  if (Math.abs(dateGap) > FAR_MONTHS) {
    return {
      title: 'Check the date',
      message: `The date is ${shortDateLabel(saved.date)}, ${distance(dateGap)}, though it counts in ${month}. Save it with that date?`,
    }
  }
  return null
}

/** How the form was opened, as far as the question cares. */
export interface Opened {
  /** A copy of a saved row (Duplicate). */
  copied: boolean
  /** Opened in a month far from this one that the person chose: an edit of a row there, or a day's + in its list. */
  inFarMonth: boolean
}

/**
 * The question for a date that strays from the budget month it counts in by more than `FAR_MONTHS`, or null. In a far
 * month this is measured from that month rather than from today: there the date is the one thing still free to go
 * wrong, as when 4 Mar 2025 is typed for 4 Mar 2026.
 */
function strayDateQuestion(
  saved: Placed,
  rolloverDay: number,
): FarQuestion | null {
  const gap = monthsBetweenBudget(saved.budgetMonth, defaultBudgetMonth(saved.date, rolloverDay))
  if (Math.abs(gap) <= FAR_MONTHS) return null
  const month = fullMonthLabel(saved.budgetMonth)
  return {
    title: 'Check the date',
    message: `The date is ${shortDateLabel(saved.date)}, ${Math.abs(gap)} months ${gap < 0 ? 'before' : 'after'} ${month}, the month it counts in. Save it with that date?`,
  }
}

/**
 * The question a save should ask, or null to save at once. A row saved where the form opened it was put there on
 * purpose: an edit left alone, a day's + in a month the person went to, a captured payment on its bank's date. A copy
 * is the exception, since saving one on the old row's date is the easy mistake this question is for. A form opened in a
 * far month is someone filling in or fixing that month, so a new day in it is expected: moving the row to another
 * budget month asks as usual, and a date that leaves the month (a slip of the year) asks about the date.
 */
export function saveQuestion(
  saved: Placed,
  opening: Placed,
  opened: Opened,
  current: string,
  rolloverDay: number,
): FarQuestion | null {
  const moved = saved.budgetMonth !== opening.budgetMonth
  if (opened.inFarMonth && !opened.copied && !moved) {
    return saved.date === opening.date ? null : strayDateQuestion(saved, rolloverDay)
  }
  if (!opened.copied && !moved && saved.date === opening.date) return null
  return farQuestion(saved, current, rolloverDay)
}
