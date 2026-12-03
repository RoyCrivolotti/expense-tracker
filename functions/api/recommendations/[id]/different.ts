import { samePaymentRoute } from '#functions/_shared/samePaymentRoute.ts'

/** "No, different": both stay as they are, and these two are never asked about again. */
export const onRequestPost = samePaymentRoute(false)
