import { execFile } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { generateSW, type GenerateSWOptions } from 'workbox-build'
import { afterAll, describe, expect, it } from 'vitest'
import { precachedEntries } from './serviceWorkerGuard.mjs'
import { PREVIOUS_OPTIONS } from './offlineStart/previousWorker.mjs'
import {
  NAVIGATION_ANSWER_SECONDS,
  PUBLIC_PAGE,
  SHELL_URL,
  isShellNavigation,
  isSignInNavigation,
} from '../src/sw/shellNavigation'

// `check-service-worker.mjs` runs the built worker in a VM, and a worker that fails while it loads leaves an unhandled
// rejection, which vitest would report as a failure of the run. So each worker is checked by the script, as a process.
const CHECK = join(import.meta.dirname, 'check-service-worker.mjs')
const run = promisify(execFile)
const SLOW = 60_000

/**
 * `generateSW` options that make the worker `src/sw/sw.ts` is: the shell precached with its assets, no directory
 * index, no fallback route, and the two routes that ask the network and fall back to the shell, the one for a
 * navigation made to sign in first. The guard must pass it, and each change below is one thing the real worker must
 * never do.
 */
const workboxOptions: Partial<GenerateSWOptions> = {
  globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
  directoryIndex: null,
  navigateFallback: null,
  ignoreURLParametersMatching: [/^retry$/],
  runtimeCaching: [
    {
      urlPattern: isSignInNavigation,
      handler: 'NetworkOnly',
      options: { precacheFallback: { fallbackURL: SHELL_URL } },
    },
    {
      urlPattern: isShellNavigation,
      handler: 'NetworkOnly',
      options: { precacheFallback: { fallbackURL: SHELL_URL } },
    },
  ],
}

/** What the app's worker asks of the browser for its saves (`src/sw/straightToNetwork.ts`). */
const SAVES_STRAIGHT =
  "self.addEventListener('install', (e) => e.addRoutes({ condition: { urlPattern: { pathname: '/api/*' }, requestMethod: 'POST' }, source: 'network' }));"

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/**
 * A small site and the worker `options` generate for it. `waitSeconds` is how long its navigation route (the last one
 * it has) waits for the network, or null for no limit: `generateSW` takes no such option for a route that keeps
 * nothing, so it is written into the worker it generated. `signInWaitSeconds` does the same to the route before it,
 * which the real worker gives no limit.
 */
