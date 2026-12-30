#!/usr/bin/env node
/**
 * The dark theme's page colour, and everything that follows from it, from one value:
 *
 *   node scripts/dark-page.mjs '#14171c'
 *
 * A panel is told from the page by its tone alone, so the page cannot move without the panel, and nothing on a panel
 * without that. Each surface keeps its own tint and its contrast to the page (a panel 1.25 to 1, a field on it a step
 * over that, and so on), so the whole ladder goes up or down together. The colour is also written where no style
 * sheet reaches: what the browser and the iPhone app paint before the app has drawn, and the ground the Goals lines
 * are lifted against.
 *
 * Words and lines are not moved. A lighter page leaves them less contrast, so a page on which one of the theme's words
 * could no longer be read is refused and nothing is written: lighten that word by hand in both dark blocks of
 * `src/ui/theme.css` first, then run this again. `src/ui/themeTokens.test.ts` checks the rest, and the measured values
 * in it are brought up to date by hand.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The ladder as it was first tuned, on the darkest page it has had: each surface's tint, and its step from the page. */
const TUNED_ON = '#090b0e'
const TUNED = {
  '--color-bg': '#0f1115',
  '--exp-card': '#212327',
  '--color-surface': '#21242a',
  '--exp-field': '#20242c',
  '--color-surface-muted': '#292d35',
  '--exp-page-line': '#2a2f38',
  '--color-border': '#31363f',
  '--exp-track': '#31363f',
}

/** @param {string} hex */
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** @param {number[]} rgb */
const toHex = (rgb) => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`
/** @param {number} c */
const toLight = (c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
/** @param {number} l */
const fromLight = (l) => 255 * (l <= 0.0030404 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = channels(hex).map(toLight)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} How far apart the two are in brightness, from 1 to 21.
 */
export function contrast(
  a,
  b,
) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * `tint` made lighter or darker, its hue kept, until it is `step` to 1 from `ground`: the nearest colour there is.
 * @param {string} tint
 * @param {number} step
 * @param {string} ground
 */
function atStep(
  tint,
  step,
  ground,
) {
  const scale = (step * (luminance(ground) + 0.05) - 0.05) / luminance(tint)
  const exact = channels(tint).map((c) => Math.round(fromLight(toLight(c) * scale)))
  const near = [-1, 0, 1]
  const tries = near
    .flatMap((r) => near.flatMap((g) => near.map((b) => [exact[0] + r, exact[1] + g, exact[2] + b])))
    .filter((rgb) => rgb.every((c) => c >= 0 && c <= 255))
  if (tries.length === 0)
    throw new RangeError(
      `no colour is ${step.toFixed(2)} to 1 lighter than ${ground}, so its panels cannot be told from it`,
    )
  /** @param {number[]} rgb */
  const off = (rgb) => Math.abs(contrast(toHex(rgb), ground) - step)
  /** @param {number[]} rgb */
  const drift = (rgb) => rgb.reduce((sum, c, i) => sum + Math.abs(c - exact[i]), 0)
  // Eight bits cannot land on the step exactly. Of the colours a rounding away that are as good as the closest, the
  // one that has moved least from the tint's own hue.
  const closest = Math.min(...tries.map(off))
  const good = tries.filter((rgb) => off(rgb) - closest <= 0.004)
  return toHex(good.sort((x, y) => drift(x) - drift(y) || off(x) - off(y))[0])
}

/**
 * Every surface of the dark theme for a page of this colour.
 * @param {string} page
 * @returns {Record<string, string>}
 */
export function darkSurfaces(page) {
  const surfaces = Object.entries(TUNED).map(([name, tint]) => [name, atStep(tint, contrast(tint, TUNED_ON), page)])
  return { '--exp-page': page, ...Object.fromEntries(surfaces) }
}

/**
 * The block that opens at the first `selector {` of a style sheet: where it starts and ends.
 * @param {string} css
 * @param {string} selector
 */
function blockOf(
  css,
  selector,
) {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no ${selector}`)
  let depth = 0
  for (let end = css.indexOf('{', at); end < css.length; end++) {
    if (css[end] === '{') depth++
    if (css[end] === '}' && --depth === 0) return [at, end]
  }
  throw new Error(`${selector} never closes`)
}

