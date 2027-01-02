#!/usr/bin/env node
/**
 * Fail verify if the production JS bundle grows past budget. Guards the win from
 * dropping Recharts (the lazy Goals chunk went 108 KB -> ~8 KB gzip): re-adding a heavy
 * chart/vendor lib would blow these limits. Four are kept: the code every launch runs before the first screen, the
 * bundle without the capture chunks, the code only the Goals tab loads (its own chunk, the chunks split out of it and its
 * lazy card), and the code only the capture screens load on demand, all but the second found from the imports in the
 * built files by `bundleGraph.mjs`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { captureOnlyChunks, goalsOnlyChunks, startChunks } from './bundleGraph.mjs'

const assetsDir = join(import.meta.dirname, '..', 'dist', 'assets')

// gzip bytes. Each limit is set about 1 KB above what the built files measured when it was last changed, which is room
// for the minifier's run-to-run variance and for the odd small change. A PR that stays inside it leaves the limit
// alone; one that grows that part on purpose raises it, to about 1 KB above the new size, and says in its description
// what the growth bought. The point is to catch a vendor library or a whole feature arriving by accident (dropping
// Recharts took the lazy Goals chunk from 108 KB to about 8 KB), not to count bytes.
//
// START: the entry and what it imports statically, which every launch downloads and runs before it can draw the
// Dashboard. This is the limit to watch: code added here slows every start, so a change that pushes it over first asks
// whether the code could wait in a chunk of its own (`src/ui/components/chunked.ts`) until a screen needs it.
// TOTAL: all the JS but the capture chunks, which overlaps START; the service worker downloads it once per deploy. Its
// room is about 3 KB, wider than the others, because most changes now land in a chunk loaded on demand and it is there
// to catch a library arriving, not each screen's growth. GOALS: the Goals tab's own chunk and the chunks split out of
// it, which overlap TOTAL.
// The commit id is compiled into the main chunk, so identical code gzips to a few bytes more or less on each commit;
// START and TOTAL keep room for that, since a limit with none fails a build for nothing the change did.
// START last raised for a card's plan going with its last payment and the form saying so first, measured at 173,452.
const START_MAX_GZIP = 173_700
// TOTAL last raised for a chart's card kept inside the card around it and off its own points, axis amounts written once
// and whole in every currency, and a form that moves its button clear of "Not saved", on top of a card's plan going with
// its last payment, measured at 458,250. It keeps some 350 bytes over that and not the usual 3 KB.
const TOTAL_MAX_GZIP = 458_600
// GOALS last raised for the Goals card held back under the list and kept inside a short screen, measured at 102,783.
const GOALS_MAX_GZIP = 103_800
// CAPTURE: the Settings capture and notification cards and the Dashboard review card, each loaded only when shown. Kept
// out of TOTAL so the feature has a line of its own and the default build cannot be blamed for it.
// Last raised for connecting a phone with one button beside the steps by hand, measured at 42,465.
const CAPTURE_MAX_GZIP = 43_400

function gzipBytes(path) {
  return gzipSync(readFileSync(path)).length
}

let jsFiles
try {
  jsFiles = readdirSync(assetsDir).filter((name) => name.endsWith('.js'))
} catch {
  console.error('check-bundle-budget: dist/assets not found. Run the build first.')
  process.exit(1)
}

if (jsFiles.length === 0) {
  console.error('check-bundle-budget: no JS assets found in dist/assets')
  process.exit(1)
}

const goalsOnly = new Set(
  goalsOnlyChunks({
    files: jsFiles,
    read: (name) => readFileSync(join(assetsDir, name), 'utf8'),
    indexHtml: readFileSync(join(assetsDir, '..', 'index.html'), 'utf8'),
  }),
)
if (goalsOnly.size === 0) {
  console.error('check-bundle-budget: found no Goals-only chunk in dist/assets, so the Goals limit would count nothing')
  process.exit(1)
}
const start = new Set(
  startChunks({
    files: jsFiles,
    read: (name) => readFileSync(join(assetsDir, name), 'utf8'),
    indexHtml: readFileSync(join(assetsDir, '..', 'index.html'), 'utf8'),
  }),
)
if (start.size === 0) {
  console.error(
    'check-bundle-budget: found no entry chunk in dist/index.html, so the start-up limit would count nothing',
  )
  process.exit(1)
}
const captureOnly = new Set(
  captureOnlyChunks({
    files: jsFiles,
    read: (name) => readFileSync(join(assetsDir, name), 'utf8'),
    indexHtml: readFileSync(join(assetsDir, '..', 'index.html'), 'utf8'),
  }),
)
if (captureOnly.size === 0) {
  console.error(
    'check-bundle-budget: found no capture-only chunk in dist/assets, so the capture limit would count nothing',
  )
  process.exit(1)
}

let startup = 0
let total = 0
let goals = 0
let capture = 0
for (const name of jsFiles) {
  const size = gzipBytes(join(assetsDir, name))
  if (start.has(name)) startup += size
  if (captureOnly.has(name)) capture += size
  else total += size
  if (goalsOnly.has(name)) goals += size
}

const kb = (n) => `${(n / 1000).toFixed(1)} KB`
const failures = []
if (startup > START_MAX_GZIP) {
  failures.push(`start-up JS ${kb(startup)} gzip exceeds budget ${kb(START_MAX_GZIP)}`)
}
if (total > TOTAL_MAX_GZIP) {
  failures.push(`JS without the capture-only chunks ${kb(total)} gzip exceeds budget ${kb(TOTAL_MAX_GZIP)}`)
}
if (capture > CAPTURE_MAX_GZIP) {
  failures.push(`capture-only JS ${kb(capture)} gzip exceeds budget ${kb(CAPTURE_MAX_GZIP)}`)
}
if (goals > GOALS_MAX_GZIP) {
  failures.push(`Goals-only JS ${kb(goals)} gzip exceeds budget ${kb(GOALS_MAX_GZIP)}`)
}

if (failures.length > 0) {
  console.error(`bundle budget exceeded:\n  - ${failures.join('\n  - ')}`)
  process.exit(1)
}

const bytes = (
  n,
  max,
) => `${n.toLocaleString('en-US')} of ${max.toLocaleString('en-US')}`
console.log(
  `bundle budget OK (start-up ${bytes(startup, START_MAX_GZIP)} bytes gzip, ` +
    `${bytes(total, TOTAL_MAX_GZIP)} without the capture chunks, ` +
    `capture-only ${bytes(capture, CAPTURE_MAX_GZIP)}, Goals-only ${bytes(goals, GOALS_MAX_GZIP)})`,
)
