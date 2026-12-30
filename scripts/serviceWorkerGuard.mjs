/**
 * Runs the built service worker (`dist/sw.js`, and any file it loads with `importScripts`) in a Node VM with just
 * enough of a worker's globals, hands it fetch events, and reports what it did. No browser is needed, so it can sit in
 * `npm run verify`.
 *
 * A worker that throws while it is evaluated does not fail to install: the browser keeps it, with the routes
 * registered before the throw and none after, and says nothing a person sees. That is how the app came to have no
 * offline start, so evaluation errors are collected here and reported.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { PUBLIC_PAGES } from './publicPageMarks.mjs'

const ORIGIN = 'https://app.example'

/** Workbox tests its handler's event with `instanceof`, so the worker's globals have to have the classes. */
class ExtendableEvent {
  /** A browser holds the promise and ignores how it ends; Node would call a rejected one unhandled. */
  waitUntil(promise) {
    Promise.resolve(promise).catch(() => {})
  }
}
class FetchEvent extends ExtendableEvent {
  constructor(request) {
    super()
    this.request = request
    this.responded = null
  }

  respondWith(promise) {
    this.responded = promise
  }
}
/** A push the worker is handed: its payload, and the promise it asked to be kept alive for. */
class PushEvent extends ExtendableEvent {
  constructor(text) {
    super()
    this.data = { text: () => text }
    this.kept = Promise.resolve()
  }

  waitUntil(promise) {
    this.kept = Promise.resolve(promise)
  }
}
/** The install the worker is handed, noting the routes it asks the browser for. */
class InstallEvent extends ExtendableEvent {
  routes = []

  addRoutes(routes) {
    this.routes.push(...[routes].flat())
    return Promise.resolve()
  }
}
const SHELL_BODY = 'SHELL'
const NETWORK_BODY = 'NETWORK'
/** What `answer` says of a worker that took the request and has not answered a network that says nothing. */
const STILL_WAITING = 'no answer while the network says nothing'

/**
 * The URLs a worker precaches, from the manifest it passes to `precacheAndRoute`. A bundler writes each entry's two
 * keys in either order, quoted or not, so both spellings are read.
 */
export function precachedEntries(source) {
  const entry = /\{\s*"?(url|revision)"?\s*:\s*("[^"]*"|null)\s*,\s*"?(url|revision)"?\s*:\s*("[^"]*"|null)\s*\}/g
  const entries = []
  for (const m of source.matchAll(entry)) {
    const fields = { [m[1]]: m[2], [m[3]]: m[4] }
    if (!fields.url || !fields.revision || fields.url === 'null') continue
    entries.push({
      url: JSON.parse(fields.url),
      revision: fields.revision === 'null' ? null : JSON.parse(fields.revision),
    })
  }
  return entries
}

/** A worker resolves the relative URL it is given against its own address; Node's `Request` refuses one. */
class WorkerRequest extends Request {
  constructor(
    input,
    init,
  ) {
    super(typeof input === 'string' ? new URL(input, `${ORIGIN}/`).href : input, init)
  }
}

/** A real `Request` (Workbox constructs others from it), which Node will not make in `navigate` mode, told to be one. */
function navigation(pathname) {
  const request = new WorkerRequest(pathname)
  Object.defineProperty(request, 'mode', { value: 'navigate' })
  return request
}

function subresource(pathname) {
  return new WorkerRequest(pathname)
}

/**
 * Loads the worker with a Cache Storage that holds every precached URL, as it would after an install, and a `fetch`
 * that `network` controls: `up` answers, `down` fails, and `silent` takes the request and never answers. Returns what
 * the worker registered, the waits of a second or more it asked for, and the errors it raised while loading.
 */
