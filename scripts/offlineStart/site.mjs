/**
 * A static server that answers like Cloudflare Pages does for this app, and a stand-in for the page Access sends a
 * person to. What matters to a service worker is how they differ from a plain file server:
 *
 * - `/index.html` is a redirect to `/`.
 * - `/privacy.html` is a redirect to `/privacy`, which is answered with that file. So for every page but the app's.
 * - A project without a 404 page is a single page app: a path that is not a file, whatever it ends in, is `index.html`.
 * - Behind Access, a request without a session is a redirect to another origin, not an error.
 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

/** Where the browser tells this server of everything the page's Content-Security-Policy stopped. */
const REPORTS = '/policy-report'

/**
 * What Pages sends with every file: its own caching, and what the build's `_headers` has for every path. The policy is the
 * build's, with an address to report to added. A build from before there was a `_headers` has none.
 */
function fileHeaders(root) {
  const headers = { 'cache-control': 'public, max-age=0, must-revalidate' }
  const file = join(root, '_headers')
  if (!existsSync(file)) return headers
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const [, name, value] = /^ {2}([\w-]+): (.*)$/.exec(line) ?? []
    if (name) headers[name.toLowerCase()] = value
  }
  const policy = 'content-security-policy'
  if (headers[policy]) headers[policy] += `; report-uri ${REPORTS}`
  return headers
}

/**
 * What a page was stopped from doing when no check meant it to be. Whichever script runs the server fails for it, since
 * the app may look right without what it was refused.
 */
const refusals = []
process.on('exit', (code) => {
  if (refusals.length === 0) return
  console.error(`\nthe Content-Security-Policy stopped the app ${refusals.length} time(s):`)
  for (const refusal of new Set(refusals)) console.error(`  - ${refusal}`)
  if (code === 0) process.exitCode = 1
})

async function readReport(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const report = JSON.parse(Buffer.concat(chunks).toString())['csp-report']
  return {
    directive: report['effective-directive'] || report['violated-directive'],
    blocked: report['blocked-uri'],
    report,
  }
}

/**
 * `root` can be changed while the server runs, which is a deploy. `failing` maps a path to how it fails: a status, `page`
 * for the app's page in the file's place (what Pages answers for a file it does not have), `cut` for a connection that
 * drops, or `away` for a redirect to another site's page, as a Wi-Fi that wants a sign-in first does. Or to a function that
 * says which of these it is for the request at hand, or nothing for a file that loads.
 * `down` makes every connection fail, and `requests` lists what the server was asked for. `api` maps an API path to the
 * JSON it answers with, or to a function of the URL that returns it (or a promise of it), or a `Response` for what is not
 * JSON; any other API path is a 404.
 * `holding` maps a path, or `*` for every path, to a promise the answer waits for: a connection that takes the request
 * and says nothing until the promise settles, which `hold` makes. `navigate /` holds only loading the page there, and not
 * a request a page makes for the same address. `slow` maps a path to how long each answer to it
 * takes, for a connection that works and is slow. `expectRefused`, given what the Content-Security-Policy stopped, says
 * whether the check meant it to be; anything else it stops fails the script. `signIn`, from `startSignIn`
 * (`signIn.mjs`), makes it a host of the app's own sign-in: what is in `api` is then answered only to someone with a
 * live session, as the server would.
 * @param {{
 *   root: string,
 *   access?: string | null,
 *   port?: number,
 *   signIn?: Pick<Awaited<ReturnType<typeof import('./signIn.mjs').startSignIn>>, 'serve'> | null,
 * }} options
 */
