/**
 * The app's own sign-in for the stand-in site (`site.mjs`): the middleware, the sign-in routes and the status route that
 * Cloudflare runs, over a SQLite database in memory with every migration applied. Only Google and Apple are stood in
 * for, with a page of their own and keys made when this starts. So the site's statuses, headers, cookies and bodies are
 * the server's because the code is, and a route added under `functions/api/auth/` or `functions/api/account/` is served
 * without naming it here. `functions/api/auth/standInSite.integration.test.ts` asks both the same questions.
 *
 * What a page test needs beyond a browser's own part is on the object `startSignIn` returns: who is at the provider's
 * page, a session with no trip there, sessions ending or running out, and whether people may write.
 */
import { createServer } from 'node:http'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { register } from 'tsx/esm/api'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
/** The routes that answer with the address of a provider's page. */
const STARTS = new Set(['/api/auth/start', '/api/account/sign-ins/start'])
/** What iOS asks a host for, which no middleware runs before, since it is outside `/api/`. */
export const ASSOCIATION_FILE = '/.well-known/apple-app-site-association'
const SERVED = [
  'functions/api/auth',
  'functions/api/account',
  'functions/api/access/status.ts',
  `functions${ASSOCIATION_FILE}.ts`,
]
/** The person's ledger and receipts, for a test that needs the real answers and not only their shapes (`ledger`). */
const LEDGER = ['functions/api/expenses']

// One loader for every file, so they share their modules as on Cloudflare. Loaded one by one, each gets a copy of its own,
// and the middleware does not know a route's `HttpError`: it answers without the error's code and headers.
const typescript = register({ namespace: 'stand-in-sign-in' })
const load = (file) => typescript.import(`#${file}`, import.meta.url)
const { onRequest: middleware } = await load('functions/api/_middleware.ts')
const { findOrCreateUser } = await load('functions/_shared/auth/findUser.ts')
const { createSession, endAllSessions } = await load('functions/_shared/auth/sessions.ts')
const { sessionCookie } = await load('functions/_shared/auth/sessionCookie.ts')
const { createStandInApple } = await load('functions/_shared/testing/standInApple.ts')
const { createStandInGoogle, STAND_IN_GOOGLE_CLIENT, STAND_IN_GOOGLE_SECRET } = await load(
  'functions/_shared/testing/standInGoogle.ts',
)
const { fakeBucket } = await load('functions/_shared/testing/fakeBucket.ts')
const { migratedDatabase, newStats, sqliteD1 } = await load('src/testing/sqliteD1.ts')

const google = await createStandInGoogle(() => new Date())
const apple = await createStandInApple(() => new Date())

/** An invented app, so that a sign-in can start from the iPhone app. On this machine it ends at the app's own scheme. */
export const STAND_IN_IOS_APP = 'STANDINAPP.com.example.keel'

/** Every route file under `served`, as Pages maps it to a path; `[id]` stands for one segment. */
async function readRoutes(served) {
  const files = (path) => {
    if (!existsSync(join(ROOT, path))) return []
    if (!statSync(join(ROOT, path)).isDirectory()) return /(?<!\.test)\.ts$/.test(path) ? [path] : []
    return readdirSync(join(ROOT, path)).flatMap((name) => files(`${path}/${name}`))
  }
  const routes = await Promise.all(
    served.flatMap(files).map(async (file) => ({
      segments: file
        .replace(/^functions/, '')
        .replace(/(\/index)?\.ts$/, '')
        .split('/'),
      handlers: await load(file),
    })),
  )
  // A segment written out wins over `[id]`, as it does on Pages.
  const open = (route) => route.segments.filter((segment) => segment.startsWith('[')).length
  return routes.sort((a, b) => open(a) - open(b))
}
const ROUTES = await readRoutes(SERVED)

/** The handler Pages would run for a request, and its params; null when no route has one. */
function routeFor(
  routes,
  method,
  pathname,
) {
  const asked = pathname.replace(/\/+$/, '').split('/')
  for (const { segments, handlers } of routes) {
    if (segments.length !== asked.length) continue
    const params = {}
    const matches = segments.every((segment, i) => {
      if (!segment.startsWith('[')) return segment === asked[i].toLowerCase()
      params[segment.slice(1, -1)] = decodeURIComponent(asked[i])
      return asked[i] !== ''
    })
    const handler = handlers[`onRequest${method[0]}${method.slice(1).toLowerCase()}`] ?? handlers.onRequest
    if (matches && handler) return { handler, params }
  }
  return null
}

