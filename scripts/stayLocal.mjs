/**
 * Keeps a check's browser on the local server. Blocking requests is not enough: WebKit on a Mac gives a link an app has
 * claimed (a shared shortcut's, say) to that app before any request is made, and a `shortcuts:` address never makes one.
 * Either opens the app on the computer running the check, with whatever the check made up inside the address. So a link
 * that leaves is stopped at its click, in the page, and noted for the check to compare with the one it expects. The same
 * goes for every frame in the page and every window it opens. `verify-stay-local.mjs` tries each way out.
 *
 * Still open, since nothing in the app does it: a link to a new window in a sandboxed frame that runs no scripts, a
 * frame from another local port that sends the page around it elsewhere, and in WebKit a page that says it is to be
 * refreshed at another address.
 */

/** Written into the page as text, like the function below, so neither may use anything from outside itself. */
export function isLocal(url) {
  const { protocol, hostname } = new URL(url)
  if (['about:', 'blob:', 'data:'].includes(protocol)) return true
  return ['http:', 'https:'].includes(protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
}

/**
 * Runs in the page before the app does, and in each of its frames and the windows it opens. `stopped` is the links
 * pressed, which went nowhere; `left` is every other way out that was tried, which no check expects: an address
 * assigned, a window opened from a script, a form sent, a frame given an address.
 */
export function stopLeaving(
  local,
  win = window,
  notes = { stopped: [], left: [] },
) {
  // Called again for a window that has it: one this page opened gets it here at once, and from the browser a moment later.
  if (win.__guardAgain) return win.__guardAgain(notes)
  const { document } = win

  // No event tells of a frame's first address, so a policy stops it. It is read from a `meta` in a `head` and stays when
  // they go, which leaves the page as it was. A context made with `bypassCSP` has no policy, and so not this part.
  const policy = ['frame-src', 'object-src']
    .map(
      (what) =>
        `${what} 'self' http://127.0.0.1:* http://localhost:* https://127.0.0.1:* https://localhost:* data: blob:`,
    )
    .join('; ')
  const meta = document.createElement('meta')
  meta.httpEquiv = 'Content-Security-Policy'
  meta.content = policy
  const head = document.createElement('head')
  head.append(meta)
  const root = document.documentElement ?? document.createElement('html')
  const isNew = !root.parentNode
  root.append(head)
  if (isNew) document.append(root)
  head.remove()
  if (isNew) root.remove()
  // Of a site it names the origin, and of an app's own address the scheme in WebKit and nothing in Chromium.
  const refused = (event) => {
    if (event.originalPolicy === policy) notes.left.push(event.blockedURI || 'an address in a frame')
  }

  const pressed = (event) => {
    const link = event.composedPath().find((el) => el.matches?.('a[href], area[href]'))
    const to = link && new URL(link.getAttribute('href'), document.baseURI).href
    if (!to || local(to)) return
    event.preventDefault()
    notes.stopped.push(to)
  }
  // A link that is not in the page is followed all the same, and its click passes no window to be stopped at.
  const click = win.HTMLElement.prototype.click
  win.HTMLElement.prototype.click = function () {
    const link = this.isConnected ? null : this.closest('a[href], area[href]')
    if (!link || local(link.href)) return click.call(this)
    notes.stopped.push(link.href)
  }
  const isAway = (to) => {
    const address = new URL(to, document.baseURI).href
    if (local(address)) return false
    notes.left.push(address)
    return true
  }
  // A window that still shows nothing is sent on with no `navigate`, so the one who opened it is given this in its place.
  const watched = (opened) => {
    const read = (
      from,
      name,
    ) => {
      const value = from[name]
      // A method asks for the real thing as its `this`; a class is left whole.
      return typeof value === 'function' && !value.prototype ? value.bind(from) : value
    }
    const location = new Proxy(
      {},
      {
        get: (
          _,
          name,
        ) =>
          ['assign', 'replace'].includes(name)
            ? (to) => isAway(to) || opened.location[name](to)
            : read(opened.location, name),
        set: (
          _,
          name,
          to,
        ) => {
          if (name !== 'href' || !isAway(to)) opened.location[name] = to
          return true
        },
      },
    )
    return new Proxy(opened, {
      get: (
        _,
        name,
      ) => (name === 'location' ? location : read(opened, name)),
      set: (
        _,
        name,
        to,
      ) => {
        if (name !== 'location' || !isAway(to)) opened[name] = to
        return true
      },
    })
  }
  const open = win.open.bind(win)
  win.open = (
    to = 'about:blank',
    ...rest
  ) => {
    if (isAway(to)) return null
    const opened = open(to, ...rest)
    if (!opened) return opened
    try {
      stopLeaving(local, opened, notes)
    } catch {
      // It already shows a page from another local port, which has a guard of its own.
    }
    return watched(opened)
  }
  // WebKit asks the Mac about a form's address before it says `navigate`, so a form is stopped as it is sent.
  const sentAway = (
    form,
    button,
  ) => isAway((button ?? form).getAttribute(button ? 'formaction' : 'action') ?? '')
  const sent = (event) => {
    const button = event.submitter?.hasAttribute('formaction') ? event.submitter : undefined
    if (sentAway(event.target, button)) event.preventDefault()
  }
  const submit = win.HTMLFormElement.prototype.submit
  win.HTMLFormElement.prototype.submit = function () {
    if (!sentAway(this)) submit.call(this)
  }
  const navigated = (event) => {
    if (isAway(event.destination.url)) event.preventDefault()
  }

  const listen = () => {
    win.__leaving = notes
    for (const [name, heard] of [
      ['click', pressed],
      ['submit', sent],
      ['securitypolicyviolation', refused],
    ]) {
      // Taken off first: in a window opened a moment ago Chromium calls none of those added before the page's script runs.
      win.removeEventListener(name, heard, true)
      win.addEventListener(name, heard, true)
    }
    win.navigation?.addEventListener('navigate', navigated)
  }
  listen()
  // Writing a document anew takes every listener off its window.
  for (const write of ['open', 'write', 'writeln']) {
    const was = win.Document.prototype[write]
    win.Document.prototype[write] = function (...args) {
      const result = was.apply(this, args)
      listen()
      return result
    }
  }
  // What a window tried is noted where it was opened, which is still there once it has closed.
  win.__guardAgain = (shared) => {
    notes = shared
    listen()
  }
}

/** The pages asked for elsewhere, per context: what the guard in the page did not see. */
const requested = new WeakMap()

/** Call before the context's first page. */
export async function stayLocal(context) {
  const pages = []
  requested.set(context, pages)
  await context.addInitScript({ content: `(${stopLeaving})(${isLocal})` })
  await context.route(
    (url) => !isLocal(url.href),
    (route) => {
      if (route.request().isNavigationRequest()) pages.push(route.request().url())
      return route.abort()
    },
  )
}

/** What has tried to leave the page, its frames and the windows open beside it since this was last asked. */
export async function leaving(page) {
  const nothing = { stopped: [], left: [] }
  const take = (frame) =>
    frame.evaluate(() => ({
      stopped: window.__leaving.stopped.splice(0),
      left: window.__leaving.left.splice(0),
    }))
  const context = page.context()
  const beside = [page, ...context.pages().filter((other) => other !== page)]
    .flatMap((each) => each.frames())
    .filter((frame) => frame !== page.mainFrame())
  const noted = [
    // Throws where the page has no guard.
    await take(page.mainFrame()),
    // A frame can go while it is asked, and in WebKit one whose address was refused never answers.
    ...(await Promise.all(
      beside.map((frame) =>
        Promise.race([take(frame).catch(() => nothing), new Promise((done) => setTimeout(done, 1_000, nothing))]),
      ),
    )),
  ]
  return {
    stopped: noted.flatMap((each) => each.stopped),
    left: [...noted.flatMap((each) => each.left), ...requested.get(context).splice(0)],
  }
}