/**
 * `css` with each of `values` set in the block of `selector`, which has to set every one of them already.
 * @param {string} css
 * @param {string} selector
 * @param {Record<string, string>} values
 */
function setIn(
  css,
  selector,
  values,
) {
  const [start, end] = blockOf(css, selector)
  let block = css.slice(start, end)
  for (const [name, value] of Object.entries(values)) {
    const declared = new RegExp(`(\\n\\s*${name}:\\s*)[^;]+;`)
    if (!declared.test(block)) throw new Error(`${selector} does not set ${name}`)
    block = block.replace(declared, `$1${value};`)
  }
  return css.slice(0, start) + block + css.slice(end)
}

/**
 * `text` with the one match of `pattern` replaced, and an error when there is not exactly one.
 * @param {string} text
 * @param {RegExp} pattern
 * @param {string} replacement
 */
function setOnce(
  text,
  pattern,
  replacement,
) {
  const found = text.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`)) ?? []
  if (found.length !== 1) throw new Error(`${pattern} is there ${found.length} times, not once`)
  return text.replace(pattern, replacement)
}

/**
 * What is read as text, and the see-through pill it also lies on, over a panel: a wash of this much of a colour. It has
 * to be at 4.5 to 1 on that and on every surface.
 * @type {Record<string, [string, number]>}
 */
const WORDS = {
  '--color-text': ['--color-text', 0.08],
  '--color-text-muted': ['--color-text', 0.08],
  '--color-accent': ['--color-accent', 0.18],
  '--exp-income': ['--exp-income', 0.18],
  '--exp-expense': ['--exp-expense', 0.18],
  '--exp-investment': ['--exp-investment', 0.18],
  '--exp-success': ['--exp-success', 0.18],
  '--exp-warning': ['--exp-warning', 0.18],
  '--exp-danger': ['--exp-danger', 0.18],
}
const READABLE = 4.5
/** The surfaces nothing is written on: lines, and the empty part of a bar. */
const NOT_A_GROUND = ['--exp-page-line', '--color-border', '--exp-track']

/**
 * Why the dark theme cannot have a page of this colour, a line for each reason; empty when it can.
 * @param {string} page
 * @param {string} css `src/ui/theme.css`, for the words as they are now.
 * @returns {string[]}
 */
export function refusals(
  page,
  css,
) {
  /** @type {Record<string, string>} */
  let surfaces
  try {
    surfaces = darkSurfaces(page)
  } catch (error) {
    if (error instanceof RangeError) return [error.message]
    throw error
  }
  const [start, end] = blockOf(css, DARK_BY_THE_TOGGLE)
  const block = css.slice(start, end)
  /** @param {string} name */
  const colourOf = (name) => {
    const value = new RegExp(`\\n\\s*${name}:\\s*(#[0-9a-f]{6});`).exec(block)?.[1]
    if (!value) throw new Error(`${DARK_BY_THE_TOGGLE} does not set ${name} to a colour`)
    return value
  }
  const grounds = Object.entries(surfaces).filter(([name]) => !NOT_A_GROUND.includes(name))
  return Object.entries(WORDS).flatMap(([word, [wash, share]]) => {
    const ink = colourOf(word)
    const panel = channels(surfaces['--color-surface'])
    const pill = toHex(channels(colourOf(wash)).map((c, i) => Math.round(c * share + panel[i] * (1 - share))))
    const all = [...grounds, ['a pill on a panel', pill]]
    const [where, ground] = all.sort(([, a], [, b]) => contrast(ink, a) - contrast(ink, b))[0]
    const ratio = contrast(ink, ground)
    if (ratio >= READABLE) return []
    return [
      `${word} (${ink}) would be ${(Math.floor(ratio * 100) / 100).toFixed(2)} to 1 on ${where}, under ${READABLE}`,
    ]
  })
}

const DARK_BY_THE_SYSTEM = ":root:not([data-exp-theme='light'])"
const DARK_BY_THE_TOGGLE = "html[data-exp-theme='dark']"

const PUBLIC_DARK = '@media screen and (prefers-color-scheme: dark)'

/**
 * Each file that carries the page's colour or one that follows from it, and how it reads with `page`.
 * @param {string} page
 * @returns {Record<string, (text: string) => string>}
 */
