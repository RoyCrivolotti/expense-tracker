// @vitest-environment node
// The fit check's walk (scripts/fit/screens.mjs) has to keep up with the app: a tab, a section or a sheet that it
// never opens is a screen nothing measures. These read the app's own navigation and its source, so adding a screen to
// the app without adding it to the walk fails here.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ANALYTICS_VIEWS } from '#src/ui/analytics/analyticsView.ts'
import { ALLOWED } from './allowed.mjs'
import { ALLOWABLE_RULES } from './compare.mjs'
import { NOT_WALKED, SCREENS } from './screens.mjs'

const ROOT = join(import.meta.dirname, '../..')
const source = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const walked = new Set(SCREENS.flatMap((s: { nav?: string[] }) => s.nav ?? []))
const covered = new Set(SCREENS.flatMap((s: { covers?: string[] }) => s.covers ?? []))

/**
 * The labels of an options list declared at the top level of a file, as `{ value: '…', label: '…' }` lines or as
 * `key: 'Label'` lines, up to the line that closes it.
 */
function labelsIn(
  path: string,
  start: string,
): string[] {
  const text = source(path)
  const from = text.indexOf(start)
  const ends = ['\n]', '\n})'].map((end) => text.indexOf(end, from)).filter((at) => at >= 0)
  const block = text.slice(from, Math.min(...ends))
  const labels = [...block.matchAll(/label: '([^']+)'/g)].map((m) => m[1] ?? '')
  return labels.length ? labels : [...block.matchAll(/^\s+\w+: '([^']+)',?$/gm)].map((m) => m[1] ?? '')
}

describe('the fit walk', () => {
  it('opens every tab', () => {
    const labels = labelsIn('src/ui/nav/navItems.tsx', 'export const navItems')
    expect(labels).toHaveLength(5)
    for (const label of labels) expect(walked, label).toContain(`tab:${label}`)
  })

  it('opens every Analytics view', () => {
    for (const view of ANALYTICS_VIEWS) expect(walked, view.label).toContain(`analytics:${view.label}`)
  })

  it('opens every Settings section', () => {
    const labels = labelsIn('src/ui/tabs/SettingsTab.tsx', 'const VIEW_OPTIONS')
    expect(labels.length).toBeGreaterThan(3)
    for (const label of labels) expect(walked, label).toContain(`settings:${label}`)
  })

  it('opens every view of Goals on a phone', () => {
    const labels = labelsIn('src/ui/tabs/goals/GoalsMobileNav.tsx', 'const OPTIONS = optionsFrom')
    expect(labels).toEqual(['Chart', 'Progress', 'Scenarios', 'Assumptions'])
    for (const label of labels) expect(walked, label).toContain(`goals:${label}`)
  })

  it('opens every file that draws a sheet, or says why not', () => {
    const files = execFileSync('git', ['ls-files', 'src/ui'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
    const sheets = files.filter((f) => /<Modal\b|<ConfirmSheet\b|role="dialog"|role="alertdialog"/.test(source(f)))
    expect(sheets.length).toBeGreaterThan(20)
    const missing = sheets.filter((f) => !covered.has(f) && !(f in NOT_WALKED))
    expect(missing, 'add a screen to scripts/fit/screens.mjs, or the file to NOT_WALKED with the reason').toEqual([])
  })

  it('names only files that exist, each once, with a reason for every one it skips', () => {
    for (const path of [...covered, ...Object.keys(NOT_WALKED)]) expect(existsSync(join(ROOT, path)), path).toBe(true)
    for (const path of Object.keys(NOT_WALKED)) expect(covered.has(path), path).toBe(false)
    for (const reason of Object.values(NOT_WALKED)) expect(String(reason).length).toBeGreaterThan(30)
  })

  it('gives every screen its own id', () => {
    const ids = SCREENS.map((s: { id: string }) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('the allow-list', () => {
  const ids = new Set(SCREENS.map((s: { id: string }) => s.id))
  it('allows only a cut or a sideways strip, on a screen the walk has, with a reason', () => {
    for (const entry of ALLOWED) {
      expect(ALLOWABLE_RULES.has(entry.rule), `${entry.screen} ${entry.rule}`).toBe(true)
      const screens = entry.screen.endsWith('*')
        ? [...ids].filter((id) => id.startsWith(entry.screen.slice(0, -1)))
        : [...ids].filter((id) => id === entry.screen)
      expect(screens.length, entry.screen).toBeGreaterThan(0)
      for (const size of entry.sizes ?? []) expect(size, entry.element).toMatch(/^(320|375|393|430)@(100|125|150)$/)
      expect(entry.element.length).toBeGreaterThan(0)
      expect(entry.reason.length, entry.element).toBeGreaterThan(30)
    }
  })
})
