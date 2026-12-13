// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../../..')
const HERE = relative(ROOT, import.meta.dirname)

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

const importsOf = (file: string) =>
  [...readFileSync(join(ROOT, file), 'utf8').matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] as string)

describe('the sign-in providers', () => {
  it('are used by no route, middleware or Worker yet, so nothing changes until sign-in is switched on', () => {
    const users = ['functions', 'workers', 'src']
      .flatMap(sourceFiles)
      .filter((file) => !file.startsWith(HERE))
      .filter((file) => importsOf(file).some((from) => from.includes('auth/providers')))

    expect(users).toEqual([])
  })

  it('verify an ID token only from the token endpoint: no file but the calls reads the verifier', () => {
    const readers = sourceFiles(HERE)
      .filter((file) => !file.endsWith('.test.ts'))
      .filter((file) => importsOf(file).some((from) => from.endsWith('/idTokens') || from.endsWith('/idTokens.ts')))

    expect(readers).toEqual([join(HERE, 'providerCalls.ts')])
  })
})
