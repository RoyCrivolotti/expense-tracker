const pad = (n: number) => String(n).padStart(2, '0')

/** The phone's own calendar day of a moment, `YYYY-MM-DD`. */
export const localDay = (at: Date): string => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`

/**
 * The phone's own calendar day of a stored timestamp. The first ten characters of the timestamp are its day in UTC,
 * which is the day before or after for part of every day anywhere else.
 */
export const localDayOf = (iso: string): string => localDay(new Date(iso))
