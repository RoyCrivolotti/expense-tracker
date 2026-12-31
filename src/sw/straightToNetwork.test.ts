import { describe, expect, it, vi } from 'vitest'
import { sendSavesStraight } from './straightToNetwork'

// That the route keeps a save alive is checked in a browser (`verify:offline-start`): nothing here has a page to close.
describe('sendSavesStraight', () => {
  it('routes what is posted to the API past the worker, as part of the install', async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>()
    const addRoutes = vi.fn(() => Promise.resolve())
    sendSavesStraight({ waitUntil, addRoutes })
    expect(addRoutes).toHaveBeenCalledExactlyOnceWith({
      condition: { urlPattern: { pathname: '/api/*' }, requestMethod: 'POST' },
      source: 'network',
    })
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined()
  })

  it('leaves the install alone in a browser that has no such routes', () => {
    const waitUntil = vi.fn()
    sendSavesStraight({ waitUntil })
    expect(waitUntil).not.toHaveBeenCalled()
  })

  it('does not fail the install when the browser refuses the route', async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>()
    sendSavesStraight({ waitUntil, addRoutes: () => Promise.reject(new TypeError('refused')) })
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined()
  })
})
