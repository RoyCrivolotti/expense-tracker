import { useEffect } from 'react'

/**
 * The one place that decides whether a reload for a new app version may happen now.
 *
 * A deploy replaces the service worker, and the app then reloads itself. A reload throws away whatever is typed, so
 * anything that can hold typing takes a hold here, and the reload waits until the last hold is released. There are two
 * kinds of hold. A surface takes one by being mounted: every dialog and popover through its focus trap, and a form that is
 * drawn in the page directly, so nothing has to remember to release on save or discard. Read-only sheets hold too, on
 * purpose, to keep that one rule, save for one that only says a part did not load, which a reload is the cure for. A text field takes one while it has focus (`trackTypingFocus`), which covers fields that are
 * always on screen, such as the settings.
 *
 * Holds survive the app going to the background. Reloading then would still discard what is typed, and the person finds
 * it as they left it; the reload runs when they close the form or leave the field, or as they next leave the app if they
 * have used it since they came back (`trackUse`).
 */
interface Hold {
  /** The person is asked before a reload of their own drops it (`LeaveGuardProvider`). */
  asked: boolean
}

const holds = new Set<Hold>()
let pending: (() => void) | null = null
/** The app has been used since somebody came back to it. */
let inUse = false
let pollTimer: ReturnType<typeof setInterval> | undefined
let reconcileFocus: () => void = () => undefined

function runPending() {
  reconcileFocus()
  if (holds.size > 0 || inUse || !pending) {
    // A focused field that is removed from the page fires no blur, so while a reload waits, look again now and then.
    if (pending && !pollTimer) pollTimer = setInterval(runPending, 1000)
    return
  }
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = undefined
  const run = pending
  pending = null
  run()
}

/** Takes a hold. The returned function releases it, once, and runs a held reload if it was the last. */
export function holdUpdateReload({ asked = false }: Partial<Hold> = {}): () => void {
  const hold = { asked }
  holds.add(hold)
  return () => {
    if (holds.delete(hold)) runPending()
  }
}

/** Whether a reload would throw something away: what `isAnythingOpen` counts, or edits that are `asked` about. */
export function isReloadHeld(): boolean {
  reconcileFocus()
  return holds.size > 0
}

/**
 * Whether anything that can hold typing is open now, or being typed in, that nobody asks about before the page goes.
 * `besides` lists what does not count (`openNow`): what somebody who asked for a reload could see they were leaving.
 */
export function isAnythingOpen(besides: ReadonlySet<object> = new Set()): boolean {
  reconcileFocus()
  return [...holds].some((hold) => !hold.asked && !besides.has(hold))
}

/** What is open now, to tell it later from what has been opened since. */
export function openNow(): ReadonlySet<object> {
  reconcileFocus()
  return new Set(holds)
}

/**
 * Runs `reload` now when nothing is open and nobody is using the app they came back to (`trackUse`), otherwise once that
 * is over. Asking twice reloads once.
 */
export function reloadWhenNothingOpen(reload: () => void): void {
  pending ??= reload
  runPending()
}

/** Holds a held reload back for as long as the caller stays mounted, and only while `holding` if that is given. */
export function useHoldUpdateReload(holding = true): void {
  useEffect(() => (holding ? holdUpdateReload() : undefined), [holding])
}

/**
 * Keeps a reload from coming while somebody is using the app they came back to. A new version is looked for as they come
 * back and can take many seconds to arrive on a slow connection, and the page that loads opens on the Dashboard, wherever
 * they have got to by then. So from their first press the reload waits until they leave the app. It is no hold: nothing
 * would be lost, so a reload they ask for or are waiting on does not mind it. Before the first return it is not counted,
 * because the update a launch finds comes with the launch. Returns a function that stops listening.
 */
export function trackUse(doc: Document = document): () => void {
  let cameBack = false
  const onUse = () => {
    inUse = cameBack
  }
  const onTurn = () => {
    cameBack = true
    inUse = false
    runPending()
  }
  for (const sign of ['pointerdown', 'keydown', 'wheel']) doc.addEventListener(sign, onUse, true)
  doc.addEventListener('visibilitychange', onTurn)
  return () => {
    inUse = false
    for (const sign of ['pointerdown', 'keydown', 'wheel']) doc.removeEventListener(sign, onUse, true)
    doc.removeEventListener('visibilitychange', onTurn)
  }
}

const NOT_TEXT = new Set([
  'button',
  'checkbox',
  'radio',
  'range',
  'submit',
  'reset',
  'image',
  'file',
  'color',
  'hidden',
])

/** A field where typing can be lost: not a button, a checkbox or a slider. */
export function isTextEntry(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el instanceof HTMLTextAreaElement) return !el.readOnly
  if (el instanceof HTMLInputElement) return !NOT_TEXT.has(el.type) && !el.readOnly
  // The attribute as well as the property, which jsdom does not implement.
  return (
    el.isContentEditable || ['', 'true', 'plaintext-only'].includes(el.getAttribute('contenteditable') ?? 'inherit')
  )
}

/**
 * Holds while focus is in a text-entry field, wherever it is on screen. The hold is one, however many fields focus passes
 * through, and a sheet's own hold counts separately, so a field inside an open sheet adds nothing that outlives it.
 * Returns a function that stops listening.
 */
export function trackTypingFocus(doc: Document = document): () => void {
  let release: (() => void) | null = null
  const sync = () => {
    const typing = isTextEntry(doc.activeElement) && doc.activeElement?.isConnected === true
    if (typing && !release) release = holdUpdateReload()
    else if (!typing && release) {
      const done = release
      release = null
      done()
    }
  }
  reconcileFocus = sync
  doc.addEventListener('focusin', sync)
  doc.addEventListener('focusout', () => queueMicrotask(sync))
  return () => {
    doc.removeEventListener('focusin', sync)
    reconcileFocus = () => undefined
    release?.()
  }
}

/** For tests: forgets every hold and any waiting reload. */
export function resetUpdateReloadHoldForTests(): void {
  holds.clear()
  pending = null
  inUse = false
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = undefined
  reconcileFocus = () => undefined
}
