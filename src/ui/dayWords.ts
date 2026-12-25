/** "20 January 2027", the day where the person is: every date the person reads carries its year. */
export const dayOf = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))

/** Whether a day the server gave has passed: a sentence about it is then said in the past. At its very moment it has not. */
export const dayPassed = (
  iso: string,
  now: number,
): boolean => Date.parse(iso) < now
