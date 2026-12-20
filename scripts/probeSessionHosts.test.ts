// @vitest-environment node
// scripts/probe-session-hosts.mjs: what it makes of a project's settings and of each answer a deployment can give. The
// Cloudflare API and the hosts are one local server, reached through a `fetch` that only changes the address.
import { spawnSync } from 'node:child_process'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main, sessionHostsOf } from './probe-session-hosts.mjs'
import { PUBLIC_PAGES } from './publicPageMarks.mjs'

const API_TOKEN = ['deploy', 'token', 'for', 'tests'].join('-')
const HOST = 'keel.example'
const REFUSED = { status: 401, headers: { 'www-authenticate': 'Keel-Session' } }

interface Reply {
  status: number
  headers?: Record<string, string>
  body?: string
}

let server: Server | undefined
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())))

const project = (
  value?: string,
  type = 'plain_text',
) => ({
  success: true,
  result: {
    subdomain: 'project.pages.dev',
    deployment_configs: { production: { env_vars: value === undefined ? {} : { SESSION_HOSTS: { type, value } } } },
  },
})

/** Cloudflare's answer with `production` as that part of the settings. */
const withProduction = (production: unknown) => ({
  success: true,
  result: { deployment_configs: { preview: { env_vars: {} }, production } },
})

const NOT_THERE = { status: 404 }

/** Each public page as it is once nothing on it is left open. */
const SETTLED: Record<string, Reply[]> = Object.fromEntries(
  PUBLIC_PAGES.map(({ path, heading }) => [path, [{ status: 200, body: `<h1>${heading}</h1><p>Settled.</p>` }]]),
)

/**
 * Runs the probe with the API answering `settings`, and the hosts answering the status question with `replies`, the
 * test sign-in with `devReplies` and the public pages with `pages`, in order, the last one repeated.
 */
async function probe(
  settings: unknown,
  replies: Reply[] = [REFUSED],
  projects = ['the-project'],
  devReplies: Reply[] = [NOT_THERE],
  pages: Record<string, Reply[]> = {},
) {
  const asked: Array<{ host: string; url: string; method: string; body: string; headers: IncomingMessage['headers'] }> =
    []
  const waited: number[] = []
  const left: Record<string, Reply[]> = {
    '/api/access/status': [...replies],
    '/api/auth/dev': [...devReplies],
    ...Object.fromEntries(Object.entries({ ...SETTLED, ...pages }).map(([path, queue]) => [path, [...queue]])),
  }
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void answer(req, res)
  })
  async function answer(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const host = String(req.headers['x-asked-host'])
    const url = req.url ?? ''
    let body = ''
    for await (const chunk of req) body += String(chunk)
    asked.push({ host, url, method: req.method ?? '', body, headers: req.headers })
    if (host === 'api.cloudflare.com') {
      if (typeof settings === 'number') return void res.writeHead(settings).end('SECRET-BODY')
      return void res.writeHead(200).end(typeof settings === 'string' ? settings : JSON.stringify(settings))
    }
    const queue = left[url]
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    res.writeHead(reply.status, reply.headers).end(reply.body ?? 'SECRET-BODY')
  }
  await new Promise<void>((ready) => server!.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  const lines: string[] = []
  const code = await main(projects, {
    env: { CLOUDFLARE_API_TOKEN: API_TOKEN, CLOUDFLARE_ACCOUNT_ID: 'account-for-test' },
    fetch: (
      input,
      init,
    ) => {
      const url = new URL(input)
      if (url.hostname === 'nobody.example') return Promise.reject(new TypeError(`fetch failed ${url.hostname}`))
      const headers = { ...(init?.headers as Record<string, string>), 'x-asked-host': url.hostname }
      expect(url.protocol).toBe('https:')
      return fetch(`http://127.0.0.1:${port}${url.pathname}`, { ...init, headers })
    },
    log: (line) => lines.push(line),
    wait: (ms) => {
      waited.push(ms)
      return Promise.resolve()
    },
  })
  return {
    code,
    output: lines.join('\n'),
    waited,
    /** The status question. */
    hosts: asked.filter((request) => request.url === '/api/access/status'),
    /** The test sign-in. */
    dev: asked.filter((request) => request.url === '/api/auth/dev'),
    /** The public pages. */
    pages: asked.filter((request) => request.url in SETTLED),
    api: asked.filter((request) => request.host === 'api.cloudflare.com'),
  }
}

describe('a project with no session host', () => {
  it.each([
    ['the variable unset, as production and staging have it', project()],
    ['the variable empty', project('')],
  ])('passes and asks nothing: %s', async (_, settings) => {
    const result = await probe(settings)

    expect(result.code).toBe(0)
    expect(result.hosts).toEqual([])
    expect(result.output).toBe('the-project: no session host is set, so there is nothing to ask.')
  })
})

