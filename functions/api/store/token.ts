import { LIVE_STORE, storeRead } from '#functions/_shared/store/storeRoute.ts'
import { tokenRoute } from '#functions/_shared/store/token.ts'

export const onRequestPost = tokenRoute(LIVE_STORE)
export const onRequestGet = storeRead
