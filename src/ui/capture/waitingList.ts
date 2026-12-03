import type { ReviewView } from './reviewFields'
import { askedAbout, type Asked, type Pairs } from './samePair'
import type { SameSteps } from './sameSeed'

/**
 * The payments waiting for a look as an open form walks them: the list's latest views, in the list's order, less the
 * ones decided from the form. A saved payment stays in the views until the list is read again, and must not come back
 * under an arrow in the meantime. One put aside with "Don't add" leaves the views with the next views, and comes back
 * with them if it is undone; until those arrive it is left out here.
 */
export class WaitingList {
  private views: readonly ReviewView[] = []
  private pairs: Pairs = new Map()
  private answering: SameSteps['answer'] = () => null
  private readonly saved = new Set<string>()
  private aside = new Set<string>()
  private readonly listeners = new Set<() => void>()

  /**
   * The list's latest views. Tells whoever watches, so a form reads its place again. A saved payment is forgotten once
   * the list no longer has it. Until then it stays out of the arrows, even if the server took the save and still lists
   * it: the save said it was added, and showing it again would offer to add it twice.
   */
  set(
    views: readonly ReviewView[],
    pairs: Pairs = new Map(),
  ): void {
    this.views = views
    this.pairs = pairs
    this.aside = new Set()
    const listed = new Set(views.map((v) => v.rec.id))
    for (const id of this.saved) if (!listed.has(id)) this.saved.delete(id)
    this.tell()
  }

  saveOf(id: string): void {
    this.saved.add(id)
    this.tell()
  }

  putAside(id: string): void {
    this.aside.add(id)
    this.tell()
  }

  open(): ReviewView[] {
    return this.views.filter((v) => !this.saved.has(v.rec.id) && !this.aside.has(v.rec.id))
  }

  /** "Same payment?" about a payment, as the list has it now. */
  asked(id: string): Asked | null {
    const view = this.views.find((v) => v.rec.id === id)
    return view ? askedAbout(view, this.pairs) : null
  }

  /** How the list answers a question, as of its latest payments. */
  answerWith(answer: SameSteps['answer']): void {
    this.answering = answer
  }

  answer: SameSteps['answer'] = (...args) => this.answering(...args)

  watch = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener()
  }
}