describe('a session host', () => {
  it('passes when it refuses a made-up session with the mark of one that is not known', async () => {
    const result = await probe(project(HOST))

    expect(result.code).toBe(0)
    expect(result.output.split('\n')).toEqual([
      'the-project, session host 1 of 1: a made-up session was refused (401).',
      'the-project, session host 1 of 1: the test sign-in is not there (404).',
      'the-project, session host 1 of 1: /privacy is open and has no mark left.',
      'the-project, session host 1 of 1: /terms is open and has no mark left.',
      'the-project, session host 1 of 1: /support is open and has no mark left.',
    ])
    expect(result.waited).toEqual([])
  })

  it('is asked once, for its status, with a cookie made up for the occasion and nothing else', async () => {
    const first = await probe(project(HOST))
    await new Promise<void>((done) => server!.close(() => done()))
    const second = await probe(project(HOST))

    expect(first.hosts).toHaveLength(1)
    expect(first.hosts[0]?.url).toBe('/api/access/status')
    expect(first.hosts[0]?.headers.cookie).toMatch(/^__Host-keel_session=[A-Za-z0-9_-]{43}$/)
    expect(first.hosts[0]?.headers.cookie).not.toBe(second.hosts[0]?.headers.cookie)
    expect(first.hosts[0]?.headers.authorization).toBeUndefined()
    expect(first.api[0]?.headers.cookie).toBeUndefined()
  })

  it.each([
    ['believes a made-up session', { status: 200 }, 'answered 200: a made-up session was believed'],
    ['is refused by some other check', { status: 401 }, 'answered 401 without the mark'],
    [
      'is told the session ended, which a made-up one never did',
      { status: 401, headers: { 'www-authenticate': 'Keel-Session-Ended' } },
      'answered 401 without the mark',
    ],
    ['is sent elsewhere, as Cloudflare Access does', { status: 302, headers: { location: '/login' } }, 'answered 302'],
    ['has no such route', { status: 404 }, 'answered 404, expected 401'],
    ['has no tables or settings', { status: 500 }, 'answered 500, expected 401'],
  ])('fails when the person %s', async (_, reply: Reply, problem) => {
    const result = await probe(project(HOST), [reply])

    expect(result.code).toBe(1)
    expect(result.output).toContain('::error::the-project, session host 1 of 1')
    expect(result.output).toContain(problem)
  })

  it.each([
    ['the unmarked 401 of Cloudflare Access', { status: 401 }],
    ['a redirect to a sign-in page', { status: 302, headers: { location: '/login' } }],
    ['no such route', { status: 404 }],
    ['a refusal', { status: 403 }],
    ['an error', { status: 530 }],
  ])('passes when the version before this deploy answers first: %s', async (_, reply: Reply) => {
    const result = await probe(project(HOST), [reply, reply, REFUSED])

    expect(result.code).toBe(0)
    expect(result.hosts).toHaveLength(3)
    expect(result.output).not.toContain('::error::')
  })

  it('that stays wrong is asked five times over 30 seconds, and the last answer is the one named', async () => {
    const result = await probe(project(HOST), [
      { status: 404 },
      { status: 404 },
      { status: 404 },
      { status: 404 },
      { status: 403 },
    ])

    expect(result.code).toBe(1)
    expect(result.hosts).toHaveLength(5)
    expect(result.waited.reduce((sum, ms) => sum + ms, 0)).toBe(30_000)
    expect(result.output).toContain('session host 1 of 1 answered 403, expected 401.')
  })

  it('that believes a made-up session fails at once: a right answer after it is never heard', async () => {
    const result = await probe(project(HOST), [{ status: 200 }, REFUSED])

    expect(result.code).toBe(1)
    expect(result.hosts).toHaveLength(1)
    expect(result.waited).toEqual([])
  })

  it('that does not answer fails', async () => {
    const result = await probe(project('nobody.example'))

    expect(result.code).toBe(1)
    expect(result.output).toContain('session host 1 of 1 did not answer.')
    expect(result.output).toContain('session host 1 of 1 did not answer for the test sign-in.')
    for (const { path } of PUBLIC_PAGES) expect(result.output).toContain(`1 of 1 did not answer for ${path}.`)
  })

  it('wrong among others fails the run, and the others are still asked', async () => {
    const result = await probe(
      project(` ${HOST.toUpperCase()} , two.keel.example`),
      [{ status: 200 }, REFUSED],
      ['a', 'b'],
    )

    expect(result.code).toBe(1)
    expect(result.hosts.map((request) => request.host)).toEqual([HOST, 'two.keel.example', HOST, 'two.keel.example'])
    expect(result.output).toContain('a, session host 2 of 2: a made-up session was refused')
  })
})

