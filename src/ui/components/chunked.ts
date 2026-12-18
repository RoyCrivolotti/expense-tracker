import { createElement, lazy, type ComponentType, type LazyExoticComponent, type ReactElement } from 'react'
import { loadPart } from '#src/boot/loadPart.ts'
import { recoverPage } from '../hooks/recoverPage'

export interface Chunked<P> {
  /** The component, drawn from its chunk. Goes inside a `ChunkBoundary`, which says so when the chunk does not come. */
  Component: (props: P) => ReactElement
  /** Asks for the chunk now. A failure is silent here, and whoever opens the part asks again. */
  prefetch: () => void
  /** What a render waits for (with `use`) to have the chunk, failing as drawing it would. Null once it is here. */
  ready: () => Promise<unknown> | null
}

/** Each part drops a failed draw here when it is asked for again. */
const failedDraws = new Set<() => void>()

/** The person asked again: every part that failed is loaded anew the next time it is drawn. */
export function forgetFailedParts(): void {
  for (const forget of failedDraws) forget()
  failedDraws.clear()
}

const together = new WeakMap<Promise<unknown>, Promise<unknown>>()

/** What a render waits for to have all of `parts`, as one wait: React pauses between one suspension and the next. */
export function partsReady(parts: readonly Pick<Chunked<never>, 'ready'>[]): Promise<unknown> | null {
  const waiting = parts.map((part) => part.ready()).filter((part) => part !== null)
  const [first] = waiting
  if (first === undefined) return null
  const all = together.get(first) ?? Promise.all(waiting)
  together.set(first, all)
  return all
}

/**
 * A component kept out of the start-up bundle, in a chunk of its own that the service worker precaches. Once the chunk
 * has arrived the component is drawn directly: a lazy component that has already loaded still suspends for a tick, and
 * that tick would show the Suspense fallback in place of the screen. Calling `prefetch` once the first screen is up means
 * the chunk is here before anyone opens the screen (from the service worker's cache, a few milliseconds), so nothing
 * shows in its place. Asking earlier, while the data loads, would compete with the data on a first visit.
 *
 * `loadPart` asks twice. When a part that is being drawn still does not come, the page may reload itself
 * (`recoverPage`), and otherwise the draw fails and keeps failing until the person asks again, so a missing file is
 * never asked for in a loop.
 */
export function chunked<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
  afresh?: (file: string) => Promise<unknown>,
): Chunked<P> {
  let loaded: ComponentType<P> | null = null
  let pending: Promise<{ default: ComponentType<P> }> | null = null
  let drawing: Promise<{ default: ComponentType<P> }> | null = null
  let Lazy: LazyExoticComponent<ComponentType<P>> | null = null
  const get = () => {
    pending ??= loadPart(load, afresh).then(
      (module) => {
        loaded = pick(module)
        return { default: loaded }
      },
      (error: unknown) => {
        pending = null
        throw error
      },
    )
    return pending
  }
  const draw = () => {
    drawing ??= get().catch(async (error: unknown) => {
      failedDraws.add(() => {
        drawing = null
        Lazy = null
      })
      await recoverPage()
      throw error
    })
    return drawing
  }
  return {
    Component: (props: P) => createElement(loaded ?? (Lazy ??= lazy(draw)), props),
    prefetch: () => {
      get().catch(() => undefined)
    },
    ready: () => (loaded ? null : draw()),
  }
}
