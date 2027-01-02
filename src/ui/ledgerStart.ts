import type { RefObject } from 'react'
import { COPY_LOOK_UP_MS, LEDGER_ANSWER_MS, NO_ANSWER, within } from '../data/answerLimits'
import { isAccessDenied, isOwnSignInWanted, isSignInWanted } from '../data/apiClient'
import type { LedgerSession } from '../data/ledgerSession'
import { forgetLedgerSnapshot, loadLedgerSnapshot } from '../data/ledgerSnapshot'
import { reason } from '../data/reason'
import type { RefreshOutcome } from './expenseModel'
import { type Phase, keep, viewAndKeep } from './useLedgerLoad'

const isOnline = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine)

const OFFLINE = 'You are offline and no saved data is available.'

/**
 * A store that has not handed the copy over by now does not hold the start up: the server is asked without it. A copy
 * that comes later is still shown if the start is not reading the server meanwhile, as when the sign-in has ended or
 * there is no network: it is all there is, and the screen would otherwise say there is nothing.
 */
const COPY_WAIT_MS = 1000
/**
 * How long, from its start, a start that cannot read the server waits for a copy the store is slow with before it says
 * there is nothing: as long as the sign-in screen looks for one, which is likely to have found it.
 */
const LATE_COPY_MS = COPY_LOOK_UP_MS
/**
 * The pauses before the server is asked again who is signed in, for a read that was not sent, and so how often: one tab
 * signing in needs one and a third needs another. A browser that cannot write down who is signed in would never send it.
 */
const ASK_AGAIN_MS = [0, 250, 500, 1000]
const LATE = Symbol('late')
type Copy = Awaited<ReturnType<typeof loadLedgerSnapshot>>

export interface StartOptions {
  owner: string | undefined
  /**
   * True while the server has not said who is signed in and the owner is the person a saved copy names: the copy is
   * shown and the server is not read, since what it answered would be kept under a name nobody has confirmed.
   */
  standIn: boolean
  /**
   * Asks the server who is signed in, and resolves true when it names the owner: while another tab is finishing a
   * sign-in, only once that is over. Undefined where no tab can sign someone in, at the old address.
   */
  confirm: () => (() => Promise<boolean>) | undefined
  /**
   * The server refused the person (a 401 or 403), whose copy is already forgotten and nothing of it shown, or said their
   * session has run out, which leaves both: whoever checks access asks it again.
   */
  onRefused: () => void
}

export interface StartState {
  alive: RefObject<boolean>
  setPhase: (phase: Phase) => void
  setFailure: (failure: string | undefined) => void
  setSnapshotAt: (savedAt: string | undefined) => void
  setCatchingUp: (catchingUp: boolean) => void
  setRefreshOutcome: (outcome: RefreshOutcome) => void
}

/**
 * Opens the ledger for an owner. Their saved copy is shown at once when there is one, read-only as it is with no
 * network, and the server is read behind it: the screens change to what it answers when it does, and stay on the copy
 * when it does not. With no copy the read is the open, and the loading screen stays until it answers. Either way the
 * wait has a limit (`LEDGER_ANSWER_MS`), after which the app says the server did not answer, on the copy or on the
 * screen that offers to try again. The read is not ended by it, so an answer that comes later still opens the app.
 * One read is out at a time: trying again, or refreshing, while it is on its way waits for it, since its answer is the
 * soonest there is and a second read would only come later.
 *
 * A write is not possible against the copy: the session refuses one while what it holds is a copy, and the screens
 * offer none (`readOnly`), until the server's rows have replaced it.
 */
export class LedgerStart {
  private live = true
  private waitingForServer: boolean
  private onCopy = false
  /** True once the server's ledger has been read: a copy is never shown over it. */
  private landed = false
  /** The read of the server that is on its way, if one is: true when it brought the ledger. */
  private out: Promise<boolean> | null = null
  private limit: ReturnType<typeof setTimeout> | undefined
  /** True once the start has shown what it can without the server and waits to be told it may read. */
  private waited = false
  /** True while the copy has never said that the server could not be reached: something else said why it was shown. */
  private quiet = false
  private readonly session: LedgerSession
  private readonly owner: string | undefined
  private readonly confirm: StartOptions['confirm']
  private readonly onRefused: () => void
  private readonly state: StartState

  constructor(
    session: LedgerSession,
    { owner, standIn, confirm, onRefused }: StartOptions,
    state: StartState,
  ) {
    this.session = session
    this.owner = owner
    this.confirm = confirm
    this.onRefused = onRefused
    this.state = state
    this.waitingForServer = standIn
    state.alive.current = true
    void this.begin()
  }

  /**
   * The server has said the owner is the person signed in: the ledger is read, behind the copy if one is shown. `quiet`
   * says that the copy was shown because their sign-in had ended, so the read behind it is like the one at a start.
   */
  confirmed = (quiet = false): void => {
    const reads = this.waitingForServer && this.live && this.waited && !this.out && isOnline()
    this.waitingForServer = false
    if (!reads) {
      if (quiet && !this.out) this.state.setCatchingUp(false)
      return
    }
    this.quiet = quiet
    if (!this.onCopy) this.wait()
    void this.read()
  }

  /**
   * Try again, from the screen a start that failed leaves. The wait shows again; a read that is still on its way is
   * waited for, and one that failed is made again.
   */
  again = (): void => {
    if (!this.live) return
    this.wait()
    if (this.out) this.arm(false)
    else void this.begin()
  }

