// A restore skips `npm ci`, and with it the check that package.json and the lockfile agree, so the
// cache key has to change whenever any file that decides the install does.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const action = readFileSync(join(import.meta.dirname, '../.github/actions/setup-node-deps/action.yml'), 'utf8')
const key = action.match(/^\s+key: (node-modules-.*)$/m)?.[1] ?? ''

describe('the node_modules cache key', () => {
  it.each(['package.json', 'package-lock.json', '.npmrc'])('hashes %s', (file) => {
    expect(key).toMatch(new RegExp(`hashFiles\\([^)]*'${file.replace('.', '\\.')}'`))
  })

  it.each(['steps.image.outputs.os', 'runner.os', 'runner.arch', 'steps.node.outputs.node-version'])(
    'includes %s',
    (part) => {
      expect(key).toContain(`\${{ ${part} }}`)
    },
  )

  it('installs and saves only on a miss', () => {
    expect(action.match(/if: steps\.modules\.outputs\.cache-hit != 'true'/g)).toHaveLength(2)
    expect(action).not.toContain('restore-keys')
  })
})
