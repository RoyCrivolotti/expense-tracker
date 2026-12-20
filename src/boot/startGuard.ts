/**
 * Written into `index.html` itself (`vite.startGuard.ts`), so it runs when no other file of the app has loaded. It is what
 * stands between a person and a blank page: when a file the start needs fails, it reloads once, and then says so with a
 * button; when the start is only slow it says the same and goes when the app arrives. The start is over when the app is
 * drawn and its styles are there.
 */
import { CANT_REACH, TRY_AGAIN, WENT_WRONG } from './startMessages'
import { isPageLeaving, watchPageLeaving } from './pageLeaving'
import { GOING_MS, reloadOnce, reloadPage, reloadWouldHelp } from './pageReload'

/** A start with nothing on the screen for this long is told to the person. The files go on loading under it. */
export const START_WAIT_MS = 15_000
/** An error while the app starts is only told if nothing is on the screen a moment later. */
const ERROR_WAIT_MS = 1000
/**
 * How long a press on the button waits for a stylesheet before it goes on to a reload, which starts a slow one over and
 * loses what is typed under the message.
 */
const STYLES_WAIT_MS = 20_000

const MESSAGE_ID = 'start-message'

const STYLE =
  ':host{position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;justify-items:center;gap:16px;' +
  'padding:32px;text-align:center;font:16px/1.5 system-ui,sans-serif;background:#f7f7f5;color:#1a1a1a}' +
  'p{margin:0;max-width:24rem}button{font:inherit;font-weight:600;padding:8px 20px;min-height:44px;border-radius:999px;' +
  'border:1px solid currentColor;background:none;color:inherit;cursor:pointer}button[aria-disabled=true]{opacity:.6}' +
  'svg{position:absolute}' +
  '@media(prefers-color-scheme:dark){:host{background:#0f1115;color:#eef1f5}}'

/**
 * Nothing to see, and what makes the message seen. While a file is still on its way WebKit paints nothing until the page
 * holds enough to be worth it, which is some 200 letters or a drawing larger than an icon, and the message is neither.
 */
const PAINT_NOW = '<svg aria-hidden="true" width="64" height="64"></svg>'

const root = () => document.getElementById('root')
const started = (): boolean => Boolean(root()?.childElementCount)

/**
 * Whether an address is one of the app's own files. A browser extension, or the host, can add a script of its own to the
 * page, and the app starts without it.
 */
const isOurs = (address: string): boolean => address.startsWith(new URL('/assets/', window.location.href).href)

/** What a message asks of the guard that shows it. */
interface Start {
  /** Whether the app can be used, so the message may go. */
  ready: () => boolean
  /** Gets what it can of what is missing in the page, which loses nothing of what is under the message. */
  repair: () => Promise<void>
}

const setInert = (inert: boolean) => {
  const app = root()
  if (app) app.inert = inert
}

/**
 * In a shadow root: the app's own styles may be what failed, and whatever of them did load must not bend it. It goes by
 * itself when the app can be used after all.
 */
function say(
  message: string,
  { ready, repair }: Start,
): void {
  document.getElementById(MESSAGE_ID)?.remove()
  const host = document.createElement('div')
  host.id = MESSAGE_ID
  const inside = host.attachShadow({ mode: 'open' })
  // A sheet and not a `<style>`, which the page's Content-Security-Policy would not apply.
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(STYLE)
  inside.adoptedStyleSheets = [sheet]
  inside.innerHTML = `<p role="alert"></p><button type="button">${TRY_AGAIN}</button>${PAINT_NOW}`
  inside.querySelector('p')!.textContent = message
  const button = inside.querySelector('button')!
  const arrival = new MutationObserver(goWhenReady)
  function goWhenReady() {
    if (!ready()) {
      // An app that cannot be used yet is not for using from the keyboard either: what is typed would go with a reload.
      if (started()) setInert(true)
      return
    }
    arrival.disconnect()
    document.removeEventListener('load', goWhenReady, true)
    host.remove()
    setInert(false)
  }
  button.onclick = async () => {
    if (button.ariaDisabled === 'true') return
    button.ariaDisabled = 'true'
    await repair()
    const helps = host.isConnected && (await reloadWouldHelp())
    // The message went meanwhile: the app is there, and in use.
    if (!host.isConnected) return
    if (helps) {
      reloadPage()
      // Past it the reload brought nothing and has been called off.
      await new Promise((resolve) => setTimeout(resolve, GOING_MS))
    }
    button.ariaDisabled = 'false'
  }
  document.body.append(host)
  arrival.observe(root()!, { childList: true })
  // A stylesheet tells only its own element, and the window does not hear of one that loads.
  document.addEventListener('load', goWhenReady, true)
  goWhenReady()
}

/** The app's own stylesheets of the start that are not there, each with whether it has failed or is still on its way. */
type Missing = Map<HTMLLinkElement, 'failed' | 'coming'>

const SECOND_ASK = 'retry'

