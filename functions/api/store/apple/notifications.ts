import { notificationsRoute } from '#functions/_shared/store/notifications.ts'
import { LIVE_STORE, storeRead } from '#functions/_shared/store/storeRoute.ts'

export const onRequestPost = notificationsRoute(LIVE_STORE)
export const onRequestGet = storeRead
