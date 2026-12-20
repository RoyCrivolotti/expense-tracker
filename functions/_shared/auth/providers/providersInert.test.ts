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

/** What a file imports at run time: an `import type` is erased from the build and is left out. */
const importsOf = (file: string) =>
  [...readFileSync(join(ROOT, file), 'utf8').matchAll(/^import(?!\s+type\b)[^;]*?from\s+'([^']+)'/gm)].map(
    (match) => match[1] as string,
  )

describe('the sign-in providers', () => {
  it('are used only by the sign-in and account routes, which exist on a session host alone', () => {
    const users = ['functions', 'workers', 'src']
      .flatMap(sourceFiles)
      // A stand-in provider for tests is not built into anything.
      .filter((file) => !file.startsWith(HERE) && !file.endsWith('.test.ts') && !file.includes('/testing/'))
      .filter((file) => importsOf(file).some((from) => from.includes('providers/')))

    expect(users.sort()).toEqual([
      'functions/_shared/auth/appleGoodbye.ts',
      'functions/_shared/auth/providerAnswer.ts',
      'functions/_shared/auth/startTrip.ts',
      'functions/api/auth/ways.ts',
    ])
  })

  it('verify an ID token only from the token endpoint: no file but the calls reads the verifier', () => {
    const readers = sourceFiles(HERE)
      .filter((file) => !file.endsWith('.test.ts'))
      .filter((file) => importsOf(file).some((from) => from.endsWith('/idTokens') || from.endsWith('/idTokens.ts')))

    expect(readers).toEqual([join(HERE, 'providerCalls.ts')])
  })
})