function load(
  dist,
  entries,
  network,
) {
  const listeners = {}
  const posted = []
  const waits = []
  const store = new Map()
  for (const { url, revision } of entries) {
    const absolute = new URL(url, `${ORIGIN}/`).href
    const key = revision === null ? absolute : `${absolute}?__WB_REVISION__=${revision}`
    store.set(key, url.endsWith('.html') ? SHELL_BODY : `ASSET ${url}`)
  }
  const cache = {
    match: async (key) =>
      store.has(typeof key === 'string' ? key : key.url)
        ? new Response(store.get(typeof key === 'string' ? key : key.url))
        : undefined,
    put: async () => {},
    keys: async () => [],
    delete: async () => true,
  }
  const sandbox = {
    console,
    // The worker's wait for the network is seconds long. It is noted and cut to a moment, so the check is quick.
    setTimeout: (
      fn,
      ms = 0,
      ...args
    ) => {
      if (ms >= 1000) waits.push(ms)
      return setTimeout(fn, ms >= 1000 ? 20 : ms, ...args)
    },
    clearTimeout,
    URL,
    Request: WorkerRequest,
    Response,
    Headers,
    ExtendableEvent,
    FetchEvent,
    navigator: { language: 'en-GB' },
    fetch: async () => {
      if (network.state === 'down') throw new TypeError('Failed to fetch')
      if (network.state === 'silent') await new Promise(() => {})
      return new Response(NETWORK_BODY)
    },
    caches: {
      open: async () => cache,
      keys: async () => [],
      match: (key) => cache.match(key),
      delete: async () => true,
    },
    location: new URL(`${ORIGIN}/sw.js`),
    registration: { scope: `${ORIGIN}/`, showNotification: async () => {} },
    addEventListener: (
      type,
      fn,
    ) => {
      ;(listeners[type] ??= []).push(fn)
    },
    skipWaiting: () => Promise.resolve(),
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => [{ postMessage: (message) => posted.push(JSON.stringify(message)) }],
      openWindow: async () => {},
    },
  }
  sandbox.self = sandbox
  const context = vm.createContext(sandbox)
  sandbox.importScripts = (...files) => {
    for (const file of files)
      vm.runInContext(readFileSync(join(dist, new URL(file, `${ORIGIN}/`).pathname), 'utf8'), context)
  }
  // The worker's own promise chains reject after a failed fetch, which a browser logs and Node would exit on; only
  // what is raised while the worker loads is a fault of the worker.
  const errors = []
  const phase = { loading: true }
  const onRejection = (error) => {
    if (phase.loading) errors.push(String(error?.message ?? error).split('\n')[0])
  }
  process.on('unhandledRejection', onRejection)
  vm.runInContext(readFileSync(join(dist, 'sw.js'), 'utf8'), context)
  return {
    listeners,
    posted,
    waits,
    errors,
    loaded: () => {
      phase.loading = false
    },
    stop: () => process.off('unhandledRejection', onRejection),
  }
}

/** A worker that has not answered a network that says nothing by now (its own wait is cut to a moment) never will. */
const GIVES_UP_MS = 1000
/** The bounds of the worker's wait for the network on a navigation. */
const MIN_WAIT_MS = 2000
const MAX_WAIT_MS = 10_000

/**
 * What the worker does with a request: the body of its answer, or null when it leaves the request to the browser.
 * With `giveUpMs`, a worker that has not answered by then is reported as waiting for the network without end.
 */
async function answer(
  worker,
  request,
  giveUpMs = null,
) {
  const event = new FetchEvent(request)
  for (const listener of worker.listeners.fetch ?? []) listener(event)
  if (!event.responded) return null
  let timer
  const gaveUp = new Promise((resolve) => {
    if (giveUpMs !== null) timer = setTimeout(() => resolve(STILL_WAITING), giveUpMs)
  })
  try {
    return await Promise.race([Promise.resolve(event.responded).then((response) => response.text()), gaveUp])
  } catch (error) {
    return `an error (${String(error?.message ?? error).split('\n')[0]})`
  } finally {
    clearTimeout(timer)
  }
}

