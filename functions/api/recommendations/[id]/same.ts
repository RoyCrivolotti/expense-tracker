import { samePaymentRoute } from '#functions/_shared/samePaymentRoute.ts'

/**
 * "Yes, same": the payment goes, as the other item is the same one. The path names the payment the question said would
 * go, the body the one that stays.
 */
export const onRequestPost = samePaymentRoute(true)
