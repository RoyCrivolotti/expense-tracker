/** Turns a press on a payment into a held decision: what it says, what it sends and what it is about. */
import { muteWording } from '#src/data/recommendationDecisionsApi.ts'
import { reloadRecommendations, unansweredAdd } from '#src/data/recommendationsApi.ts'
import type { MoneyFormat } from '#src/engine/money.ts'
import { sentAs } from '../unanswered'
import type { Decide, ReviewCore } from './reviewContext'
import type { ReviewView } from './reviewFields'
import { toastText } from './reviewFormat'
import { rowTitle } from './reviewRowText'
import { transactionOf } from './reviewSent'
import type { PairSide } from './samePair'

/** What a message calls the payment. */
export const name = (view: ReviewView) => rowTitle(view).long
export const dismissed = (view: ReviewView) =>
  `Dismissed \u00b7 ${name(view)}${unansweredAdd(view.rec.id) ? '\nIt may already be added: look in Transactions.' : ''}`

/** What an add is checked against: what was added before, and what was answered about it. */
export const addKey = (amountCents: number | null) => `add:${amountCents}`

const wordingKey = (templateId: string) => `wording:${templateId}`

/** Mutes the wording behind a payment and takes the payment off the list, held for the undo window like "Don't add". */
export const muter =
  (decide: Decide) =>
  (
    view: ReviewView,
    templateId: string,
    confirmed: boolean,
  ) => {
    const said = `${dismissed(view)}\nNew notifications worded like this will not show up.`
    const send = async () => {
      try {
        await muteWording(templateId, view.rec.id, confirmed)
      } catch (e) {
        // Refused when the list's count was out of date, so the next press asks with the right one.
        reloadRecommendations()
        throw e
      }
    }
    decide(view.rec.id, said, `remove ${name(view)}`, send, { inTurn: wordingKey(templateId) })
  }

/** A decision on one of two payments that may be one is about the other half too, whichever button made it. */
export const pairedDecide =
  (
    decide: Decide,
    pairs: ReadonlyMap<string, PairSide>,
  ): Decide =>
  (
    id,
    message,
    failure,
    send,
    extras,
  ) => {
    const other = pairs.get(id)?.other.rec.id
    const touches = [...(extras?.touches ?? []), ...(other ? [other] : [])]
    decide(id, message, failure, send, { ...extras, touches })
  }

/**
 * One tap on Add: the payment as a transaction, for one whose fields are all known. The server checks it against what was
 * added before, so two of one amount go in turn. It also counts as a payment added from its wording, which can get an
 * earlier "Never recommend…" of that wording refused, so it goes after that.
 */
export const adder =
  (
    decide: Decide,
    submit: ReviewCore['submit'],
    format: MoneyFormat,
  ) =>
  (view: ReviewView) => {
    const input = transactionOf(view)
    if (!input || !submit) return
    const { wording } = view.rec
    const send = () => submit(view.rec.id, input)
    decide(view.rec.id, toastText('Added', view, format), `add ${name(view)}`, send, {
      inTurn: addKey(input.amountCents),
      inDoubt: `No answer from Keel. ${sentAs([input], format)} may already be added. Adding it again adds nothing twice.`,
      after: wording ? wordingKey(wording.templateId) : undefined,
    })
  }