/** A stylesheet, unlike a module, can be asked for again in the same page. */
function askForStyleAgain(
  link: HTMLLinkElement,
  missing: Missing,
): void {
  const again = link.cloneNode() as HTMLLinkElement
  const address = new URL(link.href)
  address.searchParams.set(SECOND_ASK, String(Date.now()))
  again.href = address.href
  missing.delete(link)
  missing.set(again, 'coming')
  link.replaceWith(again)
}

/**
 * Keeps count of the start's stylesheets, whether or not the app is drawn by then: WebKit draws it without waiting for
 * them. One that fails is asked for once more, and `onFailed` is called when that fails too. All that `index.html` names are
 * there once it has been read, which is before any of the app runs. One that comes later is a part's, and `loadPart` answers
 * for it.
 */
function watchStyles(onFailed: () => void): Missing {
  const missing: Missing = new Map()
  let named: HTMLLinkElement[] | null = null
  document.addEventListener('readystatechange', () => {
    if (named) return
    named = [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].filter(({ href }) => isOurs(href))
    // One that has just failed has a sheet too, and its error is still to come.
    for (const link of named) if (!link.sheet && !missing.has(link)) missing.set(link, 'coming')
  })
  // The window does not hear of a file that loads.
  document.addEventListener(
    'load',
    ({ target }) => {
      const link = target as HTMLLinkElement
      // What `letPaint` did, undone on the sheet: for a change of the attribute WebKit would fetch the file again.
      if (missing.delete(link) && link.media) link.sheet!.media.mediaText = 'all'
    },
    true,
  )
  window.addEventListener(
    'error',
    ({ target }) => {
      if (!(target instanceof HTMLLinkElement) || target.rel !== 'stylesheet' || !isOurs(target.href)) return
      if (!new URL(target.href).searchParams.has(SECOND_ASK)) {
        if (named?.includes(target) ?? true) askForStyleAgain(target, missing)
      } else if (missing.has(target)) {
        missing.set(target, 'failed')
        onFailed()
      }
    },
    true,
  )
  return missing
}

/** Browsers show nothing of a page while a stylesheet it needs is on its way, and a message would not be seen either. */
function letPaint(missing: Missing): void {
  for (const link of missing.keys()) link.media = 'print'
}

/** Resolves when no stylesheet is on its way any more, or after `STYLES_WAIT_MS`. */
const stylesSettled = (missing: Missing): Promise<void> =>
  new Promise((resolve) => {
    const look = () => {
      if ([...missing.values()].includes('coming')) return
      for (const type of ['load', 'error']) document.removeEventListener(type, look, true)
      resolve()
    }
    for (const type of ['load', 'error']) document.addEventListener(type, look, true)
    setTimeout(resolve, STYLES_WAIT_MS)
    look()
  })

/**
 * Whether the person has pressed or typed anything in the app. Chromium shows it without its styles while it asks for them
 * again, so there can be something a reload would throw away.
 */
function watchUse(): () => boolean {
  let used = false
  for (const sign of ['click', 'input']) window.addEventListener(sign, () => (used ||= started()), true)
  return () => used
}

export function guardStart(build: string): void {
  let failing = false
  let scriptFailed = false
  const inUse = watchUse()
  watchPageLeaving(window, window.navigation)

  const fail = () => {
    if (failing) return
    failing = true
    setInert(true)
    void reloadOnce(build, inUse).then((reloading) => {
      // One that brought no page has been called off by then, and what is left here cannot be used.
      if (reloading) setTimeout(() => show(CANT_REACH), GOING_MS)
      else show(CANT_REACH)
    })
  }
  const failStyle = () => {
    // Leaving a page ends its requests, and a reload would take the place of where the person is going.
    if (isPageLeaving()) setTimeout(failStyle, GOING_MS)
    else fail()
  }
  const missing = watchStyles(failStyle)
  const start: Start = {
    ready: () => started() && missing.size === 0,
    repair: async () => {
      if (scriptFailed) return
      // What fails from now on is for the press to act on.
      failing = true
      // One still on its way is left to come: asked for again it would start over.
      for (const [link, state] of [...missing]) if (state === 'failed') askForStyleAgain(link, missing)
      await stylesSettled(missing)
    },
  }
  const show = (message: string) => {
    letPaint(missing)
    say(message, start)
  }
  const sayIfBlank = (message: string) => {
    // Without its styles an app that is drawn counts as blank: WebKit shows nothing of it until they have come or failed.
    if (!failing && (!started() || missing.size > 0)) show(message)
  }
  const onError = (event: Event) => {
    if (started()) return
    const { target } = event
    if (target instanceof HTMLScriptElement) {
      if (!isOurs(target.src)) return
      scriptFailed = true
      fail()
    } else if (event instanceof ErrorEvent && isOurs(event.filename))
      setTimeout(() => started() || sayIfBlank(WENT_WRONG), ERROR_WAIT_MS)
  }
  // A file that does not load tells only its own element, so the window hears of it on the way down.
  window.addEventListener('error', onError, true)
  setTimeout(() => sayIfBlank(CANT_REACH), START_WAIT_MS)
}
