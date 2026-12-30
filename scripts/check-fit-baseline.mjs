#!/usr/bin/env node
/**
 * Fails when a change adds to `scripts/fit/baseline.txt`: a line, a size on a line, or a measure grown past the margin,
 * compared with the base branch's copy. The baseline lists faults main already had; a change may take lines out of it
 * (the faults it fixed) and never put any in, or a new fault would pass by being written down. Run in CI on a pull
 * request: `node scripts/check-fit-baseline.mjs --base <ref>`. An engine whose lines the change measured on another
 * system (the file's "Measured on" line) is not compared, and the run says so for whoever reviews the change.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baselineGrowth, movedEngines, parseBaseline } from './fit/compare.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FILE = 'scripts/fit/baseline.txt'

const at = process.argv.indexOf('--base')
const base = at > 0 ? process.argv[at + 1] : undefined
if (!base) {
  console.error('Usage: node scripts/check-fit-baseline.mjs --base <git-ref-or-sha>')
  process.exit(2)
}

let before
try {
  before = execFileSync('git', ['show', `${base}:${FILE}`], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
} catch {
  console.log(`fit baseline: ${base} has no ${FILE}, so this change brings it and there is nothing to compare.`)
  process.exit(0)
}
const after = readFileSync(join(ROOT, FILE), 'utf8')
const moved = movedEngines(before, after)
if (moved.length) {
  console.log(
    `::warning title=Fit baseline measured again::${moved.join(', ')}: measured on another system than in ${base}, so ` +
      'its lines are not compared. Read them in review.',
  )
}
const added = baselineGrowth(parseBaseline(before), parseBaseline(after), moved)
if (added.length) {
  console.error(`fit baseline: ${added.length} addition(s) to ${FILE} compared with ${base}:`)
  for (const line of added) console.error(`  ${line}`)
  console.error(
    '\nThe baseline lists faults main already had and may only lose lines. Fix a fault the change brings; if it is a ' +
      'cut or a strip that scrolls by design, allow it in scripts/fit/allowed.mjs with the reason instead.',
  )
  process.exit(1)
}
console.log(`fit baseline OK: nothing added compared with ${base}.`)
