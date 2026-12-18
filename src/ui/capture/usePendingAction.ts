import { useEffect, useMemo, useState } from 'react'

/** How long an action can be taken back. Nothing is sent to the server until it ends. */
export const UNDO_MS = 10_000

/** How many actions wait out their undo at once. One more sends the oldest. */
export const MAX_HELD = 2

/** One thing the person did that has not been sent yet. */
export interface PendingAction {
  /** Sends it. Settles once the server has answered. */
  commit: () => Promise<void>
  /** Puts back what the action hid. */
  undo: () => void
  /** It can no longer be taken back, or just was: its Undo goes. */
  over?: () => void
  /** What it is about, by id. Undoing an action takes the later ones about any of the same with it. */
  touches?: readonly string[]
  /**
   * What the server compares or overwrites when it gets this action. Two with the same key are never on their way at
   * once, even as the page closes: the second goes once the first was answered.
   */
  inTurn?: string | undefined
  /** The `inTurn` of earlier actions this one waits for too, when only that order matters and not its own with others. */
  after?: string | undefined
}

const related = (
  a: PendingAction,
  b: PendingAction,
) => a.touches?.some((id) => b.touches?.includes(id)) ?? false

/** Whether an action waits for an earlier one to be answered even as the page closes. */
const waitsFor = (
  { inTurn, after }: PendingAction,
  earlier: PendingAction,
) => earlier.inTurn !== undefined && [inTurn, after].includes(earlier.inTurn)

/** The actions held and the ones on their way to the server, each oldest first. */
class Pending {
  private held: { action: PendingAction; timer: ReturnType<typeof setTimeout> }[] = []
  private sending: { action: PendingAction; started: boolean }[] = []
  private onDone: (() => void)[] = []

  hold = (action: PendingAction) => {
    while (this.held.length >= MAX_HELD) this.send(1)
    // A timer sends what is older too, so a timer that fires late never lets a newer action overtake.
    const timer = setTimeout(() => this.send(this.held.findIndex((h) => h.action === action) + 1), UNDO_MS)
    this.held.push({ action, timer })
  }

  /** Takes an action back, with the later ones about the same thing, newest first. False when it is not held. */
  undo = (action: PendingAction) => {
    const at = this.held.findIndex((h) => h.action === action)
    if (at < 0) return false
    const back = this.held.filter((h, i) => i === at || (i > at && related(action, h.action)))
    this.held = this.held.filter((h) => !back.includes(h))
    for (const { action: taken, timer } of back.reverse()) {
      clearTimeout(timer)
      taken.over?.()
      taken.undo()
    }
    return true
  }

  /** Sends everything held, each once the one before it has been answered. Resolves once the last one has been. */
  flush = (): Promise<void> => {
    this.send(this.held.length)
    return this.sending.length === 0 ? Promise.resolve() : new Promise((resolve) => this.onDone.push(resolve))
  }

  /** Starts every send at once, oldest first: a page that closes gets no answer to wait for. */
  close = () => {
    void this.flush()
    this.start(true)
  }

  private send(count: number) {
    for (const { action, timer } of this.held.splice(0, count)) {
      clearTimeout(timer)
      action.over?.()
      this.sending.push({ action, started: false })
    }
    this.start(false)
  }

  private start(closing: boolean) {
    for (const [i, next] of this.sending.entries()) {
      const ahead = this.sending.slice(0, i)
      const waits = closing ? ahead.some((a) => waitsFor(next.action, a.action)) : i > 0
      if (next.started || waits) continue
      next.started = true
      const answered = () => {
        this.sending = this.sending.filter((s) => s !== next)
        this.start(false)
        if (this.sending.length === 0) for (const done of this.onDone.splice(0)) done()
      }
      next.action.commit().then(answered, answered)
    }
  }
}

/**
 * Holds what the person did for `UNDO_MS` so it can be undone, then sends it, always oldest first. Each action has its
 * own time and its own Undo.
 */
export function usePendingAction() {
  const [pending] = useState(() => new Pending())
  const { hold, undo, flush, close } = pending

  useEffect(() => {
    const onHide = () => {
      // A hidden page runs on for a moment, so the sends keep their turns.
      if (document.visibilityState === 'hidden') void flush()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', close)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', close)
      close()
    }
  }, [flush, close])

  return useMemo(() => ({ hold, undo, flush }), [hold, undo, flush])
}
