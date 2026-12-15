import { claimRoute } from '#functions/_shared/store/claim.ts'
import { LIVE_STORE, storeRead } from '#functions/_shared/store/storeRoute.ts'

export const onRequestPost = claimRoute(LIVE_STORE)
export const onRequestGet = storeRead
