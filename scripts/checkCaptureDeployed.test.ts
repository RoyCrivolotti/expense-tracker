// @vitest-environment node
// scripts/check-capture-deployed.mjs against a fake Cloudflare API shaped like the real one. Nothing reaches the network.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { main } from './check-capture-deployed.mjs'

const SHIPPED = 'a'.repeat(40)
const OLDER = 'b'.repeat(40)
const ACCOUNT = 'account-for-test'
const STAGING = 'expense-capture-stg'
const PROD = 'expense-capture'
const DATABASES = [
  { name: 'roy-expenses-dev', uuid: 'id-of-the-staging-database' },
  { name: 'roy-expenses', uuid: 'id-of-the-production-database' },
]

interface Share {
  version_id: string
  percentage: number
}

interface Binding {
  name: string
  type: string
  id?: string
  database_id?: string
}

interface FakeWorker {
  /** Newest first, as Cloudflare lists them. */
  deployments: { versions: Share[] }[]
  /** Version id to the message it was uploaded with, or null for a version with none. */
  messages: Record<string, string | null>
  /** What each version is bound to; when left out, what this Worker should have. */
  bindings?: Binding[]
}

const running = (commit: string | null): FakeWorker => ({
  deployments: [{ versions: [{ version_id: 'version-1', percentage: 100 }] }],
  messages: { 'version-1': commit },
})

/** As Cloudflare lists a version's bindings: a D1 binding carries its id twice, a secret carries no value. */
const database = (id: string): Binding => ({ name: 'DB', type: 'd1', id, database_id: id })
const secret = (name: string): Binding => ({ name, type: 'secret_text' })
const idFor = (worker: string) => DATABASES[worker === STAGING ? 0 : 1].uuid
const boundAsItShouldBe = (worker: string) => [
  secret('CAPTURE_REPLAY_SECRET'),
  database(idFor(worker)),
  secret('OWNER_EMAIL'),
]

const ok = (result: unknown) => new Response(JSON.stringify({ success: true, errors: [], result }))

const refused = (
  status: number,
  code: number,
  message: string,
) => new Response(JSON.stringify({ success: false, errors: [{ code, message }], result: null }), { status })

const missing = () => refused(404, 10007, 'This Worker does not exist on your account.')

function answer(
  name: string,
  worker: FakeWorker,
  resource: string,
): Response {
  if (resource === 'deployments') return ok({ deployments: worker.deployments })
  const id = resource.replace('versions/', '')
  const message = worker.messages[id]
  if (message === undefined) return refused(404, 10007, 'No such version')
  const annotations = { 'workers/triggered_by': 'version_upload', ...(message && { 'workers/message': message }) }
  return ok({ id, annotations, resources: { bindings: worker.bindings ?? boundAsItShouldBe(name) } })
}

function fakeApi(
  workers: Record<string, FakeWorker | (() => Response)>,
  databases: () => Response = () => ok(DATABASES),
) {
  const respond = (url: string): Response => {
    if (url.includes(`/accounts/${ACCOUNT}/d1/database?`)) return databases()
    const match = new RegExp(`/accounts/${ACCOUNT}/workers/scripts/([^/]+)/(.+)$`).exec(url)
    const worker = workers[match?.[1] ?? '']
    if (!worker) return missing()
    return typeof worker === 'function' ? worker() : answer(match![1], worker, match![2])
  }
  // The executor turns a throw from `respond` into a rejection, as fetch does when the request never arrives.
  const fetchFake = vi.fn((url: string, _init: RequestInit) => new Promise<Response>((done) => done(respond(url))))
  vi.stubGlobal('fetch', fetchFake)
  return fetchFake
}

/** A clock that only moves when the check sleeps, so waiting costs the test nothing. */
function virtualClock() {
  let time = 0
  const naps: number[] = []
  return {
    naps,
    timing: {
      now: () => time,
      sleep: (ms: number) => {
        naps.push(ms)
        time += ms
        return Promise.resolve()
      },
    },
  }
}

const STILL = ' (gave up after 120 s)'

async function check(
  env: Record<string, string> = { GITHUB_SHA: SHIPPED },
  clock = virtualClock(),
) {
  const lines: string[] = []
  const code = await main({
    timing: clock.timing,
    env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, ...env },
    token: () => 'not-a-token',
    git: () => SHIPPED,
    log: (line: string) => lines.push(line),
  })
  return { code, lines, errors: lines.filter((line) => line.startsWith('::error::')) }
}

