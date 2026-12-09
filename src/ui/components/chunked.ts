import { createElement, lazy, type ComponentType, type ReactElement } from 'react'

export interface Chunked<P> {
  /** The component, drawn from its chunk. */
  Component: (props: P) => ReactElement
  /** Asks for the chunk now. A failure is silent here; the draw then fails the same way and its boundary says so. */
  prefetch: () => void
}

/** The file an `() => import('…')` asks for, read from its own text: after a build, the chunk's hashed name. */
export function importedFile(load: () => unknown): string | null {
  return /import\(\s*[`'"]([^`'"]+)[`'"]/.exec(load.toString())?.[1] ?? null
}

/**
 * The same file at an address the browser has not seen. WebKit can keep a failed fetch of a module file for the rest of
 * the tab, across reloads, and answer every later import of it with the failure without asking the server; any other
 * address is fetched. The name is this build's own, so an old page never mixes in another build's code: after a deploy
 * the file is gone and this fails too, and the boundary offers the reload that fetches the new build.
 */
export function importAfresh(file: string): Promise<unknown> {
  const url = new URL(file, import.meta.url)
  url.searchParams.set('retry', String(Date.now()))
  return import(/* @vite-ignore */ url.href)
}

/**
 * A component kept out of the start-up bundle, in a chunk of its own that the service worker precaches. Once the chunk
 * has arrived the component is drawn directly: a lazy component that has already loaded still suspends for a tick, and
 * that tick would show the Suspense fallback in place of the screen. Calling `prefetch` once the first screen is up means
 * the chunk is here before anyone opens the screen (from the service worker's cache, a few milliseconds), so nothing
 * shows in its place. Asking earlier, while the data loads, would compete with the data on a first visit.
 *
 * The chunk is asked for once per page: if the import fails, once more at a fresh address (`importAfresh`), and a
 * failure after that is kept, so a missing file is never asked for in a loop. A browser remembers a failed import for
 * as long as the page is open, so after that only a reload fetches it again. The smaller files a chunk imports keep their
 * addresses, so when one of those is what failed, WebKit can keep the failure even across a reload, until the app is
 * opened afresh.
 */
export function chunked<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
  // Tests only: a test runner imports by its own rules, not by address.
  afresh: (file: string) => Promise<unknown> = importAfresh,
): Chunked<P> {
  let loaded: ComponentType<P> | null = null
  let pending: Promise<{ default: ComponentType<P> }> | null = null
  const component = (module: M | undefined) => {
    // A failed import can also resolve to nothing: the reload on a chunk error cancels Vite's error, which then resolves.
    const found = module ? pick(module) : undefined
    if (!found) throw new Error('The chunk has no such component')
    return found
  }
  const get = () => {
    pending ??= load()
      .then(component)
      .catch((error: unknown) => {
        const file = importedFile(load)
        if (!file) throw error
        return afresh(file).then((module) => component(module as M))
      })
      .then((found) => {
        loaded = found
        return { default: found }
      })
    return pending
  }
  const Lazy = lazy(get)
  return {
    Component: (props: P) => createElement(loaded ?? Lazy, props),
    prefetch: () => {
      get().catch(() => undefined)
    },
  }
}
