/**
 * Reads a build and says what is wrong with its Content-Security-Policy, or with a page that would break under it. No
 * browser is needed, so it can sit in `npm run verify`; `verify-content-policy.mjs` shows that browsers do what it says.
 *
 * The policy is compared with `EXPECTED` and not judged: a directive that is missing, added or allows one thing more
 * fails, whether or not it looks harmless. Changing the policy means changing both, with docs/CONTENT-POLICY.md.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** What each directive allows. `{script}` stands for the hash of the one script written in `index.html`. */
export const EXPECTED = {
  'default-src': ["'none'"],
  'script-src': ["'self'", '{script}'],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'blob:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'manifest-src': ["'self'"],
  'worker-src': ["'self'"],
  'form-action': ["'none'"],
  'base-uri': ["'none'"],
  'frame-ancestors': ["'none'"],
}

/** Cloudflare Pages drops a line of `_headers` longer than this, and the policy with it. */
const LONGEST_LINE = 2000
const POLICY = /^\s*(content-security-policy(?:-report-only)?)\s*:\s*(.*)$/i

const hashOf = (script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`

/** The headers each path of `_headers` is given, as [path, lines]. */
function rulesOf(headers) {
  const rules = []
  for (const line of headers.split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    if (/^\s/.test(line)) rules.at(-1)?.[1].push(line)
    else rules.push([line.trim(), []])
  }
  return rules
}

function problemsOfHeader(
  headers,
  scriptHash,
) {
  const found = rulesOf(headers).flatMap(([path, lines]) =>
    lines.filter((line) => /content-security-policy/i.test(line)).map((line) => ({ path, line })),
  )
  // A second one under another path would be joined to the first on Pages, or take its place with `! `.
  if (found.length !== 1 || found[0].path !== '/*')
    return [`_headers must set one Content-Security-Policy, for /*; it has ${found.length}`]
  const { line } = found[0]
  const [, name, policy] = POLICY.exec(line) ?? []
  if (name?.toLowerCase() !== 'content-security-policy')
    return [`the policy is not enforced: ${line.trim().split(':')[0]}`]
  const problems = []
  if (line.length > LONGEST_LINE)
    problems.push(`the policy's line is ${line.length} characters, and Pages drops one past ${LONGEST_LINE}`)
  return [...problems, ...problemsOfText(policy, scriptHash)]
}

/** What a policy allows beyond `EXPECTED`, and what it lacks of it. */
function problemsOfText(
  policy,
  scriptHash,
) {
  const problems = []
  const seen = new Set()
  for (const part of policy.split(';')) {
    const [directive, ...allowed] = part.trim().split(/\s+/)
    if (!directive) continue
    // A browser reads the first of two and ignores the second.
    if (seen.has(directive)) problems.push(`${directive} is set twice`)
    seen.add(directive)
    const expected = EXPECTED[directive]?.map((source) => (source === '{script}' ? scriptHash : source))
    if (!expected) {
      problems.push(`${directive} is not a directive the policy has`)
      continue
    }
    for (const source of allowed)
      if (!expected.includes(source)) problems.push(`${directive} allows ${source}, which it must not`)
    for (const source of expected)
      if (!allowed.includes(source)) problems.push(`${directive} does not allow ${source}, which the app needs`)
  }
  for (const directive of Object.keys(EXPECTED)) if (!seen.has(directive)) problems.push(`${directive} is missing`)
  return problems
}

const LOADED_FROM_ELSEWHERE = /\s(?:src|href)\s*=\s*["']?\s*(?:https?:|\/\/|data:|javascript:)/i

/** What the policy would stop in a page, beside the one script it names. */
function problemsOfPage(
  name,
  html,
) {
  const problems = []
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  const inline = scripts.filter(([, attributes]) => !/\ssrc\s*=/i.test(attributes))
  if (name === 'index.html' ? inline.length !== 1 : inline.length > 0)
    problems.push(
      `${name} has ${inline.length} scripts written in it; ${name === 'index.html' ? 'only the start guard may be' : 'it may have none'}`,
    )
  // What is left is markup: the guard's own text has tags in it.
  const markup = html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, '$1$2')
  if (/<style\b/i.test(markup)) problems.push(`${name} has a <style>, which the policy stops`)
  for (const [tag] of markup.matchAll(/<[a-z][^>]*>/gi)) {
    if (/\sstyle\s*=/i.test(tag)) problems.push(`${name} has a style attribute, which the policy stops: ${tag}`)
    if (/\son[a-z]+\s*=/i.test(tag))
      problems.push(`${name} has a handler in an attribute, which the policy stops: ${tag}`)
    // A link to another site is a way out that the person takes, which no policy stops; only a script in one is refused.
    const refused = /^<a\s/i.test(tag) ? /\shref\s*=\s*["']?\s*(?:data:|javascript:)/i : LOADED_FROM_ELSEWHERE
    if (refused.test(tag)) problems.push(`${name} loads from somewhere other than the app: ${tag}`)
  }
  return problems
}

/** What the app's own files would be stopped from doing, as far as their text shows it. */
const STOPPED = [
  [/\beval\(|\bnew Function\b/, 'makes code out of text'],
  [/["'`(]data:(?:image|font)\//, 'has a picture or a font in a data: address'],
  [/url\(\s*["']?(?:https?:)?\/\//, 'loads from somewhere other than the app'],
  [/setAttribute\(\s*["'`]style["'`]/, 'sets a style attribute as text'],
]

/** The script written in the app's page. */
const guardIn = (html) => /<script>([\s\S]*?)<\/script>/.exec(html)?.[1]

/**
 * The problems with the page a site answered with: `policy` is its Content-Security-Policy header, null for none, which
 * is held to the script of that same page, whichever version it is.
 */
export function problemsOfAnswer(
  policy,
  html,
) {
  if (policy === null) return ['there is no Content-Security-Policy']
  const script = guardIn(html)
  return script === undefined ? ['the page has no start guard'] : problemsOfText(policy, hashOf(script))
}

/** The problems with a build's policy, one sentence each. Empty when it is the one expected and the pages fit it. */
export function problemsOfPolicy(dist) {
  for (const file of ['_headers', 'index.html'])
    if (!existsSync(join(dist, file))) return [`${join(dist, file)} does not exist; run the build first`]
  const index = readFileSync(join(dist, 'index.html'), 'utf8')
  const script = guardIn(index)
  const pages = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.html'))
  const files = readdirSync(dist, { recursive: true }).filter((file) => /\.(js|css)$/.test(file))
  return [
    ...problemsOfHeader(readFileSync(join(dist, '_headers'), 'utf8'), script === undefined ? null : hashOf(script)),
    ...pages.flatMap((page) => problemsOfPage(page, readFileSync(join(dist, page), 'utf8'))),
    ...files.flatMap((file) => {
      const text = readFileSync(join(dist, file), 'utf8')
      return STOPPED.filter(([pattern]) => pattern.test(text)).map(
        ([, what]) => `${file} ${what}, which the policy stops`,
      )
    }),
  ]
}