  /** The read on its way, for a refresh to wait for rather than read a second time. */
  pending = (): Promise<boolean> | null => this.out

  stop = (): void => {
    this.live = false
    this.state.alive.current = false
    clearTimeout(this.limit)
  }

  private wait(): void {
    this.state.setFailure(undefined)
    this.state.setPhase('loading')
  }

  private fail(message: string): void {
    this.state.setFailure(message)
    this.state.setPhase('error')
  }

  private async begin(): Promise<void> {
    const copy = await this.restore()
    if (copy === true) this.onCopy = true
    if (!this.live) return
    if (this.waitingForServer || !isOnline()) {
      this.waited = true
      // The loading screen stays while a copy is on its way: it is all the screen can show.
      if (copy !== false && copy !== true) await within(copy.late, LATE_COPY_MS - COPY_WAIT_MS, undefined)
      if (this.live && !this.onCopy && !this.out && !this.landed) this.fail(isOnline() ? NO_ANSWER : OFFLINE)
      return
    }
    await this.read()
  }

  private read(): Promise<boolean> {
    this.out = this.readOnce()
    return this.out
  }

  /** Starts the limit of a wait, on the copy or on the loading screen. */
  private arm(copy: boolean): void {
    clearTimeout(this.limit)
    this.limit = setTimeout(() => this.unanswered(copy), LEDGER_ANSWER_MS)
  }

  /** True when the copy is shown, false when there is none to show, and the copy still on its way when the store is slow. */
  private async restore(): Promise<boolean | { late: Promise<void> }> {
    if (!this.owner) return false
    const stored = loadLedgerSnapshot(this.owner)
    const snapshot = await within<Copy | typeof LATE>(stored, COPY_WAIT_MS, LATE)
    if (snapshot !== LATE) return this.show(snapshot)
    // Looked at once the start has gone on without it: by then it is waiting, reading or opened.
    const late = stored.then((copy) => {
      if (this.waited && !this.out && !this.landed && !this.onCopy) this.onCopy = this.show(copy)
    })
    return { late }
  }

  private show(snapshot: Copy): boolean {
    if (!snapshot || !this.live) return false
    // Said before the copy is drawn: a copy the server is about to be read for never says it could not be reached.
    this.state.setCatchingUp(!this.waitingForServer && isOnline())
    this.session.restore(snapshot.held, snapshot.viewed, snapshot.series)
    this.state.setSnapshotAt(snapshot.savedAt)
    this.state.setPhase('ready')
    return true
  }

  private async readOnce(): Promise<boolean> {
    const { session, state } = this
    const copy = this.onCopy
    const before = session.getState()
    // A copy that has been waiting already says the server could not be reached, and says so until it answers.
    state.setCatchingUp(copy && (!this.waited || this.quiet))
    this.quiet = false
    this.arm(copy)
    try {
      await this.ledger(copy)
    } catch (error) {
      if (this.live) this.failed(error, copy)
      return false
    } finally {
      clearTimeout(this.limit)
      this.out = null
    }
    keep(session, this.owner)
    this.landed = true
    if (!this.live) return true
    this.onCopy = false
    state.setCatchingUp(false)
    state.setFailure(undefined)
    state.setPhase('ready')
    if (copy) this.landedBehindCopy(before)
    return true
  }

  /**
   * The ledger, read again after a read that was not sent because another tab was signing someone in
   * (`hasChangedHands`): that is no word on this person. The wait for it is part of the read, so the limit runs on.
   * When every read is refused though the server names them each time, the last refusal stands as any other does.
   */
  private async ledger(copy: boolean): Promise<void> {
    const read = () => (copy ? this.session.refresh() : this.session.open())
    for (const pause of ASK_AGAIN_MS) {
      try {
        return await read()
      } catch (error) {
        if (!isSignInWanted(error) || isOwnSignInWanted(error)) throw error
        if (pause) await new Promise((resolve) => setTimeout(resolve, pause))
        const confirm = this.confirm()
        if (!confirm || !this.live) throw error
        // Whatever else the server says of the person is the gate's to show, which has heard it too.
        if (!(await confirm())) throw new Error(NO_ANSWER, { cause: error })
        if (!this.live) throw error
        this.arm(copy)
      }
    }
    return read()
  }

  /** The limit passed. The copy says the server could not be reached; with none, the screen that offers to try again does. */
  private unanswered(copy: boolean): void {
    if (!this.live) return
    if (copy) this.state.setCatchingUp(false)
    else this.fail(NO_ANSWER)
  }

  private failed(
    error: unknown,
    copy: boolean,
  ): void {
    this.state.setCatchingUp(false)
    if (isAccessDenied(error)) {
      if (this.owner) void forgetLedgerSnapshot(this.owner)
      this.fail(reason(error))
      this.onRefused()
      return
    }
    if (!copy) this.fail(reason(error))
    if (isSignInWanted(error)) this.onRefused()
  }

  /** What the server's answer changed is said, and the month the screens moved to meanwhile is read if it is not held. */
  private landedBehindCopy(before: ReturnType<LedgerSession['getState']>): void {
    const now = this.session.getState()
    const revision = before.held?.revision ?? null
    if (revision === null || now.held?.revision !== revision) this.state.setRefreshOutcome('ok')
    if (now.viewed !== before.viewed) void viewAndKeep(this.session, this.owner, now.viewed)
  }
}