afterEach(() => vi.unstubAllGlobals())

describe('check-capture-deployed.mjs', () => {
  it('passes when both Workers run the shipped commit', async () => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED) })

    const result = await check()

    expect(result.code).toBe(0)
    expect(result.lines).toEqual([`${STAGING}: running ${SHIPPED}`, `${PROD}: running ${SHIPPED}`])
  })

  it('only reads, with the token and a time limit', async () => {
    const fetchFake = fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED) })

    await check()

    const base = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}`
    expect(fetchFake.mock.calls.map(([url]) => url)).toEqual([
      `${base}/workers/scripts/${STAGING}/deployments`,
      `${base}/workers/scripts/${STAGING}/versions/version-1`,
      `${base}/d1/database?name=roy-expenses-dev&per_page=100`,
      `${base}/workers/scripts/${PROD}/deployments`,
      `${base}/workers/scripts/${PROD}/versions/version-1`,
      `${base}/d1/database?name=roy-expenses&per_page=100`,
    ])
    for (const [, init] of fetchFake.mock.calls) {
      expect(init.method).toBeUndefined()
      expect(init.headers).toMatchObject({ Authorization: 'Bearer not-a-token' })
      expect(init.signal).toBeInstanceOf(AbortSignal)
    }
  })

  it('compares with HEAD when run by hand', async () => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED) })

    expect((await check({})).code).toBe(0)
  })

  it.each([STAGING, PROD])('fails when %s is behind, naming both commits', async (behind) => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED), [behind]: running(OLDER) })

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors).toEqual([`::error::${behind} is running a version of ${OLDER}, not ${SHIPPED}${STILL}`])
  })

  describe('waiting for the upload to show', () => {
    /** Production answers with these in turn, one per read of its deployment list; staging is always right. */
    function fakeSequence(steps: (FakeWorker | 'network error')[]) {
      let current: FakeWorker | 'network error' = steps[0]
      let index = 0
      const fetchFake = vi.fn(
        (url: string, _init: RequestInit) =>
          new Promise<Response>((done, fail) => {
            if (url.includes('/d1/database?')) return done(ok(DATABASES))
            const match = new RegExp(`/workers/scripts/([^/]+)/(.+)$`).exec(url)!
            if (match[1] === STAGING) return done(answer(STAGING, running(SHIPPED), match[2]))
            if (match[2] === 'deployments') {
              current = steps[Math.min(index++, steps.length - 1)]
            }
            if (current === 'network error') return fail(new TypeError('fetch failed'))
            done(answer(PROD, current, match[2]))
          }),
      )
      vi.stubGlobal('fetch', fetchFake)
      return fetchFake
    }

    it('passes at once, without sleeping, when the new version is already there', async () => {
      fakeSequence([running(SHIPPED)])
      const clock = virtualClock()

      expect((await check({ GITHUB_SHA: SHIPPED }, clock)).code).toBe(0)
      expect(clock.naps).toEqual([])
    })

    it('waits out the previous version, then passes on the new one', async () => {
      fakeSequence([running(OLDER), running(OLDER), running(SHIPPED)])
      const clock = virtualClock()

      const result = await check({ GITHUB_SHA: SHIPPED }, clock)

      expect(result.code).toBe(0)
      expect(result.errors).toEqual([])
      expect(clock.naps).toEqual([10_000, 10_000])
    })

    it('waits out a rollout that is still split between two versions', async () => {
      const split: FakeWorker = {
        deployments: [
          {
            versions: [
              { version_id: 'version-1', percentage: 50 },
              { version_id: 'old', percentage: 50 },
            ],
          },
        ],
        messages: { 'version-1': SHIPPED, old: OLDER },
      }
      fakeSequence([split, running(SHIPPED)])

      expect((await check()).code).toBe(0)
    })

    it('never passes on a version that stays old, and says which it saw and which it wanted', async () => {
      fakeSequence([running(OLDER)])
      const clock = virtualClock()

      const result = await check({ GITHUB_SHA: SHIPPED }, clock)

      expect(result.code).toBe(1)
      expect(result.errors).toEqual([`::error::${PROD} is running a version of ${OLDER}, not ${SHIPPED}${STILL}`])
      expect(clock.naps.reduce((total, ms) => total + ms, 0)).toBeLessThanOrEqual(120_000)
      expect(clock.naps.length).toBeGreaterThan(0)
    })

    it('does not run past its time limit however the reads go', async () => {
      const fetchFake = fakeSequence([running(OLDER)])
      const clock = virtualClock()

      await check({ GITHUB_SHA: SHIPPED }, clock)

      // 120 s in 10 s steps: at most thirteen looks at the deployment list for production.
      const looks = fetchFake.mock.calls.filter(([url]) => url.includes(`${PROD}/deployments`)).length
      expect(looks).toBeLessThanOrEqual(13)
    })

    it('keeps going after a network error and passes when the new version arrives', async () => {
      fakeSequence([running(OLDER), 'network error', running(SHIPPED)])

      const result = await check()

      expect(result.code).toBe(0)
    })

    it('fails with the network error if it is all it ever sees', async () => {
      fakeSequence(['network error'])

      const result = await check()

      expect(result.code).toBe(1)
      expect(result.errors).toEqual([`::error::${PROD} could not be checked: fetch failed${STILL}`])
    })

    it('says how long it really waited, when each pause ends a little late', async () => {
      fakeSequence([running(OLDER)])
      let time = 0
      const late = {
        now: () => time,
        sleep: (ms: number) => {
          time += ms + 5
          return Promise.resolve()
        },
      }
      const lines: string[] = []

      const code = await main({
        env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, GITHUB_SHA: SHIPPED },
        token: () => 'not-a-token',
        git: () => SHIPPED,
        log: (line: string) => lines.push(line),
        timing: late,
      })

      expect(code).toBe(1)
      // The twelfth pause ends at 110.06 s, where another would pass the limit, so it gives up there and says so.
      expect(lines.filter((line) => line.startsWith('::error::'))).toEqual([
        `::error::${PROD} is running a version of ${OLDER}, not ${SHIPPED} (gave up after 110 s)`,
      ])
    })

    it('keeps the version it saw when the last read fails', async () => {
      const olds = Array.from({ length: 12 }, () => running(OLDER))
      fakeSequence([...olds, 'network error'])

      const result = await check()

      expect(result.errors).toEqual([
        `::error::${PROD} could not be checked: fetch failed; before that, ${PROD} is running a version of ${OLDER}, not ${SHIPPED}${STILL}`,
      ])
    })

    it.each([401, 403, 404])('gives up at once on a %i, which waiting cannot change', async (status) => {
      const clock = virtualClock()
      const fetchFake = fakeApi({
        [STAGING]: running(SHIPPED),
        [PROD]: () => refused(status, 10000, 'Not for you'),
      })

      const result = await check({ GITHUB_SHA: SHIPPED }, clock)

      expect(result.code).toBe(1)
      expect(result.errors).toEqual([
        `::error::${PROD} could not be checked: /accounts/${ACCOUNT}/workers/scripts/${PROD}/deployments: Not for you`,
      ])
      expect(clock.naps).toEqual([])
      expect(fetchFake.mock.calls.filter(([url]) => url.includes(`${PROD}/`))).toHaveLength(1)
    })

    it('still retries a rate limit', async () => {
      const clock = virtualClock()
      fakeApi({ [STAGING]: running(SHIPPED), [PROD]: () => refused(429, 971, 'Slow down') })

      const result = await check({ GITHUB_SHA: SHIPPED }, clock)

      expect(result.code).toBe(1)
      expect(clock.naps).toHaveLength(12)
    })

    it('waits for a Worker with no deployment yet, then passes', async () => {
      fakeSequence([{ deployments: [], messages: {} }, running(SHIPPED)])

      expect((await check()).code).toBe(0)
    })

    it('says so once for each wait, and not when it passes first time', async () => {
      fakeSequence([running(OLDER), running(SHIPPED)])

      const waited = (await check()).lines.filter((line) => line.includes('reading again in 10 s'))

      expect(waited).toEqual([
        `${PROD} is not there yet (${PROD} is running a version of ${OLDER}, not ${SHIPPED}); reading again in 10 s`,
      ])
    })

    it('uses the real clock and pause when none are given, and stops at its limit', async () => {
      vi.useFakeTimers()
      try {
        const fetchFake = fakeSequence([running(OLDER)])
        const lines: string[] = []
        const done = main({
          env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, GITHUB_SHA: SHIPPED },
          token: () => 'not-a-token',
          git: () => SHIPPED,
          log: (line: string) => lines.push(line),
        })
        await vi.advanceTimersByTimeAsync(300_000)

        expect(await done).toBe(1)
        expect(lines.some((line) => line.includes('(gave up after 120 s)'))).toBe(true)
        expect(fetchFake.mock.calls.filter(([url]) => url.includes(`${PROD}/deployments`)).length).toBe(13)
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not wait on a wrong binding, which a later read cannot clear', async () => {
      fakeSequence([{ ...running(SHIPPED), bindings: [] }])
      const clock = virtualClock()

      const result = await check({ GITHUB_SHA: SHIPPED }, clock)

      expect(result.code).toBe(1)
      expect(clock.naps).toEqual([])
    })

    it('prints no token', async () => {
      fakeSequence([running(OLDER)])

      const result = await check()

      expect(result.lines.join('\n')).not.toContain('not-a-token')
    })
  })

  it('reports both Workers when both are wrong', async () => {
    fakeApi({ [STAGING]: running(OLDER), [PROD]: running(null) })

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors).toEqual([
      `::error::${STAGING} is running a version of ${OLDER}, not ${SHIPPED}${STILL}`,
      `::error::${PROD} is running a version that names no commit, not ${SHIPPED}${STILL}`,
    ])
  })

  it('does not accept the short commit', async () => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED.slice(0, 8)) })

    expect((await check()).code).toBe(1)
  })

  it('judges the deployment serving now, not an earlier one of the right commit', async () => {
    const rolledBack: FakeWorker = {
      deployments: [
        { versions: [{ version_id: 'old', percentage: 100 }] },
        { versions: [{ version_id: 'new', percentage: 100 }] },
      ],
      messages: { old: OLDER, new: SHIPPED },
    }
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: rolledBack })

    expect((await check()).code).toBe(1)
  })

  it.each([
    ['no deployment', { deployments: [], messages: {} }, `${PROD} has no deployment`],
    ['a deployment with no version', { deployments: [{ versions: [] }], messages: {} }, 'no version listed'],
    [
      'traffic split across two versions',
      {
        deployments: [
          {
            versions: [
              { version_id: 'the-new-one', percentage: 90 },
              { version_id: 'the-old-one', percentage: 10 },
            ],
          },
        ],
        messages: { 'the-new-one': SHIPPED, 'the-old-one': OLDER },
      },
      'the-new- at 90%, the-old- at 10%',
    ],
    [
      'a second version listed at 0%',
      {
        deployments: [
          {
            versions: [
              { version_id: 'one', percentage: 100 },
              { version_id: 'two', percentage: 0 },
            ],
          },
        ],
        messages: { one: SHIPPED, two: OLDER },
      },
      'not running one version alone',
    ],
    [
      'one version without all the traffic',
      { deployments: [{ versions: [{ version_id: 'one', percentage: 50 }] }], messages: { one: SHIPPED } },
      'one at 50%',
    ],
  ])('fails on %s', async (_what, worker: FakeWorker, said) => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: worker })

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain(said)
  })

  it.each([
    ['a Worker that does not exist', missing, 'This Worker does not exist'],
    ['a token without the scope', () => refused(403, 10000, 'Authentication error'), 'Authentication error'],
    ['an answer that is not JSON', () => new Response('<html>502</html>', { status: 502 }), 'could not be checked'],
    ['an answer with nothing in it', () => ok(null), 'has no deployment'],
    [
      'a request that never arrives',
      () => {
        throw new TypeError('fetch failed')
      },
      'fetch failed',
    ],
  ])('fails on %s', async (_what, respond: () => Response, said) => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: respond })

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain(PROD)
    expect(result.errors[0]).toContain(said)
  })

  it('fails when the current version cannot be read', async () => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: { ...running(SHIPPED), messages: {} } })

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors[0]).toContain(`${PROD} could not be checked`)
  })

  const noSecret = 'has no secret CAPTURE_REPLAY_SECRET, so it refuses every push'
  const wrongDatabase = 'does not have the database roy-expenses bound as DB'

  it.each<[string, Binding[], string[]]>([
    ["the other environment's database", [secret('CAPTURE_REPLAY_SECRET'), database(idFor(STAGING))], [wrongDatabase]],
    ['no database', [secret('CAPTURE_REPLAY_SECRET')], [wrongDatabase]],
    [
      'the database under another binding name',
      [secret('CAPTURE_REPLAY_SECRET'), { ...database(idFor(PROD)), name: 'OTHER' }],
      [wrongDatabase],
    ],
    ['no replay secret, as a Worker created again has', [database(idFor(PROD))], [noSecret]],
    [
      'the replay secret as a plain variable',
      [database(idFor(PROD)), { name: 'CAPTURE_REPLAY_SECRET', type: 'plain_text' }],
      [noSecret],
    ],
    ['nothing bound', [], [wrongDatabase, noSecret]],
  ])('fails when the version has %s', async (_what, bindings, said) => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: { ...running(SHIPPED), bindings } })

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors).toEqual([`::error::${said.map((text) => `${PROD} ${text}`).join('; ')}`])
  })

  it.each(['id', 'database_id'] as const)('reads a database id given only as %s', async (field) => {
    const only = (worker: string): FakeWorker => ({
      ...running(SHIPPED),
      bindings: [secret('CAPTURE_REPLAY_SECRET'), { name: 'DB', type: 'd1', [field]: idFor(worker) }],
    })
    fakeApi({ [STAGING]: only(STAGING), [PROD]: only(PROD) })

    expect((await check()).code).toBe(0)
  })

  it('fails when it cannot look the databases up', async () => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED) }, () =>
      refused(403, 10000, 'Authentication error'),
    )

    const result = await check()

    expect(result.code).toBe(1)
    expect(result.errors).toHaveLength(2)
    expect(result.errors[1]).toContain(`${PROD} could not be checked`)
    expect(result.errors[1]).toContain('Authentication error')
  })

  it('fails when staging and production are set to one database', async () => {
    const fetchFake = fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED) })

    const result = await check({ GITHUB_SHA: SHIPPED, DEV_D1_NAME: 'roy-expenses' })

    expect(result.code).toBe(1)
    expect(result.errors).toHaveLength(2)
    expect(result.errors[0]).toContain('both set to the database')
    expect(fetchFake).not.toHaveBeenCalled()
  })

  const standing = 'Both Pages projects and both capture deploy steps had already run. The check changes nothing.'

  it.each([
    ['a Worker is wrong', SHIPPED, OLDER],
    ['it cannot start', 'main', SHIPPED],
  ])('says where things stand in CI when %s, and not by hand', async (_when, commit, prod) => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(prod) })

    expect((await check({ GITHUB_SHA: commit, GITHUB_ACTIONS: 'true' })).lines).toContain(standing)
    expect((await check({ GITHUB_SHA: commit })).lines).not.toContain(standing)
  })

  it('says nothing about where things stand when it passes', async () => {
    fakeApi({ [STAGING]: running(SHIPPED), [PROD]: running(SHIPPED) })

    expect((await check({ GITHUB_SHA: SHIPPED, GITHUB_ACTIONS: 'true' })).lines).not.toContain(standing)
  })

  it('fails without a token, before asking anything', async () => {
    const fetchFake = fakeApi({})
    const lines: string[] = []

    const code = await main({
      env: { GITHUB_SHA: SHIPPED },
      token: () => null,
      log: (line: string) => lines.push(line),
    })

    expect(code).toBe(1)
    expect(lines[0]).toContain('CLOUDFLARE_API_TOKEN is not set')
    expect(fetchFake).not.toHaveBeenCalled()
  })

  it('fails when it cannot tell which commit is shipping', async () => {
    const fetchFake = fakeApi({})

    expect((await check({ GITHUB_SHA: 'main' })).code).toBe(1)
    expect(fetchFake).not.toHaveBeenCalled()
  })

  it('exits non-zero from the command line', () => {
    const home = mkdtempSync(join(tmpdir(), 'no-login-'))
    try {
      const result = spawnSync(process.execPath, [join(import.meta.dirname, 'check-capture-deployed.mjs')], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: home, GITHUB_SHA: SHIPPED },
      })

      expect(result.status).toBe(1)
      expect(result.stdout).toContain('::error::Could not check the capture Workers')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