describe('the test sign-in on a session host', () => {
  const asking = (...devReplies: Reply[]) => probe(project(HOST), [REFUSED], ['the-project'], devReplies)

  it('is asked for with a body that signs nobody in, and no cookie or token', async () => {
    const { dev } = await asking(NOT_THERE)

    expect(dev).toHaveLength(1)
    expect(dev[0]).toMatchObject({ method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
    expect(dev[0]?.headers.cookie).toBeUndefined()
    expect(dev[0]?.headers.authorization).toBeUndefined()
  })

  it.each([200, 201])('fails at once on a %i, though a 404 would follow', async (status) => {
    const result = await asking({ status }, NOT_THERE)

    expect(result.code).toBe(1)
    expect(result.dev).toHaveLength(1)
    expect(result.waited).toEqual([])
    expect(result.output).toContain(`::error::the-project, session host 1 of 1 answered ${status} for the test sign-in`)
  })

  it('fails on the 400 the route gives an empty body, so a route that is there is found', async () => {
    const result = await asking({ status: 400 })

    expect(result.code).toBe(1)
    expect(result.dev).toHaveLength(5)
    expect(result.output).toContain('answered 400 for the test sign-in, expected 404.')
  })

  it('wrong at first and a 404 later passes', async () => {
    const result = await asking({ status: 503 }, { status: 401 }, NOT_THERE)

    expect(result.code).toBe(0)
    expect(result.dev).toHaveLength(3)
  })

  it('is asked for even when the made-up session was not refused', async () => {
    const result = await probe(project(HOST), [{ status: 200 }])

    expect(result.dev).toHaveLength(1)
  })
})

describe('the public pages of a session host', () => {
  const asking = (pages: Record<string, Reply[]>) =>
    probe(project(HOST), [REFUSED], ['the-project'], [NOT_THERE], pages)
  const page = (
    path: string,
    body: string,
  ): Reply => ({ status: 200, body: `${SETTLED[path][0].body}${body}` })

  it.each([
    ['the app in its place, which has no mark', { status: 200, body: '<div id="root"></div>' }, 'is not its own'],
    ['no page', { status: 404 }, 'answered 404 for /terms, expected 200'],
  ])('fail a staging host as well that answers /terms with %s', async (_, reply: Reply, problem) => {
    const result = await probe(project(HOST), [REFUSED], ['live', '--staging', 'stg'], [NOT_THERE], {
      '/terms': [reply],
    })

    expect(result.code).toBe(1)
    expect(result.output).toMatch(new RegExp(`::error::stg, session host 1 of 1 .*${problem}`))
  })

  it('with a mark are a warning on staging, at once, and a failure on the others', async () => {
    const marked = { '/terms': [page('/terms', '<mark>[To fill in: who]</mark>')] }
    const staging = await probe(project(HOST), [REFUSED], ['--staging', 'stg'], [NOT_THERE], marked)

    expect(staging.code).toBe(0)
    expect(staging.waited).toEqual([])
    expect(staging.output.match(/::.*/g)).toEqual([
      '::warning::stg, session host 1 of 1 answered for /terms with a page that still has 1 mark of something not settled or not built.',
    ])

    await new Promise<void>((done) => server!.close(() => done()))
    const both = await probe(project(HOST), [REFUSED], ['live', '--staging', 'stg'], [NOT_THERE], marked)
    expect(both.code).toBe(1)
    expect(both.output.match(/::error::\w+/g)).toEqual(['::error::live'])
  })

  it('with a mark on staging never turn a session that was believed there into a warning', async () => {
    const marked = { '/terms': [page('/terms', '<mark>[To fill in: who]</mark>')] }
    const result = await probe(project(HOST), [{ status: 200 }], ['--staging', 'stg'], [NOT_THERE], marked)

    expect(result.code).toBe(1)
    expect(result.output.match(/::error::.*/g)).toEqual([
      '::error::stg, session host 1 of 1 answered 200: a made-up session was believed.',
    ])
  })

  it.each(PUBLIC_PAGES.map(({ path }) => path))('fail the run when %s alone has a mark left', async (path) => {
    const result = await asking({ [path]: [page(path, '<mark>[To fill in: who]</mark><mark>[Not true yet]</mark>')] })

    expect(result.code).toBe(1)
    expect(result.output.match(/::error::.*/g)).toEqual([
      `::error::the-project, session host 1 of 1 answered for ${path} with a page that still has 2 marks of something not settled or not built.`,
    ])
    expect(result.pages).toHaveLength(5 + PUBLIC_PAGES.length - 1)
  })

  it('are read by someone who is not signed in', async () => {
    const { pages } = await asking({})

    expect(pages.map(({ method, url }) => `${method} ${url}`)).toEqual(PUBLIC_PAGES.map(({ path }) => `GET ${path}`))
    for (const { headers } of pages) expect([headers.cookie, headers.authorization]).toEqual([undefined, undefined])
  })

  it.each([
    ['the app in its place, which has no mark', { status: 200, body: '<div id="root"></div>' }, 'is not its own.'],
    ['another of the pages', SETTLED['/support'][0], 'is not its own.'],
    ['the sign-in of Cloudflare Access', { status: 302, headers: { location: '/login' } }, 'answered 302 for /terms'],
    ['no page', { status: 404 }, 'answered 404 for /terms, expected 200'],
  ])('fail when /terms answers with %s', async (_, reply: Reply, problem) => {
    const result = await asking({ '/terms': [reply] })

    expect(result.code).toBe(1)
    expect(result.output).toContain(problem)
  })

  it('pass when only the version before this deploy had the mark', async () => {
    const result = await asking({ '/privacy': [page('/privacy', '<mark>[To fill in]</mark>'), SETTLED['/privacy'][0]] })

    expect(result.code).toBe(0)
    expect(result.waited).toEqual([2_000])
  })
})

it('asks Cloudflare’s API again after an error, and not after a refusal', async () => {
  expect((await probe(503)).api).toHaveLength(5)
  await new Promise<void>((done) => server!.close(() => done()))
  expect((await probe(403)).api).toHaveLength(1)
})

describe('settings that cannot be read', () => {
  it.each([
    ['the API refuses', 403, 'Cloudflare answered 403'],
    ['the API sends something else', '<html>keel.example</html>', 'Cloudflare sent no project'],
    ['the API says it failed, with a project', { ...project(), success: false }, 'Cloudflare sent no project'],
    ['the answer has no settings', { success: true, result: { subdomain: 'x' } }, 'lacks the project’s production'],
    ['the answer is an empty list', { success: true, result: [] }, 'lacks the project’s production'],
    ['the answer has the previews’ settings alone', withProduction(undefined), 'lacks the project’s production'],
    ['the production part is empty', withProduction({}), 'lacks the project’s production'],
    ['the production part has no variables', withProduction({ env_vars: null }), 'lacks the project’s production'],
    [
      'the variable has no value',
      withProduction({ env_vars: { SESSION_HOSTS: { type: 'plain_text' } } }),
      'lacks the value',
    ],
    ['the variable is a secret', project('', 'secret_text'), 'not a plain variable'],
    ['an entry is not a public hostname', project('https://keel.example'), '1 of the entries'],
    ['a deployed project lists localhost', project('localhost'), '1 of the entries'],
  ])('fail, rather than pass for having nothing to ask: %s', async (_, settings, problem) => {
    const result = await probe(settings)

    expect(result.code).toBe(1)
    expect(result.output).toContain(problem)
  })

  it('reads the hosts as the app does', () => {
    expect(sessionHostsOf(project(' One.example,, two.example ,three.example:443').result)).toEqual({
      hosts: ['one.example', 'two.example'],
      unusable: 1,
    })
  })
})

describe('the log, which is public', () => {
  it('never holds a hostname, the token, the cookie or what was answered', async () => {
    const cases: Array<[unknown, Reply[]]> = [
      [project(HOST), [REFUSED]],
      [project(HOST), [{ status: 200 }]],
      [project('nobody.example'), [REFUSED]],
      [project(`https://${HOST}`), [REFUSED]],
      [403, [REFUSED]],
      ['<html>keel.example</html>', [REFUSED]],
    ]
    for (const [settings, replies] of cases) {
      const { output, hosts } = await probe(settings, replies)
      const cookie = String(hosts[0]?.headers.cookie ?? 'no-cookie-sent')
        .split('=')
        .at(-1) as string
      for (const secret of [HOST, 'nobody.example', 'html', API_TOKEN, cookie, 'SECRET-BODY']) {
        expect(output).not.toContain(secret)
      }
      await new Promise<void>((done) => server!.close(() => done()))
    }
  })
})

it.each([
  ['no staging project after the word', ['live', '--staging']],
  ['two', ['live', '--staging', 'a', 'b']],
  ['a word it does not know', ['live', '--stagin', 'stg']],
])('fails on %s, and asks nothing', async (_, argv) => {
  const result = await probe(project(HOST), [REFUSED], argv)

  expect(result.code).toBe(1)
  expect(result.output).toContain('Usage')
  expect(result.api).toEqual([])
})

it('fails when run with no project, so a mistyped step cannot pass', () => {
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'probe-session-hosts.mjs')], { encoding: 'utf8' })

  expect(run.status).toBe(1)
  expect(run.stdout).toContain('Usage')
})
