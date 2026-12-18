import { useState } from 'react'
import { announceRecommendationsChanged, type RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { answerSame } from '#src/data/recommendationDecisionsApi.ts'
import type { MoneyFormat } from '#src/engine/money.ts'
import type { ReviewCore } from './reviewContext'
import { addKey } from './reviewDecides'
import type { ReviewView } from './reviewFields'
import { rowTitle } from './reviewRowText'
import { carriedTo, withCarried, type Carried } from './sameCarried'
import { askedKey, type Asked } from './samePair'
import type { SameSteps } from './sameSeed'
import { DIFFERENT_TEXT, notSavedText, removedText } from './sameText'
import type { WaitingList } from './waitingList'

const without = <V>(
  held: ReadonlyMap<string, V>,
  key: string,
) => new Map([...held].filter(([k]) => k !== key))

/** What the answers to "Same payment?" change on this device, from the press until the server's list says it. */
export function useSameAnswers() {
  // Payments a yes keeps that took the other's merchant, by id.
  const [carried, setCarried] = useState<ReadonlyMap<string, Carried>>(new Map())
  // Pairs said to be different, with the payment each of two waiting ones sits under. The server never asks again.
  const [different, setDifferent] = useState<ReadonlyMap<string, readonly [string, string]>>(new Map())
  // The last answer about each payment, until it has been sent, undone or refused. A save in the form waits for it, as it
  // says whether the payment is there already.
  const [answering] = useState(() => new Map<string, Promise<void>>())
  return { carried, setCarried, different, setDifferent, answering }
}

export type SameAnswers = ReturnType<typeof useSameAnswers>

interface Answering {
  decide: ReviewCore['decide']
  answers: SameAnswers
  /** The payments as the server last listed them, which is what an answer says the person saw. */
  listed: readonly RecommendationInfo[]
  /** A payment worked out again, as it reads with another text. */
  describe: (rec: RecommendationInfo) => ReviewView
}

/** Both items as the server listed them. */
function aboutOf(
  { goes, kept, entry }: Asked,
  listed: Answering['listed'],
) {
  const textOf = (id: string) => listed.find((r) => r.id === id)?.merchantRaw ?? null
  const saved = goes.rec.samePayment?.refused
  return {
    ...(saved ? { saved } : {}),
    other: entry ? { entry: entry.transactionId } : { payment: kept.rec.id },
    seen: {
      amountCents: saved ? Math.abs(saved.amountCents) : goes.amountCents,
      text: textOf(goes.rec.id),
      otherText: entry ? entry.description : textOf(kept.rec.id),
    },
  }
}

/** A promise about these payments that the form waits for, and how it ends. */
function answering(
  { answering: held }: SameAnswers,
  { goes, kept }: Asked,
) {
  const ids = [goes, ...(kept ? [kept] : [])].map((v) => v.rec.id)
  let settle = () => {}
  const settled = new Promise<void>((resolve) => (settle = resolve))
  for (const id of ids) held.set(id, settled)
  return () => {
    for (const id of ids) if (held.get(id) === settled) held.delete(id)
    settle()
  }
}

/** What a yes shows at once: the payment that stays, under the other's merchant when it has none, and the message. */
function showYes(
  { goes, kept, entry }: Asked,
  { answers, describe }: Answering,
) {
  if (entry) return { kept: null, message: removedText(entry.description, entry.date), putBack: () => {} }
  const { id } = kept.rec
  const carry = carriedTo(kept.rec, goes.rec)
  if (carry) answers.setCarried((held) => new Map(held).set(id, carry))
  const named = describe(withCarried(kept.rec, carry ?? undefined))
  return {
    kept: named,
    message: removedText(rowTitle(named).long, kept.date),
    putBack: () => answers.setCarried((held) => without(held, id)),
  }
}

/** What a no changes at once: the question goes, and both payments stay where they are. */
function showNo(
  asked: Asked,
  { answers }: Answering,
) {
  const key = askedKey(asked)
  answers.setDifferent((held) => new Map(held).set(key, [asked.kept?.rec.id ?? '', asked.goes.rec.id]))
  return {
    kept: null,
    message: DIFFERENT_TEXT,
    putBack: () => answers.setDifferent((held) => without(held, key)),
  }
}

/**
 * Answers a question, held for the undo window like any decision. A yes hides the payment that goes. A no hides nothing.
 * The list is read again once the answer has been sent, for the next question, or refused, since one of the two has
 * changed then. Hands back the payment a yes keeps, as it now reads.
 */
export const sameAnswerer =
  (on: Answering) =>
  (
    asked: Asked,
    same: boolean,
  ): ReviewView | null => {
    const { goes } = asked
    const { id } = goes.rec
    const shown = (same ? showYes : showNo)(asked, on)
    const over = answering(on.answers, asked)
    const about = aboutOf(asked, on.listed)
    const send = () => answerSame(id, same, about).then(over).finally(announceRecommendationsChanged)
    const putBack = () => {
      shown.putBack()
      over()
    }
    on.decide(id, shown.message, 'save your answer', send, {
      putBack,
      // Whether an add of this amount may be an entry already depends on the answer, so the two are never sent side by side.
      inTurn: addKey(about.seen.amountCents),
      answer: { stays: !same, failed: notSavedText },
    })
    return shown.kept
  }

/** What an open form asks and answers with. */
export const sameSteps = (
  list: WaitingList,
  { refused, flush }: ReviewCore,
  { answering: held }: SameAnswers,
  format: MoneyFormat,
): SameSteps => ({
  asked: (id) => list.asked(id),
  answer: list.answer,
  refused,
  // Only for an answer about this payment: what else is held keeps its Undo.
  sent: (id) => {
    const answer = held.get(id)
    if (answer) void flush()
    return answer ?? Promise.resolve()
  },
  format,
})