export function places(page) {
  const surfaces = darkSurfaces(page)
  const meta = (html) => setOnce(html, /(<meta name="theme-color" content=")#[0-9a-f]{6}(")/, `$1${page}$2`)
  /** @param {string} html */
  const publicMeta = (html) =>
    setOnce(
      html,
      /(<meta name="theme-color" content=")#[0-9a-f]{6}(" media="\(prefers-color-scheme: dark\)")/,
      `$1${page}$2`,
    )
  return {
    'src/ui/theme.css': (css) => setIn(setIn(css, DARK_BY_THE_SYSTEM, surfaces), DARK_BY_THE_TOGGLE, surfaces),
    // What a browser paints its own bars in, and an installed app its first screen, before any style sheet is read.
    'index.html': meta,
    'public/manifest.webmanifest': (json) =>
      setOnce(
        setOnce(json, /("background_color": ")#[0-9a-f]{6}(")/, `$1${page}$2`),
        /("theme_color": ")#[0-9a-f]{6}(")/,
        `$1${page}$2`,
      ),
    // The message a start that fails shows, which has no style sheet to read.
    'src/boot/startGuard.ts': (ts) =>
      setOnce(ts, /(prefers-color-scheme:dark\)\{:host\{background:)#[0-9a-f]{6}(;)/, `$1${page}$2`),
    // The pages that open with no sign-in, which share no style sheet with the app.
    'public/pages/page.css': (css) => {
      const at = css.indexOf(PUBLIC_DARK)
      if (at < 0) throw new Error(`no ${PUBLIC_DARK}`)
      const dark = setOnce(css.slice(at), /(--bg: )#[0-9a-f]{6}(;)/, `$1${page}$2`)
      return css.slice(0, at) + setOnce(dark, /(--border: )#[0-9a-f]{6}(;)/, `$1${surfaces['--exp-page-line']}$2`)
    },
    'public/privacy.html': publicMeta,
    'public/terms.html': publicMeta,
    'public/support.html': publicMeta,
    // The iPhone app's launch screen, and what shows around the page while it loads or is pulled past its end.
    'ios/Keel/Assets.xcassets/Background.colorset/Contents.json': (json) => {
      const set = JSON.parse(json)
      const dark = set.colors.find((entry) => entry.appearances?.some((look) => look.value === 'dark'))
      const [red, green, blue] = [1, 3, 5].map((i) => `0x${page.slice(i, i + 2)}`)
      Object.assign(dark.color.components, { red, green, blue })
      return `${JSON.stringify(set, null, 2)}\n`
    },
    // The Goals lines are lifted against the panel, the harder of the two grounds to be seen on.
    'src/ui/tabs/goals/scenarioInk.ts': (ts) =>
      setOnce(ts, /(export const DARK_GROUND = ')#[0-9a-f]{6}(')/, `$1${surfaces['--exp-card']}$2`),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const page = process.argv[2]?.toLowerCase()
  if (!/^#[0-9a-f]{6}$/.test(page ?? '')) {
    console.error("usage: node scripts/dark-page.mjs '#rrggbb'")
    process.exit(2)
  }
  const reasons = refusals(page, await readFile(join(ROOT, 'src/ui/theme.css'), 'utf8'))
  if (reasons.length > 0) {
    console.error(`dark-page: ${page} is too light for the dark theme, so nothing was written.`)
    for (const reason of reasons) console.error(`  ${reason}`)
    console.error('Take a darker page, or first lighten those words in both dark blocks of src/ui/theme.css.')
    process.exit(1)
  }
  for (const [file, rewrite] of Object.entries(places(page))) {
    const path = join(ROOT, file)
    const before = await readFile(path, 'utf8')
    const after = rewrite(before)
    if (after !== before) await writeFile(path, after)
    console.log(`dark-page: ${file}${after === before ? ' (as it was)' : ''}`)
  }
  for (const [name, value] of Object.entries(darkSurfaces(page))) {
    console.log(`  ${name.padEnd(22)} ${value}  ${contrast(value, page).toFixed(2)} to 1 from the page`)
  }
  console.log(
    'Now run `npx vitest run src/ui scripts/darkPage.test.ts`: it names any other word or line that needs lifting.',
  )
}
