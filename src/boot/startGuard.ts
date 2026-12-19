/**
 * Written into `index.html` itself (`vite.startGuard.ts`), so it runs when no other file of the app has loaded. It is what
 * stands between a person and a blank page: when a file the start needs fails, it reloads once, and then says so with a
 * button; when the start is only slow it says the same and goes when the app arrives.
 */
import { CANT_REACH, TRY_AGAIN, WENT_WRONG } from './startMessages'
import { reloadOnce, reloadPage, reloadWouldHelp } from './pageReload'

/** A start with nothing on the screen for this long is told to the person. The files go on loading under it. */
export const START_WAIT_MS = 15_000
/** An error while the app starts is only told if nothing is on the screen a moment later. */
const ERROR_WAIT_MS = 1000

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

const started = (): boolean => Boolean(document.getElementById('root')?.childElementCount)

/**
 * Whether an address is one of the app's own files. A browser extension, or the host, can add a script of its own to the
 * page, and the app starts without it.
 */
const isOurs = (address: string): boolean => address.startsWith(new URL('/assets/', window.location.href).href)

/**
 * In a shadow root: the app's own styles may be what failed, and whatever of them did load must not bend it. With
 * `untilStarted` it goes when the app is drawn; otherwise it stays over an app that is drawn without its styles.
 */
function say(
  message: string,
  untilStarted: boolean,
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
  button.onclick = async () => {
    if (button.ariaDisabled === 'true') return
    button.ariaDisabled = 'true'
    const helps = await reloadWouldHelp()
    // The message went meanwhile: the app is there, and in use.
    if (!host.isConnected) return
    if (helps) reloadPage()
    else button.ariaDisabled = 'false'
  }
  document.body.append(host)
  if (!untilStarted) return
  const root = document.getElementById('root')!
  const arrival = new MutationObserver(() => {
    if (!started()) return
    arrival.disconnect()
    host.remove()
  })
  arrival.observe(root, { childList: true })
}

/** A stylesheet, unlike a module, can be asked for again in the same page. */
function askForStylesAgain(
  link: HTMLLinkElement,
  failed: () => void,
): void {
  const again = link.cloneNode() as HTMLLinkElement
  const address = new URL(link.href)
  address.searchParams.set('retry', String(Date.now()))
  again.href = address.href
  again.onerror = failed
  link.replaceWith(again)
}

export function guardStart(build: string): void {
  let failing = false
  const fail = () => {
    if (failing) return
    failing = true
    // Without its styles the app is still drawn, and is not for using: what is typed in it would go with the reload.
    const root = document.getElementById('root')
    if (root) root.inert = true
    void reloadOnce(build).then((reloading) => {
      if (!reloading) say(CANT_REACH, false)
    })
  }
  const sayIfBlank = (message: string) => {
    if (!started() && !failing) say(message, true)
  }
  const onError = (event: Event) => {
    if (started()) return
    const { target } = event
    if (target instanceof HTMLScriptElement) {
      if (isOurs(target.src)) fail()
    }
    // Only the start's own: a part's stylesheet comes after the app is drawn, and `loadPart` answers for it.
    else if (target instanceof HTMLLinkElement) {
      if (target.rel === 'stylesheet' && isOurs(target.href) && !target.href.includes('retry='))
        askForStylesAgain(target, fail)
    } else if (event instanceof ErrorEvent && isOurs(event.filename))
      setTimeout(() => sayIfBlank(WENT_WRONG), ERROR_WAIT_MS)
  }
  // A file that does not load tells only its own element, so the window hears of it on the way down.
  window.addEventListener('error', onError, true)
  setTimeout(() => sayIfBlank(CANT_REACH), START_WAIT_MS)
}
