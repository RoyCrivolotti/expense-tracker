/** Roy's own way of writing a day, in the sentence about the ledger's removal. Every date carries its year. */

/**
 * 1st, 2nd, 3rd, 4th; 11th, 12th, 13th; 21st. The day-of-month picker has its own: importing it would split it into a
 * chunk of its own, whose name every launch is then told.
 */
function ordinal(day: number): string {
  const teen = day % 100 >= 11 && day % 100 <= 13
  const suffix = teen ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th')
  return `${day}${suffix}`
}

/** "the 20th of April 2027", in Roy's own sentence. */
export function nthOf(iso: string): string {
  const day = new Date(iso)
  const month = new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(day)
  return `the ${ordinal(day.getDate())} of ${month} ${day.getFullYear()}`
}
