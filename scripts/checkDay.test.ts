// @vitest-environment node
// The day the browser checks run on, and that each check CI runs on the Goals page is on it: one left on the real day
// passes until the day what it reads changes, and then fails on every branch at once.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { BrowserType } from 'playwright'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { monthLabel } from '#src/ui/charts/chartLayout.ts'

const load = async (day?: string) => {
  vi.resetModules()
  if (day !== undefined) vi.stubEnv('CHECK_DAY', day)
  return import('./checkDay.mjs')
}

type PageScript = [(ms: number) => void, number]

/** A browser that keeps what each of its contexts was told to run before the page's own scripts. */
function fakeBrowser() {
  const scripts: PageScript[] = []
  const launch = vi.fn((_options?: unknown) =>
    Promise.resolve({
      newContext: (options: unknown) =>
        Promise.resolve({ options, addInitScript: (...script: PageScript) => Promise.resolve(scripts.push(script)) }),
    }),
  )
  return { type: { launch } as unknown as BrowserType, launch, scripts }
}

/** What an expression gives in a page whose clock was moved that way. */
const inPage = (
  [script, ms]: PageScript,
  expression: string,
): unknown => runInNewContext(`(${script.toString()})(${ms}); ${expression}`)

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('the day of a browser check', () => {
  it.each(['2026-12-31', '2027-01-01', '2027-01-31', '2028-02-29'])('is %s when it is asked for', async (day) => {
    const { checkNow } = await load(day)
    const now = checkNow()
    expect([now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours()]).toEqual([
      ...day.split('-').map(Number),
      12,
    ])
  })

  it('is the same whatever the real day is', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:59:59') })
    const before = (await load()).checkNow()
    vi.setSystemTime(new Date('2031-06-05T00:00:01'))
    expect((await load()).checkNow()).toEqual(before)
  })

  it('takes an hour too, and refuses what is not a day', async () => {
    expect((await load('2026-12-31T23:30')).checkNow().getHours()).toBe(23)
    await expect(load('31/12/2026')).rejects.toThrow('CHECK_DAY is "31/12/2026"')
  })

  it('has the page read that day, and leaves every other date as it is', async () => {
    const { launchOnDay } = await load('2028-02-29')
    const { type, launch, scripts } = fakeBrowser()
    const browser = await launchOnDay(type, { args: ['--x'] })
    expect(launch).toHaveBeenCalledWith({ args: ['--x'] })
    expect(await browser.newContext({ locale: 'en-GB' })).toMatchObject({ options: { locale: 'en-GB' } })
    const script = scripts[0]
    expect(inPage(script, 'new Date().toDateString()')).toBe('Tue Feb 29 2028')
    expect(inPage(script, 'new Date(Date.now()).toDateString()')).toBe('Tue Feb 29 2028')
    expect(inPage(script, 'Date()')).toMatch(/^Tue Feb 29 2028/)
    expect(inPage(script, 'new Date(2020, 0, 31).toDateString()')).toBe('Fri Jan 31 2020')
    expect(inPage(script, 'Date.UTC(1970, 0, 2)')).toBe(86_400_000)
    expect(inPage(script, 'new Date() instanceof Date')).toBe(true)
  })

  it('has a browser on another day than the check’s, when it is asked for one', async () => {
    const { launchOnDay } = await load('2028-02-29')
    const { type, scripts } = fakeBrowser()
    await (await launchOnDay(type, undefined, '2026-10-31')).newContext()
    expect(inPage(scripts[0], 'new Date().toDateString()')).toBe('Sat Oct 31 2026')
    await expect(launchOnDay(type, undefined, '31/10/2026')).rejects.toThrow('not a day such as 2026-10-15')
  })

  it('names the months as the app writes them in a date', async () => {
    const { LABEL_MONTHS, SHORT_MONTHS } = await load()
    expect(SHORT_MONTHS).toHaveLength(12)
    expect(SHORT_MONTHS[0]).toBe('Jan')
    expect(SHORT_MONTHS[8]).toBe('Sept')
    expect(LABEL_MONTHS.map((_, i) => monthLabel(`2026-${String(i + 1).padStart(2, '0')}`))).toEqual(LABEL_MONTHS)
  })
})

describe('the checks of verify-goals-browser.yml', () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, '..', path), 'utf8')
  const checks = [
    ...new Set(
      [...read('.github/workflows/verify-goals-browser.yml').matchAll(/run: node (scripts\/verify-[\w-]+\.mjs)/g)].map(
        (m) => m[1],
      ),
    ),
  ]

  it('are all found', () => {
    expect(checks).toHaveLength(12)
  })

  it.each(checks)('%s starts every browser on a fixed day', (path) => {
    const code = read(path)
    // The screens' walk has a fixed day of its own, which its baseline is measured on.
    const walks = /prepareWalk\(context\)/.test(code)
    expect(walks || !/\.launch\(/.test(code)).toBe(true)
    expect(walks || /launchOnDay\(/.test(code)).toBe(true)
  })
})
