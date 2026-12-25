/**
 * How a run of `scripts/verify-fit.mjs` is judged: against the allow-list (cuts and strips that are meant) and the
 * baseline (the faults main had when the check arrived, which may only shrink).
 *
 * A baseline line is one fault on one screen, with the sizes it shows at in each engine and by how many pixels:
 *
 *     transactions | field | input "Search description…" | chromium 320@100:121.5 393@100:48.5 | webkit 320@100:121.5
 *
 * A size is the screen's width and the text size in percent. Its header says which system each engine's lines were
 * measured on (`# Measured on: chromium linux, webkit linux`): a label near a wrap, a native select and a colour input
 * differ between a Mac and Linux, so a run elsewhere is not judged by them.
 */

/** @typedef {{ engine: string, screen: string, size: string, rule: string, element: string, px: number, detail?: string }} Found */

/**
 * An allowance names a screen and an element as the check prints them, either whole or, ending in `*`, by how they
 * start (one strip on several screens, whose text changes with a choice). `sizes`, when given, limits it to those
 * sizes: a strip that starts to overflow where it used to fit is a fault again.
 *
 * @typedef {{ screen: string, rule: string, element: string, sizes?: string[], reason: string }} Allowed
 */

/** key → engine → size → pixels */
/** @typedef {Map<string, Map<string, Map<string, number>>>} Baseline */

/**
 * Rules whose faults are a measure in pixels. Up to MARGIN over is how far two machines' fonts differ, so it is
 * neither a new fault nor recorded.
 */
const MEASURED = new Set(['cut', 'field', 'screen-edge', 'card', 'overlap', 'scroll-x'])
export const MARGIN = 2

/** A known fault that has grown by more than this is a fault of the change that grew it. */
export const WORSE_BY = 4

/**
 * Rules judged by whether the fault is there, not by its size. A sheet with the keyboard up is out of reach by however
 * far the browser happened to scroll it, which moves by a hundred pixels between identical runs in WebKit.
 */
const BY_PRESENCE = new Set(['keyboard', 'word-break'])

/**
 * The only rules a fault can be allowed under: a cut or a sideways strip (with the fade that says so) can be a design;
 * the others never are.
 */
export const ALLOWABLE_RULES = new Set(['cut', 'scroll-x', 'fade'])

const SEP = ' | '

/** What each engine was measured on before the header said it. */
const FIRST_MEASURED_ON = { chromium: 'linux', webkit: 'darwin' }

/**
 * The system each engine's lines were measured on, as Node names it.
 * @param {string} text the baseline file
 * @returns {Record<string, string>}
 */
export function measuredOn(text) {
  const listed = /^# Measured on: (.+)$/m.exec(text)?.[1]
  if (!listed) return FIRST_MEASURED_ON
  return Object.fromEntries(listed.split(', ').map((entry) => entry.split(' ')))
}

/**
 * The engines a change measures on another system than the base branch did. Their lines are a new measurement, so
 * neither copy says what the other should hold.
 * @param {string} baseText
 * @param {string} headText
 */
export function movedEngines(
  baseText,
  headText,
) {
  const before = measuredOn(baseText)
  return Object.entries(measuredOn(headText)).flatMap(([engine, system]) => (before[engine] === system ? [] : [engine]))
}

export const keyOf = (f) => [f.screen, f.rule, f.element].join(SEP)

/** Big enough to count: a measured fault past the margin, or any fault of the other rules. */
export const counts = (f) => !MEASURED.has(f.rule) || f.px > MARGIN

const matches = (
  pattern,
  value,
) => (pattern.endsWith('*') ? value.startsWith(pattern.slice(0, -1)) : value === pattern)

/**
 * The allowance that covers a fault, if any.
 * @param {Allowed[]} allowed
 * @param {Found} f
 */
export function allowanceFor(
  allowed,
  f,
) {
  if (!ALLOWABLE_RULES.has(f.rule)) return undefined
  return allowed.find(
    (a) =>
      a.rule === f.rule &&
      matches(a.screen, f.screen) &&
      matches(a.element, f.element) &&
      (!a.sizes || a.sizes.includes(f.size)),
  )
}

/**
 * @param {string} text
 * @returns {Baseline}
 */
export function parseBaseline(text) {
  const baseline = new Map()
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(SEP)
    if (parts.length < 4) throw new Error(`Baseline line has no sizes: ${line}`)
    const key = parts.slice(0, 3).join(SEP)
    const engines = new Map()
    for (const part of parts.slice(3)) {
      const [engine, ...sizes] = part.trim().split(/\s+/)
      engines.set(
        engine,
        new Map(
          sizes.map((token) => {
            const [size, px] = token.split(':')
            if (!/^\d+@\d+$/.test(size ?? '') || px === undefined || Number.isNaN(Number(px))) {
              throw new Error(`Baseline size should read 320@100:12.5, not "${token}": ${line}`)
            }
            return [size, Number(px)]
          }),
        ),
      )
    }
    baseline.set(key, engines)
  }
  return baseline
}

/**
 * @param {Baseline} baseline
 * @param {string} header
 */
