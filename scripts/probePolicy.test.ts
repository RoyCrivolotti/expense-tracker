// @vitest-environment node
// scripts/probe-policy.mjs: what it makes of each page a deployment can answer with.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from './probe-policy.mjs'

const SCRIPT = 'start("this build")'
const hashOf = (script: string) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`
const POLICY =
  /Content-Security-Policy: (.*)/
    .exec(readFileSync(join(import.meta.dirname, '..', 'public/_headers'), 'utf8'))?.[1]
    ?.replace("'{start-guard}'", hashOf(SCRIPT)) ?? ''
const page = (
  policy: string | null,
  script = SCRIPT,
  status = 200,
) =>
  new Response(`<script>${script}</script>SECRET-BODY`, {
    status,
    headers: policy === null ? {} : { 'content-security-policy': policy },
  })

/** Runs it with the deployment giving `answers` in order, the last one repeated; null is no answer. */
async function probe(...answers: (Response | null)[]) {
  const asked: string[] = []
  const lines: string[] = []
  let waited = 0
  const code = await main(['the project', 'https://host.example'], {
    fetch: (input) => {
      const answer = answers[Math.min(asked.length, answers.length - 1)]
      asked.push((input as URL).href)
      return answer ? Promise.resolve(answer.clone()) : Promise.reject(new TypeError('fetch failed host.example'))
    },
    log: (line) => lines.push(line),
    wait: (ms) => Promise.resolve((waited += ms)),
  })
  return { code, asked, waited, output: lines.join('\n') }
}

describe('probe-policy.mjs', () => {
  it('passes when the page comes with the policy and the hash of its own script, asking once', async () => {
    const result = await probe(page(POLICY))

    expect(result).toMatchObject({ code: 0, asked: ['https://host.example/'], waited: 0 })
    expect(result.output).toBe('the project: the page comes with its Content-Security-Policy.')
  })

  it.each([
    ['has no policy', page(null), 'there is no Content-Security-Policy'],
    ['has a looser one', page(POLICY.replace("connect-src 'self'", 'connect-src *')), 'connect-src allows *'],
    ['has part of one', page(POLICY.slice(0, 120)), 'frame-ancestors is missing'],
    ['names the script of another build', page(POLICY, 'start("another")'), "script-src allows 'sha256-"],
    ['has no script of its own', new Response('', { headers: { 'content-security-policy': POLICY } }), 'start guard'],
    ['is a sign-in page elsewhere', page(null, SCRIPT, 302), 'it answered 302'],
    ['does not come', null, 'it did not answer'],
  ])('fails when the page %s, after asking for about 30 seconds', async (_, answer, problem) => {
    const result = await probe(answer)

    expect(result).toMatchObject({ code: 1, waited: 30_000 })
    expect(result.asked).toHaveLength(5)
    expect(result.output).toContain('::error::the project')
    expect(result.output).toContain(problem)
    expect(result.output).not.toMatch(/SECRET-BODY|host\.example/)
  })

  it('passes when the version before this deploy answers first', async () => {
    expect(await probe(page(null), null, page(POLICY))).toMatchObject({ code: 0, waited: 6_000 })
  })

  it('run without an address says how to, and fails', () => {
    const run = spawnSync(process.execPath, [join(import.meta.dirname, 'probe-policy.mjs')], { encoding: 'utf8' })

    expect(run.status).toBe(1)
    expect(run.stdout).toContain('Usage')
  })
})
