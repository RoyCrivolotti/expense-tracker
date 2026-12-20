// @vitest-environment node
// What `npm run verify` refuses in a build's Content-Security-Policy and in its pages. The build here is a small one with
// the real `public/_headers`, so loosening that file fails these too.
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { problemsOfPolicy } from './contentPolicyGuard.mjs'

const ROOT = join(import.meta.dirname, '..')
const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const GUARD = 'say("<style>not markup</style>")'
const HASH = `'sha256-${createHash('sha256').update(GUARD).digest('base64')}'`
const HEADERS = readFileSync(join(ROOT, 'public/_headers'), 'utf8').replace("'{start-guard}'", HASH)
const PAGE = `<!doctype html><html><head><!-- <style> -->
<script>${GUARD}</script><link rel="stylesheet" href="/assets/a.css"></head>
<body><div id="root"></div><script type="module" crossorigin src="/assets/a.js"></script></body></html>`

function build(changes: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'content-policy-'))
  made.push(dir)
  const files = { _headers: HEADERS, 'index.html': PAGE, 'assets/a.js': 'start()', 'assets/a.css': 'p{}', ...changes }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

const withPolicy = (
  from: string | RegExp,
  to: string,
) => {
  const headers = HEADERS.replace(from, to)
  expect(headers).not.toBe(HEADERS)
  return problemsOfPolicy(build({ _headers: headers }))
}

describe('problemsOfPolicy', () => {
  it('has nothing to say of the policy in public/_headers with the hash of the page’s own script', () => {
    expect(problemsOfPolicy(build())).toEqual([])
  })

  it.each([
    ["script-src 'self'", "script-src 'self' 'unsafe-inline'", "script-src allows 'unsafe-inline', which it must not"],
    ["script-src 'self'", "script-src 'self' 'unsafe-eval'", "script-src allows 'unsafe-eval', which it must not"],
    ["script-src 'self'", "script-src 'self' blob:", 'script-src allows blob:, which it must not'],
    ["style-src 'self'", "style-src 'self' 'unsafe-inline'", "style-src allows 'unsafe-inline', which it must not"],
    ["img-src 'self'", "img-src 'self' data:", 'img-src allows data:, which it must not'],
    ["connect-src 'self'", 'connect-src *', 'connect-src allows *, which it must not'],
    ["connect-src 'self'", "connect-src 'self' https://other.example", 'connect-src allows https://other.example'],
    ["default-src 'none'", "default-src 'self'", "default-src allows 'self', which it must not"],
    ["; base-uri 'none'", '', 'base-uri is missing'],
    ["base-uri 'none'", "base-uri 'none'; frame-src https:", 'frame-src is not a directive the policy has'],
    ["base-uri 'none'", "script-src-elem *; base-uri 'none'", 'script-src-elem is not a directive the policy has'],
    ["default-src 'none'", "script-src *; default-src 'none'", 'script-src is set twice'],
    ["font-src 'self'", "font-src 'none'", "font-src does not allow 'self', which the app needs"],
    ['Content-Security-Policy:', 'Content-Security-Policy-Report-Only:', 'the policy is not enforced'],
    [/ {2}Content-Security-Policy:.*\n/, '', '_headers must set one Content-Security-Policy, for /*; it has 0'],
    [/$/, '/old/*\n  ! Content-Security-Policy\n', '_headers must set one Content-Security-Policy, for /*; it has 2'],
  ])('refuses %s changed to %s', (from, to, said) => {
    expect(withPolicy(from, to).join('\n')).toContain(said)
  })

  it('refuses a line longer than Pages reads', () => {
    expect(withPolicy("default-src 'none'", `${' '.repeat(2000)}default-src 'none'`).join()).toContain('Pages drops')
  })

  it('refuses a script the policy does not name: another one, or the guard changed after its hash was taken', () => {
    const problems = (page: string) => problemsOfPolicy(build({ 'index.html': page })).join('\n')
    expect(problems(PAGE.replace('<body>', '<body><script>more()</script>'))).toContain('2 scripts written in it')
    expect(problems(PAGE.replace('<body>', '<body><script type="module">more()</script>'))).toContain('2 scripts')
    expect(problems(PAGE.replace('say(', 'tell('))).toContain('which it must not')
    expect(problems(PAGE.replace(`<script>${GUARD}</script>`, ''))).toContain('0 scripts written in it')
    expect(problemsOfPolicy(build({ 'old.html': '<script>a()</script>' })).join()).toContain('it may have none')
  })

  it.each([
    ['<style>p{}</style>', 'has a <style>'],
    ['<p style="color:red">', 'has a style attribute'],
    ['<p onclick="go()">', 'has a handler in an attribute'],
    ['<script src="https://other.example/a.js"></script>', 'loads from somewhere other than the app'],
    ['<link href="//other.example/a.css">', 'loads from somewhere other than the app'],
    ['<a href="javascript:go()">', 'loads from somewhere other than the app'],
  ])('refuses %s in a page', (tag, said) => {
    expect(problemsOfPolicy(build({ 'index.html': PAGE.replace('<body>', `<body>${tag}`) })).join()).toContain(said)
  })

  it('lets a page link to another site, since going there is a choice of the person', () => {
    const page = '<a class="out" href="https://other.example/">There</a>'
    expect(problemsOfPolicy(build({ 'help.html': page }))).toEqual([])
  })

  it.each([
    ['assets/a.js', 'x=eval("1")', 'makes code out of text'],
    ['assets/a.js', 'x=new Function("1")', 'makes code out of text'],
    ['assets/a.js', 'x="data:image/png;base64,AA"', 'has a picture or a font in a data: address'],
    ['assets/a.js', 'p.setAttribute("style","color:red")', 'sets a style attribute as text'],
    ['assets/a.css', 'p{background:url(data:image/png;base64,AA)}', 'has a picture or a font in a data: address'],
    ['assets/a.css', 'p{background:url(https://other.example/a.png)}', 'loads from somewhere other than the app'],
  ])('refuses in %s: %s', (file, text, said) => {
    expect(problemsOfPolicy(build({ [file]: text }))).toEqual([expect.stringContaining(said)])
  })

  it('says to build first when there is no build', () => {
    expect(problemsOfPolicy(join(tmpdir(), 'no-such-build')).join()).toContain('run the build first')
  })
})

describe('check-content-policy.mjs', () => {
  const CHECK = join(import.meta.dirname, 'check-content-policy.mjs')

  it('passes the build that fits, and fails the one that does not, with where to read about it', () => {
    expect(execFileSync(process.execPath, [CHECK, build()], { encoding: 'utf8' })).toContain('content policy check OK')
    const refused = spawnSync(process.execPath, [CHECK, build({ 'assets/a.js': 'eval("1")' })], { encoding: 'utf8' })
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain('docs/CONTENT-POLICY.md')
  })
})
