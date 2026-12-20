// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { sessionCaller } from './resolveIdentity'

describe('sessionCaller', () => {
  it('is the person and the session the request came in on', () => {
    const identity = {
      owner: 'u7',
      userId: 7,
      sessionHash: 'hash',
      idleDays: 60,
      email: null,
      via: 'session',
      started: true,
    } as const
    expect(sessionCaller(identity)).toEqual({ userId: 7, sessionHash: 'hash' })
  })

  it('is a 404 for a request that came in on no session', () => {
    const access = {
      owner: 'a@example.com',
      userId: null,
      sessionHash: null,
      idleDays: null,
      email: null,
      via: 'access',
      started: true,
    } as const
    for (const identity of [undefined, access, { ...access, userId: 7 }, { ...access, sessionHash: 'hash' }]) {
      expect(() => sessionCaller(identity)).toThrow(expect.objectContaining({ status: 404 }) as Error)
    }
  })
})
