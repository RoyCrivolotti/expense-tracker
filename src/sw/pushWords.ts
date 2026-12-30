/** The words a notification shows for a payload (docs/PUSH.md, "What the notification says"). */
import { announcedText } from '#src/domain/capture/announced.ts'
import type { PaymentFacts, PushPayload, SummaryPayload } from './pushPayload'

/** An amount in the device's own way of writing money, or the plain figure when the currency code is not one. */
export function moneyText(
  cents: number,
  currency: string,
  locale: string,
): string {
  try {
    // Always grouped, as the app's own screens write money: a Spanish locale leaves four digits ungrouped by default.
    return new Intl.NumberFormat(locale, { style: 'currency', currency, useGrouping: 'always' }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}

export interface Shown {
  title: string
  options: NotificationOptions & { data: { url: string } }
}

const ICON = '/icons/icon-192.png'

/**
 * Why a payment needs a look, in the words of the review row's own note, by the sender's code for it
 * (`NOTICE_REASONS` in `src/domain/capture/notice.ts`). A code this worker does not know says only that it needs one.
 */
const REASON_WORDS: Readonly<Record<string, string>> = {
  'card-bill': 'card bill?',
  announced: 'announced',
  'same-payment': 'duplicate?',
  foreign: 'not in euros',
  'no-amount': 'amount missing',
  'zero-amount': 'amount is zero',
  'amount-relearned': 'check the amount',
  'pick-type': 'pick a type',
  'check-type': 'check the type',
  refund: 'is it a refund?',
  'which-monthly': 'which monthly bill?',
  'which-monthly-in': 'which monthly payment?',
  'no-account': 'which account?',
  'moved-account': 'check the account',
  'other-price': 'not the usual price',
  'month-edge': 'budget month?',
  monthly: 'monthly bill?',
  'monthly-in': 'monthly payment?',
  'no-merchant': 'no merchant',
  'no-category': 'no category',
  'mixed-description': 'name not settled',
  'new-merchant': 'new name',
  'still-learning': 'still learning',
  'saved-once': 'saved once',
  'new-spelling': 'new spelling',
  'new-shape': 'new wording',
}

/** "57,30 € · Supermarket": the amount and the name, "New payment" standing in for a name the bank's words lack. */
function whatOf(
  facts: PaymentFacts,
  locale: string,
): string {
  const amount =
    facts.amountCents !== undefined && facts.currency ? moneyText(facts.amountCents, facts.currency, locale) : null
  const name = facts.merchant ?? 'New payment'
  return amount ? `${amount} · ${name}` : name
}

/** "Announced, due 14 Dec", the review row's own note, for a payment the bank announced for that day. */
function announcedOf(facts: PaymentFacts): string | null {
  if (facts.reason !== 'announced' || facts.due === undefined) return null
  return announcedText(facts.type === 'income' || facts.type === 'refund' ? facts.type : null, facts.due)
}

/** "saved once", or nothing for a reason this worker has no words for. */
function reasonOf(facts: PaymentFacts): string | undefined {
  const announced = announcedOf(facts)
  if (announced) return `a${announced.slice(1)}`
  return facts.reason !== undefined && Object.hasOwn(REASON_WORDS, facts.reason)
    ? REASON_WORDS[facts.reason]
    : undefined
}

/**
 * What the sender found: one tap would add the payment as this, or it needs a look and why. An announced payment is
 * named as the row names it, since money that has not moved yet has nothing to add.
 */
function verdictOf(facts: PaymentFacts & { ready: boolean }): string {
  if (!facts.ready) {
    const announced = announcedOf(facts)
    if (announced) return announced
    const reason = reasonOf(facts)
    return reason ? `Needs a look: ${reason}` : 'Needs a look'
  }
  // No sender calls a refund ready now. One deployed before that rule still may, so its words stay.
  const kind = facts.type === 'refund' ? 'a refund' : facts.type === 'income' ? 'income' : null
  const saved = [kind, facts.category].filter(Boolean).join(' · ')
  return saved ? `Ready to add as ${saved}` : 'Ready to add'
}

/**
 * One payment's title and text. With the sender's verdict the title is the payment and the text the verdict, so a
 * long name can cut neither the amount nor the verdict; without it, the title says only that a payment waits.
 */
function paymentWords(
  facts: PaymentFacts,
  locale: string,
): { title: string; body: string } {
  const what = whatOf(facts, locale)
  return facts.ready === undefined
    ? { title: 'Payment to review', body: what }
    : { title: what, body: verdictOf({ ...facts, ready: facts.ready }) }
}

/** "4 ready to add · 1 needs a look", or one line when they all fall on one side. */
function splitLine(
  ready: number,
  look: number,
): string {
  const all = ready + look === 2 ? 'Both' : `All ${ready + look}`
  if (look === 0) return `${all} ready to add`
  if (ready === 0) return `${all} need a look`
  return `${ready} ready to add · ${look} ${look === 1 ? 'needs' : 'need'} a look`
}

/** "129,40 € out · 3.200,00 € in", a side with nothing left out, in euros as the review card's totals are. */
function moneyLine(
  payload: SummaryPayload,
  locale: string,
): string | null {
  const sides = [
    payload.outCents ? `${moneyText(payload.outCents, 'EUR', locale)} out` : null,
    payload.inCents ? `${moneyText(payload.inCents, 'EUR', locale)} in` : null,
  ].filter(Boolean)
  return sides.length > 0 ? sides.join(' · ') : null
}

/**
 * A summary's title and text. With the sender's split: the count, how it splits, and under that the one payment that
 * needs a look, or the money each way. Without it, the count and the total when there is one.
 */
function summaryWords(
  payload: SummaryPayload,
  locale: string,
): { title: string; body: string } {
  if (payload.only) return paymentWords(payload.only, locale)
  const title = payload.count === 1 ? '1 payment to review' : `${payload.count} payments to review`
  if (payload.ready === undefined || payload.look === undefined) {
    const total =
      payload.totalCents !== undefined && payload.currency
        ? `Total ${moneyText(payload.totalCents, payload.currency, locale)}`
        : 'Open the app to go through them'
    return { title, body: total }
  }
  const lookOne = payload.lookOne
  const reason = lookOne && reasonOf(lookOne)
  const second = lookOne ? `${whatOf(lookOne, locale)}${reason ? `: ${reason}` : ''}` : moneyLine(payload, locale)
  return { title, body: [splitLine(payload.ready, payload.look), second].filter(Boolean).join('\n') }
}

/**
 * The words on the lock screen: what a tap would save, which is the amount and the merchant the bank's own push
 * already showed there, the person's category, and whether it is ready. Never an account's name or a balance.
 */
export function notificationOf(
  payload: PushPayload | null,
  locale: string,
): Shown {
  if (payload === null)
    return {
      title: 'Payment to review',
      options: { body: 'Tap to see it', tag: 'review', icon: ICON, data: { url: '/' } },
    }
  const words = payload.kind === 'payment' ? paymentWords(payload, locale) : summaryWords(payload, locale)
  const tag = payload.kind === 'payment' ? `review-${payload.id}` : 'review-summary'
  return { title: words.title, options: { body: words.body, tag, icon: ICON, data: { url: payload.url } } }
}
