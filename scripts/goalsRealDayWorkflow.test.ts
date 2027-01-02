// @vitest-environment node
// The weekly run on the real day names its checks itself, so one added to the Goals browser workflow alone would never
// run there and nothing would say so. Each of that workflow's checks is written down here, as weekly or with the reason
// it is left out.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
const npmScripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts

const WEEKLY = 'weekly'
const OWN_DAY = 'left out: it runs on the fixed day the fit baseline was measured on'

const CHECKS = [
  ['verify-goals-desktop', WEEKLY],
  ['verify-app-header', WEEKLY],
  ['verify-goals-mobile-tabs', 'left out: it knows only Chromium, and the weekly run is WebKit'],
  ['verify-sheet-popups', OWN_DAY],
  ['verify-tap-strips', OWN_DAY],
  ['verify-logo-press', WEEKLY],
  ['verify-chart-tooltip-rows', WEEKLY],
  ['verify-line-chips', WEEKLY],
  ['verify-year-list', WEEKLY],
  ['verify-chart-gestures', WEEKLY],
  ['verify-fixed-column', WEEKLY],
  ['verify-fit', OWN_DAY],
] as const

const onPullRequests = Array.from(
  read('.github/workflows/verify-goals-browser.yml').matchAll(/^ +run: node scripts\/(verify-[\w-]+)\.mjs$/gm),
  (match) => match[1],
)
const weekly = Array.from(
  read('.github/workflows/verify-goals-real-day.yml').matchAll(/^ +run: npm run (verify:[\w-]+)$/gm),
  (match) => npmScripts[match[1] ?? ''],
)

describe('verify-goals-real-day.yml', () => {
  it('has every check of the Goals browser workflow decided on here', () => {
    expect(CHECKS.map(([script]) => script)).toEqual(onPullRequests)
  })

  it.each(CHECKS)('%s: %s', (script, when) => {
    expect(weekly.includes(`node scripts/${script}.mjs`)).toBe(when === WEEKLY)
  })
})