/** The problems with the built worker, one sentence each. Empty when it does what the app relies on. */
export async function problemsOfWorker(dist) {
  let source
  try {
    source = readFileSync(join(dist, 'sw.js'), 'utf8')
  } catch {
    return [`${join(dist, 'sw.js')} does not exist; run the build first`]
  }
  const entries = precachedEntries(source)
  const problems = []
  if (!entries.some((entry) => entry.url === 'index.html' && entry.revision)) {
    problems.push(
      'the shell (index.html) is not precached with a revision, so the worker cannot answer a navigation when the network fails',
    )
  }
  for (const { url } of entries)
    if (url.startsWith('pages/') || PUBLIC_PAGES.some(({ file }) => file === url))
      problems.push(`${url} is precached, so a public page would be answered from an old copy`)
  const network = { state: 'up' }
  const worker = load(dist, entries, network)
  await new Promise((resolve) => setTimeout(resolve, 50))
  worker.loaded()
  for (const error of worker.errors) problems.push(`evaluating the worker raised: ${error}`)
  if (!worker.listeners.fetch?.length) {
    worker.stop()
    return [...problems, 'the worker registers no fetch listener']
  }

  const asset = entries.find((entry) => entry.url.endsWith('.js'))
  const expectations = [
    ['a navigation to / while the network answers', () => navigation('/'), 'up', NETWORK_BODY],
    [
      'a navigation to a deep link while the network answers',
      () => navigation('/settings?tab=data'),
      'up',
      NETWORK_BODY,
    ],
    ['a navigation to / while the network fails', () => navigation('/'), 'down', SHELL_BODY],
    ['a navigation to a deep link while the network fails', () => navigation('/settings'), 'down', SHELL_BODY],
    [
      'a navigation to / while the network takes the request and never answers',
      () => navigation('/'),
      'silent',
      SHELL_BODY,
    ],
    [
      'a navigation to a deep link while the network takes the request and never answers',
      () => navigation('/settings'),
      'silent',
      SHELL_BODY,
    ],
    // A navigation made to sign in (`isSignInNavigation`): only the network can answer with the sign-in page, so the
    // worker gives it no time limit, and still answers with the shell when the network fails outright.
    ['a navigation to sign in while the network answers', () => navigation('/settings?sign-in=1'), 'up', NETWORK_BODY],
    ['a navigation to sign in while the network fails', () => navigation('/?sign-in=1'), 'down', SHELL_BODY],
    [
      'a navigation to sign in while the network takes the request and never answers',
      () => navigation('/?sign-in=1'),
      'silent',
      STILL_WAITING,
    ],
    [
      'an API URL opened in a tab while the network fails',
      () => navigation('/api/expenses/attachments/7'),
      'down',
      null,
    ],
    ['an Access URL opened in a tab while the network fails', () => navigation('/cdn-cgi/access/logout'), 'down', null],
    // Both ends of a sign-in, and what iOS asks the host for. The shell in their place would lose the sign-in, or tell
    // the phone that no app may claim the host's addresses.
    ...['/api/auth/google/callback', '/api/auth/ios/return', '/.well-known/apple-app-site-association'].flatMap(
      (path) => [
        [`a navigation to ${path} while the network fails`, () => navigation(path), 'down', null],
        [
          `a navigation to sign in at ${path} while the network fails`,
          () => navigation(`${path}?sign-in=1`),
          'down',
          null,
        ],
      ],
    ),
    // The public pages. The app in the place of one would say that there is no privacy policy.
    ...PUBLIC_PAGES.flatMap(({ path }) => [
      [`the page ${path} while the network answers`, () => navigation(path), 'up', null],
      [`the page ${path} while the network fails`, () => navigation(path), 'down', null],
    ]),
    [
      'a request of the app for its data while the network answers',
      () => subresource('/api/access/status'),
      'up',
      null,
    ],
    [
      'a request of the app for its data while the network fails',
      () => subresource('/api/access/status'),
      'down',
      null,
    ],
    ...(asset
      ? [
          [
            'a precached script while the network fails',
            () => subresource(`/${asset.url}`),
            'down',
            `ASSET ${asset.url}`,
          ],
          // The app's second ask for a file (`src/boot/loadPart.ts`), at an address the browser has not seen.
          [
            'a precached script asked for again while the network fails',
            () => subresource(`/${asset.url}?retry=1`),
            'down',
            `ASSET ${asset.url}`,
          ],
        ]
      : []),
  ]
  for (const [what, request, state, expected] of expectations) {
    network.state = state
    const got = await answer(worker, request(), state === 'silent' ? GIVES_UP_MS : null)
    if (got !== expected)
      problems.push(
        `${what}: expected ${expected === null ? 'no answer from the worker' : `"${expected}"`}, got ${got === null ? 'no answer from the worker' : `"${got}"`}`,
      )
  }
  // The wait is the worker's own, read from what it asked the clock for: too short and a slow connection never gets to
  // answer (and behind Access the launch that should have reached the sign-in page gets the shell); too long and the
  // launch hangs as if there were no limit.
  const longest = Math.max(0, ...worker.waits)
  if (worker.waits.length > 0 && (longest < MIN_WAIT_MS || longest > MAX_WAIT_MS))
    problems.push(
      `a navigation waits ${longest} ms for the network before the shell answers; expected between ${MIN_WAIT_MS} and ${MAX_WAIT_MS}`,
    )
  // A worker that shows pushes must also tell the open windows, or a payment that arrives with the app in front waits
  // for a refresh. The windows are reached through `clients`, which only the push handler can pass on.
  if (worker.listeners.push?.length) {
    const push = new PushEvent(JSON.stringify({ v: 1, kind: 'payment', id: 'p1', url: '/?review=p1' }))
    for (const listener of worker.listeners.push) listener(push)
    await push.kept.catch(() => {})
    if (!worker.posted.includes(JSON.stringify({ type: 'review-changed' }))) {
      problems.push(
        'a push does not tell the open windows (a message of type "review-changed"), so the payment waits for a refresh',
      )
    }
  }
  // A save sent while its page closes is lost in Chrome when it is handed to the worker first (`straightToNetwork.ts`).
  const install = new InstallEvent()
  for (const listener of worker.listeners.install ?? []) listener(install)
  const sentStraight = install.routes.some(
    ({ condition, source }) =>
      source === 'network' && condition.requestMethod === 'POST' && condition.urlPattern?.pathname === '/api/*',
  )
  if (!sentStraight)
    problems.push('what the app posts to /api/ goes through the worker, so a save sent as its page closes can be lost')
  worker.stop()
  return problems
}