async function toRequest(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const headers = new Headers()
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1])
  const body = chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}
  return new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, ...body })
}

async function send(
  res,
  response,
) {
  const headers = [...response.headers].filter(([name]) => name !== 'set-cookie')
  const cookies = response.headers.getSetCookie()
  res.writeHead(response.status, [...headers, ...cookies.map((cookie) => ['set-cookie', cookie])].flat())
  res.end(Buffer.from(await response.arrayBuffer()))
}

const escaped = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

/**
 * The provider's page for the trip `url` names: agreeing as `person`, or cancelling. Google sends the person back by a
 * link and Apple by a form posted from its own page, as the real ones do.
 */
function providerPage(
  url,
  person,
) {
  const name = url.pathname === '/apple' ? 'Apple' : 'Google'
  const back = new URL(url.searchParams.get('redirect_uri') ?? 'about:blank')
  const state = url.searchParams.get('state') ?? ''
  const isOurs = ['localhost', '127.0.0.1', '[::1]'].includes(back.hostname)
  if (!isOurs || back.pathname !== `/api/auth/${name.toLowerCase()}/callback`) return null
  const choices = [
    ['agree', `Sign in as ${person.email}`, { code: (name === 'Apple' ? apple : google).consent(url, person), state }],
    ['cancel', 'Cancel', { error: name === 'Apple' ? 'user_cancelled_authorize' : 'access_denied', state }],
  ].map(([id, label, fields]) => {
    if (name === 'Google') {
      return `<p><a id="${id}" href="${escaped(`${back.href}?${new URLSearchParams(fields)}`)}">${escaped(label)}</a></p>`
    }
    const inputs = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${escaped(v)}">`)
    return `<form method="post" action="${escaped(back.href)}">${inputs.join('')}<button id="${id}">${escaped(label)}</button></form>`
  })
  return (
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>Stand-in for ${name}</title><h1>Stand-in for ${name}</h1>${choices.join('')}`
  )
}

/** The server's calls to Google and Apple reach the stand-ins while any of these is running; every other call goes out. */
let running = 0
const realFetch = globalThis.fetch
function providersFetch(
  input,
  init,
) {
  const { hostname } = new URL(input instanceof Request ? input.url : input)
  if (hostname === 'appleid.apple.com') return apple.fetch(input, init)
  if (hostname.endsWith('.googleapis.com')) return google.fetch(input, init)
  return realFetch(input, init)
}

/**
 * Starts the provider's page and an empty database. `env` adds to the server's settings or replaces them: an empty
 * `APPLE_KEY_ID` is a host without Apple, an empty `IOS_APP_IDS` one without the iPhone app, and the test sign-in's own
 * variable (`devSignIn.ts`) turns that on.
 * With `ledger` the routes of the person's ledger are the server's too, over the same database and receipts in memory;
 * without it they are `rest`'s.
 */
export async function startSignIn({ env: settings = {}, ledger = false } = {}) {
  const routes = ledger ? [...ROUTES, ...(await readRoutes(LEDGER))] : ROUTES
  const db = migratedDatabase()
  const env = {
    DB: sqliteD1(db, newStats()),
    SESSION_HOSTS: 'localhost,127.0.0.1',
    GOOGLE_CLIENT_ID: STAND_IN_GOOGLE_CLIENT,
    GOOGLE_CLIENT_SECRET: STAND_IN_GOOGLE_SECRET,
    ...apple.settings,
    SIGN_IN_RATE_KEY: crypto.randomUUID(),
    FREE_MONTH_NOTE_KEY: `${crypto.randomUUID()}${crypto.randomUUID()}`,
    IOS_APP_IDS: STAND_IN_IOS_APP,
    ...(ledger ? { RECEIPTS: fakeBucket() } : {}),
    ...settings,
  }
  const signIn = { db, person: { sub: 'stand-in-person-1', email: 'test.person@example.com' } }

  const provider = createServer((req, res) => {
    const page = providerPage(new URL(req.url, 'http://provider'), signIn.person)
    res.writeHead(page === null ? 400 : 200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(page ?? 'Not a trip this site started')
  })
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve))
  const providerOrigin = `http://127.0.0.1:${provider.address().port}`

  /** The one answer that is changed: the trip goes to the stand-in's page, with the query the server wrote. */
  async function toStandIn(response) {
    const body = await response.json()
    const to = new URL(body.authorizeUrl)
    const name = to.hostname === 'appleid.apple.com' ? 'apple' : 'google'
    return new Response(JSON.stringify({ ...body, authorizeUrl: `${providerOrigin}/${name}${to.search}` }), response)
  }

  running += 1
  globalThis.fetch = providersFetch

  return Object.assign(signIn, {
    /**
     * Answers a request under `/api/`, or for the association file. `rest` answers one that passed the middleware and has
     * no route here.
     */
    async serve(
      req,
      res,
      rest,
    ) {
      const request = await toRequest(req)
      const { pathname } = new URL(request.url)
      const context = { request, env, params: {}, data: {}, functionPath: pathname, waitUntil: () => undefined }
      const next = async () => {
        const route = routeFor(routes, request.method, pathname)
        return route ? route.handler({ ...context, params: route.params, next: rest }) : rest()
      }
      const response = await (pathname === ASSOCIATION_FILE ? next() : middleware({ ...context, next }))
      const started = STARTS.has(pathname.toLowerCase()) && response.status === 200
      await send(res, started ? await toStandIn(response) : response)
    },
    /**
     * Signs `who` in with no trip to a provider: the cookie, for a browser or a request.
     * @returns {Promise<{ name: string, value: string }>}
     */
    async sessionFor(who = signIn.person) {
      const now = new Date()
      const vouched = {
        provider: 'google',
        subject: who.sub,
        email: who.email,
        emailVerified: true,
        hostedDomain: null,
      }
      const found = await findOrCreateUser(
        env.DB,
        { ...vouched, emailIsRelay: false, appleTeamId: null, refreshToken: null },
        now,
      )
      const { token } = await createSession(env.DB, { userId: found.userId, provider: 'google', surface: 'web' }, now)
      const [name, value] = sessionCookie('localhost', token).split(';', 1)[0].split('=')
      return { name, value }
    },
    /** Ends every session on purpose, as from another device: the next answer is `Keel-Session-Ended`. */
    async endSessions(why = 'everywhere') {
      for (const { id } of db.prepare('SELECT id FROM users').all()) await endAllSessions(env.DB, id, why).run()
    },
    /** Changes one of the server's settings from the next request on; `undefined` takes it away. */
    setSetting(
      name,
      value,
    ) {
      if (value === undefined) delete env[name]
      else env[name] = value
    },
    /** Makes every session run out, as going unused for too long does: the next answer is `Keel-Session`. */
    loseSessions() {
      db.exec("UPDATE sessions SET idle_expires_at = '2000-01-01T00:00:00.000Z'")
    },
    /** Lets `ms` pass for every session, as if nobody had reached the server in that time. */
    letPass(ms) {
      const rows = db.prepare('SELECT token_hash, last_seen_at, idle_expires_at FROM sessions').all()
      const move = db.prepare('UPDATE sessions SET last_seen_at = ?, idle_expires_at = ? WHERE token_hash = ?')
      const back = (at) => new Date(Date.parse(at) - ms).toISOString()
      for (const row of rows) move.run(back(row.last_seen_at), back(row.idle_expires_at), row.token_hash)
    },
    /** Whether people may write, those who sign in later included. A new database starts with nobody who may. */
    setFree(free) {
      db.exec('DROP TRIGGER IF EXISTS stand_in_free')
      db.prepare('UPDATE users SET free_reason = ?').run(free ? 'stand-in' : null)
      if (!free) return
      db.exec(`CREATE TRIGGER stand_in_free AFTER INSERT ON users
               BEGIN UPDATE users SET free_reason = 'stand-in' WHERE id = NEW.id; END`)
    },
    /**
     * Whether people have a ledger already, those who sign in later included. A new database starts as the real one does:
     * everyone who signs in for the first time is asked whether they want one.
     */
    setStarted(started) {
      db.exec('DROP TRIGGER IF EXISTS stand_in_started')
      db.prepare('UPDATE users SET welcomed_at = ?').run(started ? new Date().toISOString() : null)
      if (!started) return
      db.exec(`CREATE TRIGGER stand_in_started AFTER INSERT ON users
               BEGIN UPDATE users SET welcomed_at = NEW.created_at WHERE id = NEW.id; END`)
    },
    async close() {
      running -= 1
      if (running === 0) globalThis.fetch = realFetch
      await new Promise((resolve) => {
        provider.close(resolve)
        provider.closeAllConnections()
      })
    },
  })
}
