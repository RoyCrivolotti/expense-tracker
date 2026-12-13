import { refreshRoute } from '#functions/_shared/store/refresh.ts'
import { LIVE_STORE, storeRead } from '#functions/_shared/store/storeRoute.ts'

export const onRequestPost = refreshRoute(LIVE_STORE)
export const onRequestGet = storeRead
