/**
 * Loading the page again after one of its files did not load. A browser remembers a failed module for as long as the page
 * is open, so only a new page can ask for it again at the same address. Bundled twice: into the app, and into the script
 * written in `index.html` (`startGuard.ts`), which runs when the app itself did not load. So it imports nothing.
 */

/** The builds whose one automatic reload this tab has used, in one string. The app and the start guard share it. */
const FLAG = 'chunk-reload-build'

/** How long the server has to answer before a reload is held to be no use. */
const ANSWER_MS = 8000

const FILES = 'script[type=module][src], link[rel=modulepreload], link[rel=stylesheet]'

const ask = (
  address: string,
  how: RequestInit,
): Promise<Response> =>
  // Behind Cloudflare Access an ended session is a redirect to another site, which a page cannot follow and a reload can.
  fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(ANSWER_MS), ...how })

/**
 * Whether a reload would open the app: the server answers for the page, or with no answer a service worker does. Without
 * this a reload with no network, on a first visit, would put the browser's own error in place of whatever still works,
 * and one from a server in trouble its error page, which the worker passes on as it is.
 *
 * It also asks again for every file the page has named. WebKit keeps the answer it got for a preloaded file across
 * reloads, a failure included, and then never asks the server for it again; a request that goes past its cache replaces
 * what it kept. A file it already has costs an empty 304.
 */
export async function reloadWouldHelp(): Promise<boolean> {
  const files = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(FILES)].map((file) =>
    'src' in file ? file.src : file.href,
  )
  const page = ask(window.location.href, { method: 'HEAD', cache: 'no-store' }).then(
    (answer) => answer.status < 500,
    () => Boolean(navigator.serviceWorker?.controller),
  )
  await Promise.allSettled(files.map((file) => ask(file, { cache: 'no-cache' }).then((answer) => answer.arrayBuffer())))
  return page
}

/** How long a reload has to bring the next page. Past it this one stays, and can be used again. */
export const GOING_MS = 10_000

let callOff: ReturnType<typeof setTimeout> | undefined

/**
 * Loads the page again. Until the server answers, the old page is still there, and what somebody typed in it would go
 * with it, so it takes no input meanwhile. A reload that brings nothing is called off before the page is given back.
 */
export function reloadPage(): void {
  document.body.inert = true
  // WebKit goes on sending keys to what had the focus.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  // One asked for again has its own time: the page may have been suspended for longer than the first one's.
  clearTimeout(callOff)
  callOff = setTimeout(() => {
    window.stop()
    document.body.inert = false
  }, GOING_MS)
  window.location.reload()
}

/** Every build, not the last: while a deploy spreads a server can hand out two in turn, and each would look new again. */
const buildsUsed = (): string[] => (window.sessionStorage.getItem(FLAG) ?? '').split(' ')

const used = (build: string): boolean => {
  try {
    return buildsUsed().includes(build)
  } catch {
    // Nothing would stop a loop.
    return true
  }
}

/**
 * Reloads by itself, once per build in a tab: a file that still fails after it is left for the person to ask for, while
 * the next deploy gets its own go. True when the page is on its way out. `held` says whether a reload would now throw away
 * something the person is in the middle of.
 */
export async function reloadOnce(
  build: string,
  held: () => boolean = () => false,
  reload: () => void = reloadPage,
): Promise<boolean> {
  if (used(build) || held() || !(await reloadWouldHelp()) || used(build) || held()) return false
  try {
    window.sessionStorage.setItem(FLAG, [...buildsUsed(), build].join(' ').trim())
  } catch {
    return false
  }
  reload()
  return true
}
