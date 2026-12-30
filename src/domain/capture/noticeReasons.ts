import type { ReviewReason } from './review'

/** Why a payment needs a look, as a notification names it. An unknown type and an investment are told apart. */
export type NoticeReason =
  | Exclude<ReviewReason, 'own-money'>
  | 'pick-type'
  | 'check-type'
  | 'card-bill'
  | 'monthly'
  | 'monthly-in'
  | 'which-monthly'
  | 'which-monthly-in'
  | 'moved-account'

/**
 * Every reason, most pressing first. A notification names the first. The order is the one the review row picks its
 * note in (`reviewRowText.ts`): what must be settled before the payment can be added, then what is only missing or
 * new. "Same payment?" is not one of the row's notes (the row shows it as a question of its own), and is placed third
 * here because the person has to answer it before either payment can be added.
 */
export const NOTICE_REASONS: readonly NoticeReason[] = [
  'card-bill',
  'announced',
  'same-payment',
  'foreign',
  'no-amount',
  'zero-amount',
  'amount-relearned',
  'pick-type',
  'check-type',
  'refund',
  'which-monthly',
  'which-monthly-in',
  'no-account',
  'moved-account',
  'other-price',
  'month-edge',
  'monthly',
  'monthly-in',
  'no-merchant',
  'no-category',
  'mixed-description',
  'new-spelling',
  'new-merchant',
  'still-learning',
  'saved-once',
  'new-shape',
]
