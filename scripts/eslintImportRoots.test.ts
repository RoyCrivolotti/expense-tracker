// An import that climbs two folders or more is refused by eslint.config.js; package.json "imports" names the root
// instead. This lints real files with other contents, so each way of writing a module path is checked against the
// config as it is.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const SLOW = 120_000
const eslint = new ESLint({ cwd: ROOT })

async function climbingImportErrors(
  file: string,
  source: string,
): Promise<number> {
  const [result] = await eslint.lintText(source, { filePath: join(ROOT, file) })
  const messages = result?.messages ?? []
  const fatal = messages.find((message) => message.fatal)
  if (fatal) throw new Error(`${file}: ${fatal.message}`)
  return messages.filter(({ ruleId, message }) => ruleId === 'no-restricted-syntax' && /climbing/.test(message)).length
}

// One file from each lint block: the app, a Function, a Function's test, a Worker, a script.
const FILES = [
  'src/ui/guide/GuideSheet.tsx',
  'functions/api/access/admin/approve.ts',
  'functions/api/access/access.integration.test.ts',
  'workers/capture/src/authenticate.ts',
  'scripts/offlineStart/dataset.mjs',
]

const CLIMBING = [
  "import { a } from '../../a'",
  "import type { A } from '../../../a'",
  "export { a } from '../../a'",
  "export * from '../../a'",
  "export const b = () => import('../../a')",
  "vi.mock('../../a')",
  "vi.doMock('../../a', () => ({}))",
  "vi.importActual('../../a')",
  "tsImport('../../a.ts', import.meta.url)",
]

const ALLOWED = [
  "import { a } from '#src/a.ts'",
  "import { a } from '../a'",
  "import { a } from './a'",
  "export const b = () => import('#src/a.ts')",
  "vi.mock('../a')",
  // A path that is not a module is left alone.
  "readFileSync(join(import.meta.dirname, '../../a.toml'))",
]

describe('the lint rule against imports that climb two folders', () => {
  it(
    'refuses every way of writing one, in each kind of file',
    async () => {
      for (const file of FILES) {
        const typed = file.endsWith('.mjs') ? CLIMBING.filter((line) => !line.includes('import type')) : CLIMBING
        for (const line of typed) expect(await climbingImportErrors(file, `${line}\n`), `${file}: ${line}`).toBe(1)
      }
    },
    SLOW,
  )

  it(
    'leaves a named root, one climb, the same folder and a path that is not a module',
    async () => {
      for (const file of FILES) {
        for (const line of ALLOWED) expect(await climbingImportErrors(file, `${line}\n`), `${file}: ${line}`).toBe(0)
      }
    },
    SLOW,
  )
})

describe('the lint rule against an import that answers for no failure', () => {
  const bareImports = async (
    file: string,
    source: string,
  ) => {
    const [result] = await eslint.lintText(source, { filePath: join(ROOT, file) })
    return (result?.messages ?? []).filter(({ message }) => /loadPart/.test(message)).length
  }

  it.each([
    ['src/ui/guide/GuideSheet.tsx', "export const b = () => import('./a')", 1],
    ['src/ui/guide/GuideSheet.tsx', "export const b = lazy(() => import('./a'))", 1],
    ['src/ui/guide/GuideSheet.tsx', "export const b = loadPart(() => import('./a'))", 0],
    [
      'src/ui/guide/GuideSheet.tsx',
      "export const b = chunked(async () => { return await import('./a') }, (m) => m.A)",
      0,
    ],
    ['src/ui/guide/guide.test.tsx', "export const b = () => import('./a')", 0],
    ['functions/api/access/admin/approve.ts', "export const b = () => import('./a')", 0],
  ])(
    'in %s: %s',
    async (file, source, errors) => {
      expect(await bareImports(file, `${source}\n`)).toBe(errors)
    },
    SLOW,
  )
})

/** Every stylesheet under `dir`. ESLint does not read CSS, so `composes: x from '...'` is checked here. */
function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return stylesheets(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

describe('stylesheets', () => {
  it('compose from another folder through #src, not by climbing two folders', () => {
    const climbing = stylesheets(join(ROOT, 'src')).filter((file) =>
      /\bfrom\s+['"](\.\.\/){2}/.test(readFileSync(file, 'utf8')),
    )
    expect(climbing.map((file) => relative(ROOT, file))).toEqual([])
  })
})
