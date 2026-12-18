/**
 * A static server that answers like Cloudflare Pages does for this app, and a stand-in for the page Access sends a
 * person to. What matters to a service worker is how they differ from a plain file server:
 *
 * - `/index.html` is a redirect to `/`.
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

/** What Pages sends with every file, `public/_headers` included. */
const FILE_HEADERS = { 'cache-control': 'public, max-age=0, must-revalidate', 'x-content-type-options': 'nosniff' }

/**
 * `root` can be changed while the server runs, which is a deploy. `failing` maps a path to how it fails: a status, `page`
 * for the app's page in the file's place (what Pages answers for a file it does not have), or `cut` for a connection that drops.
 * `down` makes every connection fail, and `requests` lists what the server was asked for. `api` maps an API path to the
 * JSON it answers with, or to a function of the URL that returns it (or a promise of it); any other API path is a 404.
 * `holding` maps a path, or `*` for every path, to a promise the answer waits for: a connection that takes the request
 * and says nothing until the promise settles, which `hold` makes. `navigate /` holds only loading the page there, and not
 * a request a page makes for the same address. `slow` maps a path to how long each answer to it
 * takes, for a connection that works and is slow. `signIn`, from `startSignIn` (`signIn.mjs`), makes it a host of the
 * app's own sign-in: what is in `api` is then answered only to someone with a live session, as the server would.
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
  }
  const sockets = new Set()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://site')
    const mode = req.headers['sec-fetch-mode'] ?? ''
    state.requests.push({ path: url.pathname, mode })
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
    const failing = state.failing.get(url.pathname)
    if (failing === 'cut') return req.socket.destroy()
    if (failing === 'page') {
      res.writeHead(200, { 'content-type': TYPES['.html'], ...FILE_HEADERS })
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
      res.writeHead(status, { 'content-type': type, ...FILE_HEADERS })
      res.end(body)
    }
    if (url.pathname === '/index.html') {
      res.writeHead(308, { location: '/' })
      return res.end()
    }
    if (signIn && url.pathname.startsWith('/api/')) {
      return signIn.serve(req, res, async () => {
        const answer = state.api.get(url.pathname)
        if (answer === undefined) return Response.json({ error: 'There is no API behind this server' }, { status: 404 })
        return Response.json(await (typeof answer === 'function' ? answer(url) : answer))
      })
    }
    if (url.pathname.startsWith('/api/')) {
      const answer = state.api.get(url.pathname)
      if (answer === undefined)
        return send(404, JSON.stringify({ error: 'There is no API behind this server' }), 'application/json')
      return Promise.resolve(typeof answer === 'function' ? answer(url) : answer).then((body) =>
        send(200, JSON.stringify(body), 'application/json'),
      )
    }
    let file = normalize(join(state.root, url.pathname === '/' ? 'index.html' : url.pathname))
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
