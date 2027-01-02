/**
 * Keeps a check's browser on the local server. Blocking requests is not enough: WebKit on a Mac gives a link an app has
 * claimed (a shared shortcut's, say) to that app before any request is made, and a `shortcuts:` address never makes one.
 * Either opens the app on the computer running the check, with whatever the check made up inside the address. So a link
 * that leaves is stopped at its click, in the page, and noted for the check to compare with the one it expects.
 *
 * Still open, since nothing in the app does it: a frame given such an address, and what is pressed inside a frame.
 */

/** Written into the page as text, like the function below, so neither may use anything from outside itself. */
export function isLocal(url) {
  const { protocol, hostname } = new URL(url)
  if (['about:', 'blob:', 'data:'].includes(protocol)) return true
  return ['http:', 'https:'].includes(protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
}

/**
 * Runs in the page before the app does. `stopped` is the links pressed, which went nowhere; `left` is every other way
 * out that was tried, which no check expects: an address assigned, a window opened from a script, a form sent.
 */
export function stopLeaving(local) {
  const stopped = []
  const left = []
  window.__leaving = { stopped, left }
  window.addEventListener(
    'click',
    (event) => {
      const link = event.composedPath().find((el) => el instanceof Element && el.matches('a[href], area[href]'))
      const to = link && new URL(link.getAttribute('href'), document.baseURI).href
      if (!to || local(to)) return
      event.preventDefault()
      stopped.push(to)
    },
    true,
  )
  // A link that is not in the page is followed all the same, and its click passes no window to be stopped at.
  const click = HTMLElement.prototype.click
  HTMLElement.prototype.click = function () {
    const link = this.isConnected ? null : this.closest('a[href], area[href]')
    if (!link || local(link.href)) return click.call(this)
    stopped.push(link.href)
  }
  const open = window.open.bind(window)
  window.open = (
    to = 'about:blank',
    ...rest
  ) => {
    const address = new URL(to, document.baseURI).href
    if (local(address)) return open(to, ...rest)
    left.push(address)
    return null
  }
  // WebKit asks the Mac about a form's address before it says `navigate`, so a form is stopped as it is sent.
  const sentAway = (
    form,
    button,
  ) => {
    const to = new URL((button ?? form).getAttribute(button ? 'formaction' : 'action') ?? '', document.baseURI).href
    if (local(to)) return false
    left.push(to)
    return true
  }
  window.addEventListener(
    'submit',
    (event) => {
      const button = event.submitter?.hasAttribute('formaction') ? event.submitter : undefined
      if (sentAway(event.target, button)) event.preventDefault()
    },
    true,
  )
  const submit = HTMLFormElement.prototype.submit
  HTMLFormElement.prototype.submit = function () {
    if (!sentAway(this)) submit.call(this)
  }
  window.navigation?.addEventListener('navigate', (event) => {
    if (local(event.destination.url)) return
    event.preventDefault()
    left.push(event.destination.url)
  })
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

/** What has tried to leave the page since this was last asked. */
export async function leaving(page) {
  const { stopped, left } = await page.evaluate(() => ({
    stopped: window.__leaving.stopped.splice(0),
    left: window.__leaving.left.splice(0),
  }))
  return { stopped, left: [...left, ...requested.get(page.context()).splice(0)] }
}