export async function startSite({ root, access = null, port = 0, signIn = null }) {
  const state = {
    root,
    failing: new Map(),
    requests: [],
    down: false,
    api: new Map(),
    holding: new Map(),
    slow: new Map(),
    refused: [],
    // Behind Access an ended session turns a request of the app's into one to another site. It failed before there was a
    // policy too, since that site lets no page read it; the policy only refuses it sooner.
    expectRefused: ({ directive, blocked }) =>
      access !== null && directive === 'connect-src' && new URL(blocked).pathname.startsWith('/api/'),
  }
  const sockets = new Set()
  const server = createServer(async (req, res) => {
    // One connection for each request, so that one cut on purpose (`cut`) is always a fresh one. WebKit on Linux sends a
    // request again when a connection it had kept open is cut, on each of the others in turn, and can crash doing so:
    // the page's requests then never end, which is not a thing the app did.
    res.setHeader('connection', 'close')
    const url = new URL(req.url, 'http://site')
    if (url.pathname === REPORTS) {
      const refusal = await readReport(req)
      state.refused.push(refusal)
      if (!state.expectRefused(refusal))
        refusals.push(`${refusal.directive}: ${refusal.blocked || 'inline'} (${JSON.stringify(refusal.report)})`)
      res.writeHead(204)
      return res.end()
    }
    const mode = req.headers['sec-fetch-mode'] ?? ''
    state.requests.push({ path: url.pathname, mode, method: req.method })
    await (state.holding.get(url.pathname) ?? state.holding.get(`${mode} ${url.pathname}`) ?? state.holding.get('*'))
    const takes = state.slow.get(url.pathname)
    if (takes) await new Promise((resolve) => setTimeout(resolve, takes))
    // The page that asked has gone while its answer was held: there is no one to answer.
    if (req.socket.destroyed) return
    if (access && !(req.headers.cookie ?? '').includes('CF_Authorization=ok')) {
      // As Access does: to its sign-in page, which is told where the person was going so that it can send them back.
      const wanted = encodeURIComponent(`http://${req.headers.host}${req.url}`)
      res.writeHead(302, { location: `${access}/login?redirect_url=${wanted}` })
      return res.end()
    }
    const how = state.failing.get(url.pathname)
    const failing = typeof how === 'function' ? how() : how
    if (failing === 'cut') return req.socket.destroy()
    if (failing === 'away') {
      res.writeHead(302, { location: `http://localhost:${req.socket.localPort}/welcome` })
      return res.end()
    }
    if (failing === 'page') {
      res.writeHead(200, { 'content-type': TYPES['.html'], ...fileHeaders(state.root) })
      return res.end(readFileSync(join(state.root, 'index.html')))
    }
    if (failing) {
      res.writeHead(failing, { 'content-type': 'text/plain' })
      return res.end('failing on purpose')
    }
    const send = (
      status,
      body,
      type,
    ) => {
      res.writeHead(status, { 'content-type': type, ...fileHeaders(state.root) })
      res.end(body)
    }
    if (url.pathname === '/index.html') {
      res.writeHead(308, { location: '/' })
      return res.end()
    }
    if (signIn && (url.pathname.startsWith('/api/') || url.pathname === '/.well-known/apple-app-site-association')) {
      return signIn.serve(req, res, async () => {
        const answer = state.api.get(url.pathname)
        if (answer === undefined) return Response.json({ error: 'There is no API behind this server' }, { status: 404 })
        const body = await (typeof answer === 'function' ? answer(url) : answer)
        return body instanceof Response ? body : Response.json(body)
      })
    }
    if (url.pathname.startsWith('/api/')) {
      const answer = state.api.get(url.pathname)
      if (answer === undefined)
        return send(404, JSON.stringify({ error: 'There is no API behind this server' }), 'application/json')
      const body = await (typeof answer === 'function' ? answer(url) : answer)
      if (!(body instanceof Response)) return send(200, JSON.stringify(body), 'application/json')
      res.writeHead(body.status, Object.fromEntries(body.headers))
      return res.end(Buffer.from(await body.arrayBuffer()))
    }
    const named = normalize(join(state.root, url.pathname))
    if (named.startsWith(state.root) && named.endsWith('.html') && existsSync(named)) {
      res.writeHead(308, { location: url.pathname.slice(0, -'.html'.length) })
      return res.end()
    }
    let file = url.pathname === '/' ? join(state.root, 'index.html') : named
    if (file.startsWith(state.root) && existsSync(`${file}.html`)) file = `${file}.html`
    if (!file.startsWith(state.root) || !existsSync(file) || statSync(file).isDirectory())
      file = join(state.root, 'index.html')
    return send(200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream')
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    if (state.down) socket.destroy()
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  const bound = server.address().port
  return {
    origin: `http://127.0.0.1:${bound}`,
    state,
    /** Holds every answer to `path` (`*` for every path) until the function it returns is called. */
    hold(path = '*') {
      let release
      state.holding.set(path, new Promise((resolve) => (release = resolve)))
      return () => {
        state.holding.delete(path)
        release()
      }
    },
    /** Makes every answer to `path` take `ms`, until the function it returns is called. */
    slow(
      path,
      ms,
    ) {
      state.slow.set(path, ms)
      return () => state.slow.delete(path)
    },
    /** A refused connection, as when the device has no network. */
    async takeDown() {
      state.down = true
      for (const socket of sockets) socket.destroy()
      server.close()
    },
    async bringUp() {
      state.down = false
      await new Promise((resolve) => server.listen(bound, '127.0.0.1', resolve))
    },
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/**
 * Where Access sends a person without a session. Signing in sets the session cookie and sends them back to the
 * address they were going to (`redirect_url`), as Access does, or to the app's front page when it was given none;
 * cookies are not kept apart by port, so the app's server sees it.
 */
export async function startLogin() {
  const state = { returnTo: '' }
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://login')
    const wanted = url.searchParams.get('redirect_url')
    if (url.pathname === '/done') {
      res.writeHead(302, { 'set-cookie': 'CF_Authorization=ok; Path=/', location: wanted ?? `${state.returnTo}/` })
      return res.end()
    }
    const done = wanted ? `/done?redirect_url=${encodeURIComponent(wanted)}` : '/done'
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>Sign in</title><h1>Sign in</h1><a id="go" href="${done}">Sign in</a>`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
