// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Node's `fetch` accepts options that the Workers runtime refuses at the call, so a unit test with Node or a `fetch`
 * double cannot catch them. Workers throws when `redirect` is `'error'` ("must be one of follow or manual"): a call that
 * must not follow a redirect sets `'manual'` and refuses the 3xx it gets back.
 */
const ROOT = join(import.meta.dirname, '../..')
// Built from pieces so this file does not match itself.
const REFUSED = new RegExp(['redirect', String.raw`\s*:\s*`, `['"\`]`, 'error', `['"\`]`].join(''))

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path)
    return /\.(ts|js|mjs)$/.test(entry.name) ? [path] : []
  })
}

describe('fetch options the Workers runtime accepts', () => {
  it("no code for Pages Functions or a Worker asks fetch for redirect 'error'", () => {
    const offenders = ['functions', 'workers']
      .flatMap(sourceFiles)
      .filter((file) => REFUSED.test(readFileSync(join(ROOT, file), 'utf8')))
      .map((file) => relative(ROOT, join(ROOT, file)))

    expect(offenders).toEqual([])
  })

  it('the guard itself sees the option, in any quotes', () => {
    for (const quote of [`'`, '"', '`']) expect(REFUSED.test(`{ redirect: ${quote}error${quote} }`)).toBe(true)
    expect(REFUSED.test(`{ redirect: 'manual' }`)).toBe(false)
  })
})
