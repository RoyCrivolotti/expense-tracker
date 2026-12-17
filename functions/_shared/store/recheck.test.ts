import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

it('Apple’s full answer is asked for and stored in one place, so no caller can skip who it is for', () => {
  const root = path.resolve(import.meta.dirname, '../../..')
  const callers = (name: string) =>
    ['functions', 'workers', 'scripts'].flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(ts|mjs)$/.test(file) && !/\.test\.ts$|node_modules/.test(file))
        .map((file) => path.join(dir, file))
        .filter((file) => new RegExp(`(?<!function )\\b${name}\\(`).test(readFileSync(path.join(root, file), 'utf8'))),
    )
  expect(callers('writeAppleAnswer')).toEqual(['functions/_shared/store/recheck.ts'])
  expect(callers('latestAnswer')).toEqual(['functions/_shared/store/recheck.ts'])
})
