/**
 * The day a browser check runs on. The screens read today's date, and what they then show differs from one day to the
 * next: a month called "Sept" and not "Sep", two lines that end in one year or in two. A check that ran on the real day
 * passed for months and then failed on every branch at once, so each runs on this one, whatever the day is.
 *
 * `CHECK_DAY=2028-02-29 npm run verify:…` runs it on another, and `CHECK_DAY=2026-12-31T23:30` at another hour, in the
 * time zone of the machine (`TZ=UTC` for GitHub's).
 */
const asked = process.env.CHECK_DAY ?? '2026-10-15'

/** How far the clock has to move to read `day`, in ms. */
function offsetTo(day) {
  const start = new Date(day.includes('T') ? day : `${day}T12:00:00`)
  if (Number.isNaN(start.getTime())) throw new Error(`CHECK_DAY is "${day}", which is not a day such as 2026-10-15`)
  return start.getTime() - Date.now()
}
const offset = offsetTo(asked)

/** Now, as the page reads it: for a script that works out what the page should say. */
export const checkNow = () => new Date(Date.now() + offset)

/** The months as the app writes them in a date ("Sept 2028"), which is four letters for one of them. */
export const SHORT_MONTHS = Array.from({ length: 12 }, (_, month) =>
  new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2026, month, 1)),
)

/** The months as it writes them from its own list (`monthLabel`): in the table of scenarios and on a date's button. */
export const LABEL_MONTHS = SHORT_MONTHS.map((month) => month.slice(0, 3))

/**
 * Runs in the page before its own scripts: its clock reads `ms` from the real one and goes on at the same pace. Only the
 * date moves. Playwright's own clock also takes over the timers and the frames, which these checks measure.
 * @param {number} ms
 */
function moveDate(ms) {
  const Real = Date
  const now = () => Real.now() + ms
  globalThis.Date = new Proxy(Real, {
    construct: (
      target,
      args,
      made,
    ) => Reflect.construct(target, args.length ? args : [now()], made),
    apply: () => new Real(now()).toString(),
    get: (
      target,
      key,
    ) => (key === 'now' ? now : Reflect.get(target, key)),
  })
}

/**
 * Starts a browser (`chromium` or `webkit` of Playwright) in which every page is on the day of the check.
 * @param {import('playwright').BrowserType} browserType
 * @param {import('playwright').LaunchOptions} [options]
 * @param {string} [day] another day than the check's, for what has to hold on that one too
 */
export async function launchOnDay(
  browserType,
  options,
  day,
) {
  const ms = day ? offsetTo(day) : offset
  const browser = await browserType.launch(options)
  const newContext = browser.newContext.bind(browser)
  // `browser.newPage` makes its context through this too.
  browser.newContext = async (...args) => {
    const context = await newContext(...args)
    await context.addInitScript(moveDate, ms)
    return context
  }
  return browser
}
