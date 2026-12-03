import type { SeriesFit } from '#src/domain/capture/seriesMatch.ts'
import type { SeedCard, SeedCardBill, SeedIntro, TransactionSeed } from '../actions'
import type { SeedMute } from '../seedQueue'
import { quotedWording } from '../settings/mutedWording'
import type { CardBillDraft } from './cardBillSeed'
import type { ReviewView } from './reviewFields'
import { seedOf } from './reviewFields'
import { dueOn } from './reviewFormat'
import { sameSeed, type SameSteps } from './sameSeed'
import type { WaitingList } from './waitingList'

/** What a queued form does beyond showing its payment: the person's choices. */
export interface QueueSteps {
  dontAdd: (view: ReviewView) => void
  rememberFor: (view: ReviewView) => SeedCard['remember']
  /** Opens the form on the payment filled from one of the series its hint offers, which the person picked. */
  choose: (
    view: ReviewView,
    series: SeriesFit,
  ) => void
  /** What the form says above its fields for this payment: the bank's message and why it needs a look. */
  intro: (view: ReviewView) => SeedIntro
  /** The block that marks a card's bill, for a payment the person may call one. */
  cardBill?: (view: ReviewView) => CardBillDraft | undefined
  /** "Same payment?" about the payment, wherever the list has it. */
  same?: SameSteps
  /** Mutes the wording of the payment's notification, and puts the payment aside. */
  mute?: (
    view: ReviewView,
    templateId: string,
    confirmed: boolean,
  ) => void
}

/** The series a payment may be, when more than one fits, as the form offers them: the person picks, never the app. */
function choiceOf(
  view: ReviewView,
  choose: QueueSteps['choose'],
): Pick<TransactionSeed, 'seriesChoice'> {
  if (view.hint?.kind !== 'choose') return {}
  return {
    seriesChoice: view.hint.series.map((s) => ({
      seriesKey: s.seriesKey,
      label: `${s.description}, ${dueOn(s.usualDate)}`,
      pick: () => choose(view, s),
    })),
  }
}

/** How a queued form moves on: what it puts aside, which form comes next, and how to open it. */
interface Leaving {
  id: string
  list: WaitingList
  successor: (also: readonly string[]) => ReviewView | undefined
  open: (view: ReviewView | undefined) => TransactionSeed | undefined
}

/**
 * The card-bill block of a queued form: marking puts the payment and the others it takes aside, as "Don't add" does,
 * and hands back the form for the payment that takes their place.
 */
function queuedCardBill(
  draft: CardBillDraft | undefined,
  { id, list, successor, open }: Leaving,
): SeedCardBill | undefined {
  return (
    draft && {
      ...draft,
      mark: (
        card,
        paidOn,
        others,
      ) => {
        const following = successor(others)
        for (const gone of [id, ...others]) list.putAside(gone)
        draft.mark(card, paidOn, others)
        return open(following)
      },
    }
  )
}

/** "Never recommend…" of a queued form, for a notification with a wording to mute. It moves on as "Don't add" does. */
function queuedMute(
  view: ReviewView,
  mute: QueueSteps['mute'],
  { id, list, successor, open }: Leaving,
): SeedMute | undefined {
  const { wording } = view.rec
  const words = wording ? quotedWording(wording.skeleton) : null
  if (!wording || words === null || !mute) return undefined
  return {
    words,
    added: () => list.open().find((v) => v.rec.id === id)?.rec.wording?.accepts ?? wording.accepts,
    mute: (confirmed) => {
      const following = successor([])
      list.putAside(id)
      mute(view, wording.templateId, confirmed)
      return open(following)
    },
  }
}

/** "Same payment?" of a queued form. A yes that removes its payment moves on as "Don't add" does. */
function queuedSame(
  steps: SameSteps | undefined,
  { id, list, successor, open }: Leaving,
): Pick<TransactionSeed, 'same'> {
  if (!steps) return {}
  return {
    same: sameSeed(id, list.watch, steps, (act) => {
      const following = successor([])
      list.putAside(id)
      act()
      return { leaves: true, following: open(following) }
    }),
  }
}

/**
 * The add form for one payment, placed in the list of payments waiting. Every step looks the payment up again in the
 * list as it stands, so a payment decided in the meantime is never shown, and one that arrived is counted. Deciding a
 * payment shows the one that takes its place, the one after it, or at the end of the list the one before, so none is
 * passed over. A payment two series fit opens with both offered, however it was reached, so moving on does not lose the
 * question the card asked.
 */
export function queuedSeed(
  view: ReviewView,
  list: WaitingList,
  steps: QueueSteps,
): TransactionSeed {
  const id = view.rec.id
  const place = () => {
    const views = list.open()
    return { views, i: views.findIndex((v) => v.rec.id === id) }
  }
  // Where it was last seen, for a payment that left the list under the form (decided on another device, say).
  let last = Math.max(0, place().i)
  const where = () => {
    const found = place()
    if (found.i >= 0) last = found.i
    return found
  }
  const open = (v: ReviewView | undefined) => (v ? queuedSeed(v, list, steps) : undefined)
  // The one that takes this payment's place, passing over `also`, which leave with it.
  const successor = (also: readonly string[] = []) => {
    const { views, i } = where()
    const at = i >= 0 ? i : last
    const stays = (v: ReviewView) => v.rec.id !== id && !also.includes(v.rec.id)
    return views.slice(at).find(stays) ?? views.slice(0, at).findLast(stays)
  }
  const leaving = { id, list, successor, open }
  const cardBill = queuedCardBill(steps.cardBill?.(view), leaving)
  return {
    ...seedOf(view, steps.rememberFor(view)),
    ...choiceOf(view, steps.choose),
    intro: steps.intro(view),
    ...(cardBill ? { cardBill } : {}),
    ...queuedSame(steps.same, leaving),
    queue: {
      mute: queuedMute(view, steps.mute, leaving),
      spot: () => {
        const { views, i } = where()
        return { at: i + 1, of: views.length }
      },
      watch: list.watch,
      next: () => {
        const following = successor()
        list.saveOf(id)
        return open(following)
      },
      dontAdd: () => {
        const following = successor()
        list.putAside(id)
        steps.dontAdd(view)
        return open(following)
      },
      previous: () => {
        const { views, i } = where()
        return i > 0 ? open(views[i - 1]) : undefined
      },
      following: () => {
        const { views, i } = where()
        return i >= 0 ? open(views[i + 1]) : undefined
      },
    },
  }
}