async function site(
  options: Partial<GenerateSWOptions>,
  waitSeconds: number | null = NAVIGATION_ANSWER_SECONDS,
  signInWaitSeconds: number | null = null,
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sw-guard-'))
  made.push(dir)
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/assets/app.js"></script>')
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(dir, 'manifest.webmanifest'), '{}')
  await generateSW({
    skipWaiting: true,
    clientsClaim: true,
    cleanupOutdatedCaches: true,
    ...(options as GenerateSWOptions),
    globDirectory: dir,
    swDest: join(dir, 'sw.js'),
  })
  const worker = readFileSync(join(dir, 'sw.js'), 'utf8')
  // The generated worker is minified, so the name it gives Workbox is whatever the build chose.
  const route = /new (\w+)\.NetworkOnly\(\{/g
  const routes = [...worker.matchAll(route)].length
  let seen = 0
  writeFileSync(
    join(dir, 'sw.js'),
    // The rules are written into it as their own text, so what they read has to be there as well.
    `${SAVES_STRAIGHT}const PUBLIC_PAGE=${String(PUBLIC_PAGE)};` +
      worker.replace(route, (found: string) => {
        seen += 1
        const wait = seen === routes ? waitSeconds : seen === routes - 1 ? signInWaitSeconds : null
        return wait === null ? found : `${found}networkTimeoutSeconds:${wait},`
      }),
  )
  return dir
}

async function check(dir: string): Promise<{ failed: boolean; report: string }> {
  try {
    await run(process.execPath, [CHECK, dir])
    return { failed: false, report: '' }
  } catch (error) {
    return { failed: true, report: String((error as { stderr?: string }).stderr) }
  }
}

describe('the check of the built service worker', () => {
  it(
    'passes a worker that does what the app’s does',
    async () => {
      expect(await check(await site(workboxOptions))).toEqual({ failed: false, report: '' })
    },
    SLOW,
  )

  it.each([
    [
      'the app’s second ask for a file is not answered from the saved copy',
      { ignoreURLParametersMatching: [/^utm_/] },
      'a precached script asked for again while the network fails: expected "ASSET assets/app.js", got no answer',
    ],
    [
      'the shell answers `/` before the network does (the default directory index)',
      { directoryIndex: undefined },
      'a navigation to / while the network answers: expected "NETWORK", got "SHELL"',
    ],
    [
      'every navigation is answered with the shell (the default fallback route)',
      { navigateFallback: SHELL_URL },
      'a navigation to a deep link while the network answers: expected "NETWORK", got "SHELL"',
    ],
    [
      'nothing answers a navigation when the network fails',
      { runtimeCaching: [{ urlPattern: isShellNavigation, handler: 'NetworkOnly' as const }] },
      'a navigation to / while the network fails: expected "SHELL"',
    ],
    [
      'a navigation made to sign in is left to the browser, which has no shell to fall back on',
      { runtimeCaching: workboxOptions.runtimeCaching!.slice(1) },
      'a navigation to sign in while the network fails: expected "SHELL", got no answer from the worker',
    ],
    [
      'the shell is not precached',
      { globPatterns: ['**/*.{js,css,svg,png,ico,webmanifest,woff2}'] },
      'the shell (index.html) is not precached with a revision',
    ],
    [
      'an API URL opened in a tab is answered with the shell',
      {
        runtimeCaching: [
          {
            urlPattern: ({ request }: { request: { mode: string } }) => request.mode === 'navigate',
            handler: 'NetworkOnly' as const,
            options: { precacheFallback: { fallbackURL: SHELL_URL } },
          },
        ],
      },
      'an API URL opened in a tab while the network fails: expected no answer from the worker, got "SHELL"',
    ],
    [
      'what iOS asks the host for is answered with the shell',
      {
        runtimeCaching: [
          {
            urlPattern: ({ request, url }: { request: { mode: string }; url: { pathname: string } }) =>
              request.mode === 'navigate' && !/^\/(api|cdn-cgi)\//.test(url.pathname),
            handler: 'NetworkOnly' as const,
            options: { precacheFallback: { fallbackURL: SHELL_URL } },
          },
        ],
      },
      'a navigation to /.well-known/apple-app-site-association while the network fails: expected no answer from the worker, got "SHELL"',
    ],
    [
      'the app’s own requests for its data are answered by the worker',
      {
        runtimeCaching: [
          {
            urlPattern: ({ url }: { url: { pathname: string } }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly' as const,
          },
        ],
      },
      'a request of the app for its data while the network fails: expected no answer from the worker',
    ],
  ])(
    'fails a worker where %s',
    async (_what, change, expected) => {
      const options = { ...workboxOptions, ...change } as Partial<GenerateSWOptions>
      if ('directoryIndex' in change) delete options.directoryIndex
      const { failed, report } = await check(await site(options))
      expect(failed).toBe(true)
      expect(report).toContain(expected)
    },
    SLOW,
  )

  it(
    'passes a worker made that way only because it has the wait written in',
    async () => {
      const worker = readFileSync(join(await site(workboxOptions), 'sw.js'), 'utf8')
      expect(worker).toContain(`NetworkOnly({networkTimeoutSeconds:${NAVIGATION_ANSWER_SECONDS},`)
    },
    SLOW,
  )

  it.each([
    [
      'a navigation waits for a network that never answers',
      null,
      'a navigation to / while the network takes the request and never answers: expected "SHELL", got "no answer while the network says nothing"',
    ],
    [
      'a navigation gives the network one second',
      1,
      'a navigation waits 1000 ms for the network before the shell answers; expected between 2000 and 10000',
    ],
    [
      'a navigation gives the network half a minute',
      30,
      'a navigation waits 30000 ms for the network before the shell answers; expected between 2000 and 10000',
    ],
  ])(
    'fails a worker where %s',
    async (_what, wait, expected) => {
      const { failed, report } = await check(await site(workboxOptions, wait))
      expect(failed).toBe(true)
      expect(report).toContain(expected)
    },
    SLOW,
  )

  it(
    'fails a worker that cuts a navigation made to sign in short as it does any other, which could never sign in on a slow connection',
    async () => {
      const dir = await site(workboxOptions, NAVIGATION_ANSWER_SECONDS, NAVIGATION_ANSWER_SECONDS)
      const { failed, report } = await check(dir)
      expect(failed).toBe(true)
      expect(report).toContain(
        'a navigation to sign in while the network takes the request and never answers: expected "no answer while the network says nothing", got "SHELL"',
      )
    },
    SLOW,
  )

  it(
    'fails the worker the app shipped before, which throws while it is evaluated and answers no navigation',
    async () => {
      const { failed, report } = await check(await site(PREVIOUS_OPTIONS as Partial<GenerateSWOptions>))
      expect(failed).toBe(true)
      expect(report).toContain('evaluating the worker raised: non-precached-url')
      expect(report).toContain(
        'a navigation to / while the network fails: expected "SHELL", got no answer from the worker',
      )
    },
    SLOW,
  )

  it(
    'fails a worker that shows pushes but does not tell the open windows, and passes one that does',
    async () => {
      const silent = await site(workboxOptions)
      appendFileSync(
        join(silent, 'sw.js'),
        "\nself.addEventListener('push', (e) => e.waitUntil(self.registration.showNotification('x')))\n",
      )
      const silentResult = await check(silent)
      expect(silentResult.failed).toBe(true)
      expect(silentResult.report).toContain('a push does not tell the open windows')

      const telling = await site(workboxOptions)
      appendFileSync(
        join(telling, 'sw.js'),
        "\nself.addEventListener('push', (e) => e.waitUntil(self.clients.matchAll().then((all) => all.forEach((w) => w.postMessage({ type: 'review-changed' })))))\n",
      )
      expect(await check(telling)).toEqual({ failed: false, report: '' })
    },
    SLOW,
  )

  it(
    'fails a worker that has the app’s saves go through it',
    async () => {
      const dir = await site(workboxOptions)
      const worker = join(dir, 'sw.js')
      writeFileSync(worker, readFileSync(worker, 'utf8').replace(SAVES_STRAIGHT, ''))
      const { failed, report } = await check(dir)
      expect(failed).toBe(true)
      expect(report).toContain('what the app posts to /api/ goes through the worker')
    },
    SLOW,
  )

  it(
    'says to build first when there is no worker',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sw-guard-'))
      made.push(dir)
      const { failed, report } = await check(dir)
      expect(failed).toBe(true)
      expect(report).toContain('does not exist; run the build first')
    },
    SLOW,
  )
})

describe('reading the precache manifest out of a built worker', () => {
  it('reads the entries workbox-build writes, url first and unquoted', () => {
    const source =
      'precacheAndRoute([{url:"index.html",revision:"3f2a"},{url:"assets/app.js",revision:null}],{directoryIndex:null})'
    expect(precachedEntries(source)).toEqual([
      { url: 'index.html', revision: '3f2a' },
      { url: 'assets/app.js', revision: null },
    ])
  })

  it('reads the entries a bundler writes, revision first and quoted', () => {
    const source =
      'D([{"revision":"3f2a","url":"index.html"},{"revision":null,"url":"assets/app.js"}],{directoryIndex:``})'
    expect(precachedEntries(source)).toEqual([
      { url: 'index.html', revision: '3f2a' },
      { url: 'assets/app.js', revision: null },
    ])
  })

  it('passes over Workbox’s own code that names the two keys', () => {
    expect(precachedEntries('let{revision:n,url:r}=e;const o={revision:n,url:r}')).toEqual([])
  })
})
