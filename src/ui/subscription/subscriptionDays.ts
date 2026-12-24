/**
 * How the subscription's words write a day. Every one carries its year. Both ways have copies elsewhere (Delete account's
 * words, the day-of-month picker): importing either would split it into a chunk of its own, whose name every launch is
 * then told.
 */

/** "20 January 2027", the day where the person is. */
export const dayOf = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))

/** 1st, 2nd, 3rd, 4th; 11th, 12th, 13th; 21st. */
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
