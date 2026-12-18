import { guardStart } from './startGuard'

guardStart(import.meta.env.VITE_BUILD_ID ?? 'unknown')