export function formatBaseline(
  baseline,
  header,
) {
  const bySize = (
    a,
    b,
  ) => {
    const [wa, ta] = a.split('@').map(Number)
    const [wb, tb] = b.split('@').map(Number)
    return wa - wb || ta - tb
  }
  const lines = [...baseline.entries()]
    .filter(([, engines]) => [...engines.values()].some((sizes) => sizes.size > 0))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, engines]) => {
      const parts = [...engines.entries()]
        .filter(([, sizes]) => sizes.size > 0)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([engine, sizes]) =>
          [engine, ...[...sizes.keys()].sort(bySize).map((size) => `${size}:${sizes.get(size)}`)].join(' '),
        )
      return [key, ...parts].join(SEP)
    })
  return `${header}\n${lines.join('\n')}\n`
}

/**
 * Splits a run's faults into those the allow-list covers, those the baseline already has, known ones that got worse,
 * and new ones, and finds the baseline lines and allowances the run should have met and did not.
 *
 * @param {Found[]} found
 * @param {Allowed[]} allowed
 * @param {Baseline} baseline
 * @param {{ engines: string[], screens: string[], sizes: string[] }} ran what this run covered
 */
export function judge(
  found,
  allowed,
  baseline,
  ran,
) {
  const used = new Set()
  /** @type {Found[]} */ const fresh = []
  /** @type {Found[]} */ const known = []
  /** @type {(Found & { was: number })[]} */ const worse = []
  const seen = new Set()
  for (const f of found) {
    const allow = allowanceFor(allowed, f)
    if (allow) {
      used.add(allow)
      continue
    }
    const was = baseline.get(keyOf(f))?.get(f.engine)?.get(f.size)
    if (was !== undefined) {
      known.push(f)
      seen.add(`${keyOf(f)}${SEP}${f.engine}${SEP}${f.size}`)
      if (!BY_PRESENCE.has(f.rule) && f.px > was + WORSE_BY) worse.push({ ...f, was })
      continue
    }
    if (counts(f)) fresh.push(f)
  }
  const gone = []
  for (const [key, engines] of baseline) {
    const screen = key.split(SEP)[0]
    if (!ran.screens.includes(screen)) continue
    for (const [engine, sizes] of engines) {
      if (!ran.engines.includes(engine)) continue
      for (const size of sizes.keys()) {
        if (ran.sizes.includes(size) && !seen.has(`${key}${SEP}${engine}${SEP}${size}`))
          gone.push({ key, engine, size })
      }
    }
  }
  const unusedAllowed = allowed.filter((a) => ran.screens.some((screen) => matches(a.screen, screen)) && !used.has(a))
  return { fresh, known, worse, gone, unusedAllowed }
}

/**
 * The baseline after a run that was told to record. It only shrinks: for the engines and screens the run covered, a
 * line keeps the sizes the run found it at (at any size over nothing, as `judge` counts it seen), each with the smaller
 * of the two measures, and loses the others; a fault the baseline did not have is never added. The one exception is an
 * engine the baseline has no line for, which takes all the run found in it: that is how its lines were first made,
 * from main.
 *
 * @param {Baseline} baseline
 * @param {Found[]} found faults not covered by the allow-list
 * @param {{ engines: string[], screens: string[] }} ran
 * @returns {Baseline}
 */
export function recordBaseline(
  baseline,
  found,
  ran,
) {
  const measured = new Map(found.map((f) => [`${keyOf(f)}${SEP}${f.engine}${SEP}${f.size}`, f.px]))
  const next = new Map()
  for (const [key, engines] of baseline) {
    const screen = key.split(SEP)[0]
    const kept = new Map()
    for (const [engine, sizes] of engines) {
      const covered = ran.screens.includes(screen) && ran.engines.includes(engine)
      const left = new Map()
      for (const [size, px] of sizes) {
        const now = measured.get(`${key}${SEP}${engine}${SEP}${size}`)
        if (!covered) left.set(size, px)
        else if (now !== undefined) left.set(size, Math.min(px, now))
      }
      kept.set(engine, left)
    }
    next.set(key, kept)
  }
  // An engine with no line yet is being recorded for the first time, which is how its lines are first made.
  const recorded = new Set([...baseline.values()].flatMap((engines) => [...engines.keys()]))
  for (const f of found) {
    if (!counts(f) || recorded.has(f.engine)) continue
    const key = keyOf(f)
    if (!next.has(key)) next.set(key, new Map())
    const engines = next.get(key)
    if (!engines.has(f.engine)) engines.set(f.engine, new Map())
    engines.get(f.engine).set(f.size, f.px)
  }
  return next
}

/**
 * What a change adds to the baseline, which it may never do: a line, an engine or size on a line, or a measure raised
 * at all (a raised one would let the fault grow that much more before a run calls it worse). Compared with the base
 * branch's copy, leaving out the engines the change measures on another system (`movedEngines`).
 *
 * @param {Baseline} base
 * @param {Baseline} head
 * @param {string[]} [moved]
 * @returns {string[]} one description for each addition
 */
export function baselineGrowth(
  base,
  head,
  moved = [],
) {
  const added = []
  for (const [key, engines] of head) {
    for (const [engine, sizes] of engines) {
      if (moved.includes(engine)) continue
      for (const [size, px] of sizes) {
        const was = base.get(key)?.get(engine)?.get(size)
        if (was === undefined) added.push(`${key} | ${engine} ${size}: not in the base branch's baseline`)
        else if (!BY_PRESENCE.has(key.split(SEP)[1] ?? '') && px > was) {
          added.push(`${key} | ${engine} ${size}: ${was}px there, ${px}px here`)
        }
      }
    }
  }
  return added
}
