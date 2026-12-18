import { createHash } from 'node:crypto'
import { afterEach, beforeEach, vi } from 'vitest'

/**
 * `crypto.subtle.digest` answers at once, with the same hash. The real one works on another thread, for as long as the
 * machine takes, which a test that moves a fake clock does not wait for: on a busy one it looks before the answer is there.
 */
export function installInstantDigest(): void {
  let restore = () => undefined as void
  beforeEach(() => {
    const digest = vi.spyOn(crypto.subtle, 'digest').mockImplementation((_, data) => {
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data)
      return Promise.resolve(new Uint8Array(createHash('sha256').update(bytes).digest()).buffer)
    })
    restore = () => digest.mockRestore()
  })
  afterEach(() => restore())
}
