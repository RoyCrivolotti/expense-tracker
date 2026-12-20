import { describe, expect, it, vi, type Mock } from 'vitest'
import type { AccessRepository } from '#src/domain/ports/accessRepository.ts'
import {
  approveAccessRequestById,
  getAccessStatus,
  listActiveAccessUsers,
  rejectAccessRequestById,
  revokeAccessByEmail,
  submitAccessRequest,
} from './accessService'
import { getGroupGrantsForUser, updateUserGroupGrants } from './accessGroupService'
import type { AccessServiceDeps } from './accessService'
import { HttpError } from '../http'
import type { AccessGroupId } from '#src/domain/accessGroups.ts'

/** The same repository seen as its mocks, so an assertion reads the mock and not an unbound method. */
type RepoMocks = Record<keyof AccessRepository, Mock>

function deps(overrides: Partial<AccessRepository> = {}): AccessServiceDeps & { mocks: RepoMocks } {
  const repo: AccessRepository = {
    countActiveUsers: vi.fn().mockResolvedValue(1),
    isAllowed: vi.fn().mockResolvedValue(false),
    getAllowedUser: vi.fn(),
    listActiveUsers: vi.fn().mockResolvedValue([]),
    grantAccess: vi.fn(),
    findPendingRequest: vi.fn().mockResolvedValue(null),
    listPendingRequests: vi.fn().mockResolvedValue([]),
    countPendingRequests: vi.fn().mockResolvedValue(0),
    findRequestById: vi.fn(),
    findLatestRequest: vi.fn().mockResolvedValue(null),
    createRequest: vi.fn().mockResolvedValue({
      id: 'req-1',
      email: 'new@example.com',
      requestedAt: '2026-01-01',
      status: 'pending',
      tokenHash: 'req-1',
      expiresAt: '2027-01-01',
    }),
    markRequestApproved: vi.fn(),
    markRequestRejected: vi.fn(),
    revokeAccess: vi.fn(),
    touchLastSeen: vi.fn(),
    listGroupGrants: vi.fn().mockResolvedValue(['expenses']),
    grantGroup: vi.fn(),
    revokeGroup: vi.fn(),
    revokeAllGroups: vi.fn(),
    ...overrides,
  }
  return {
    repo,
    mocks: repo as unknown as RepoMocks,
    env: { DB: {} as D1Database, OWNER_EMAIL: 'owner@example.com' },
  }
}

/** Every read finds nothing: no person of the app's own sign-in, no photos. */
const prepareEmpty = () =>
  vi.fn(() => ({
    bind: vi.fn().mockReturnThis(),
    first: () => Promise.resolve(null),
    all: () => Promise.resolve({ results: [] }),
  }))

const pendingRequest = {
  id: 'req-1',
  email: 'new@example.com',
  requestedAt: '2026-01-01',
  status: 'pending' as const,
  tokenHash: 'req-1',
  expiresAt: '2027-01-01',
}

describe('accessService', () => {
  it('returns owner pending count and all groups when allowed owner checks status', async () => {
    const serviceDeps = deps({
      isAllowed: vi.fn().mockResolvedValue(true),
      countPendingRequests: vi.fn().mockResolvedValue(2),
    })
    const status = await getAccessStatus(serviceDeps, 'owner@example.com')
    expect(status).toEqual({
      status: 'allowed',
      email: 'owner@example.com',
      isOwner: true,
      pendingCount: 2,
      groups: { expenses: true, finance: true, legacy: true, oncall: true },
    })
  })

  it('returns pending with requestedAt when a request is open', async () => {
    const serviceDeps = deps({
      findPendingRequest: vi.fn().mockResolvedValue(pendingRequest),
    })
    const status = await getAccessStatus(serviceDeps, 'new@example.com')
    expect(status).toEqual({
      status: 'pending',
      email: 'new@example.com',
      requestedAt: '2026-01-01',
    })
  })

  it('returns rejected when the latest request was denied', async () => {
    const serviceDeps = deps({
      findLatestRequest: vi.fn().mockResolvedValue({
        ...pendingRequest,
        status: 'rejected',
      }),
    })
    const status = await getAccessStatus(serviceDeps, 'new@example.com')
    expect(status.status).toBe('rejected')
    expect(status.requestedAt).toBe('2026-01-01')
  })

  it('creates a pending request without email tokens', async () => {
    const serviceDeps = deps()
    const result = await submitAccessRequest(serviceDeps, 'new@example.com')
    expect(result).toEqual({ status: 'pending' })
    expect(serviceDeps.mocks.createRequest).toHaveBeenCalledWith({
      id: expect.any(String) as string,
      email: 'new@example.com',
    })
  })

  it('approves a pending request with expenses group only', async () => {
    const serviceDeps = deps({
      findRequestById: vi.fn().mockResolvedValue(pendingRequest),
    })
    const result = await approveAccessRequestById(serviceDeps, 'req-1', 'owner@example.com')
    expect(result.email).toBe('new@example.com')
    expect(serviceDeps.mocks.grantAccess).toHaveBeenCalledWith('new@example.com', 'owner@example.com')
    expect(serviceDeps.mocks.grantGroup).toHaveBeenCalledWith('new@example.com', 'expenses', 'owner@example.com')
    expect(serviceDeps.mocks.grantGroup).toHaveBeenCalledTimes(1)
    expect(serviceDeps.mocks.markRequestApproved).toHaveBeenCalledWith('req-1')
  })

  it('rejects a pending request by id for the owner', async () => {
    const serviceDeps = deps({
      findRequestById: vi.fn().mockResolvedValue(pendingRequest),
    })
    const result = await rejectAccessRequestById(serviceDeps, 'req-1', 'owner@example.com')
    expect(result.email).toBe('new@example.com')
    expect(serviceDeps.mocks.markRequestRejected).toHaveBeenCalledWith('req-1')
  })

  it('lists active users with owner flag and groups', async () => {
    const serviceDeps = deps({
      listActiveUsers: vi.fn().mockResolvedValue([
        {
          email: 'owner@example.com',
          status: 'active',
          grantedAt: '2026-01-01',
          grantedBy: null,
          lastSeenAt: '2026-06-01',
        },
        {
          email: 'guest@example.com',
          status: 'active',
          grantedAt: '2026-02-01',
          grantedBy: 'owner@example.com',
          lastSeenAt: null,
        },
      ]),
      listGroupGrants: vi.fn((email: string) =>
        Promise.resolve<AccessGroupId[]>(email === 'guest@example.com' ? ['expenses'] : ['expenses', 'finance']),
      ),
    })
    const users = await listActiveAccessUsers(serviceDeps, 'owner@example.com')
    expect(users[0]?.groups).toEqual({ expenses: true, finance: true, legacy: true, oncall: true })
    expect(users[1]?.groups).toEqual({ expenses: true, finance: false, legacy: false, oncall: false })
  })

  it('revokes an active user, purges data, but not the owner', async () => {
    const batch = vi.fn().mockResolvedValue(undefined)
    const prepare = prepareEmpty()
    const serviceDeps = deps({
      revokeAccess: vi.fn().mockResolvedValue(true),
    })
    serviceDeps.env.DB = { prepare, batch } as unknown as D1Database

    await expect(revokeAccessByEmail(serviceDeps, 'owner@example.com', 'owner@example.com')).rejects.toBeInstanceOf(
      HttpError,
    )

    const result = await revokeAccessByEmail(serviceDeps, 'guest@example.com', 'owner@example.com')
    expect(result).toEqual({ email: 'guest@example.com', dataPurged: true })
    expect(serviceDeps.mocks.revokeAccess).toHaveBeenCalledWith('guest@example.com')
    expect(serviceDeps.mocks.revokeAllGroups).toHaveBeenCalledWith('guest@example.com')
    expect(batch).toHaveBeenCalledOnce()
  })

  describe('asking again after a revoke whose purge failed', () => {
    const user = (status: 'active' | 'revoked') => ({
      email: 'guest@example.com',
      status,
      grantedAt: '2026-01-01',
      grantedBy: 'owner@example.com',
      lastSeenAt: null,
    })

    it('purges the data of a user who is already revoked, so the failed purge can be finished', async () => {
      const batch = vi.fn().mockRejectedValueOnce(new Error('D1 is down')).mockResolvedValue(undefined)
      const prepare = prepareEmpty()
      const serviceDeps = deps({
        // The first request revokes; by the second the user is no longer active.
        revokeAccess: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
        getAllowedUser: vi.fn().mockResolvedValue(user('revoked')),
      })
      serviceDeps.env.DB = { prepare, batch } as unknown as D1Database

      await expect(revokeAccessByEmail(serviceDeps, 'guest@example.com', 'owner@example.com')).rejects.toThrow(
        'D1 is down',
      )
      const retry = await revokeAccessByEmail(serviceDeps, 'guest@example.com', 'owner@example.com')

      expect(retry).toEqual({ email: 'guest@example.com', dataPurged: true })
      expect(batch).toHaveBeenCalledTimes(2)
      expect(serviceDeps.mocks.revokeAllGroups).toHaveBeenCalledTimes(2)
    })

    it('is still a 404 for an email that never had access, and purges nothing', async () => {
      const batch = vi.fn()
      const serviceDeps = deps({
        revokeAccess: vi.fn().mockResolvedValue(false),
        getAllowedUser: vi.fn().mockResolvedValue(null),
      })
      serviceDeps.env.DB = { prepare: vi.fn(), batch } as unknown as D1Database

      await expect(revokeAccessByEmail(serviceDeps, 'nobody@example.com', 'owner@example.com')).rejects.toMatchObject({
        status: 404,
      })
      expect(batch).not.toHaveBeenCalled()
      expect(serviceDeps.mocks.revokeAllGroups).not.toHaveBeenCalled()
    })

    it('does not purge a user who is active but whose revoke did not take', async () => {
      const batch = vi.fn()
      const serviceDeps = deps({
        revokeAccess: vi.fn().mockResolvedValue(false),
        getAllowedUser: vi.fn().mockResolvedValue(user('active')),
      })
      serviceDeps.env.DB = { prepare: vi.fn(), batch } as unknown as D1Database

      await expect(revokeAccessByEmail(serviceDeps, 'guest@example.com', 'owner@example.com')).rejects.toMatchObject({
        status: 404,
      })
      expect(batch).not.toHaveBeenCalled()
    })
  })

  it('purges expense data when expenses group is removed', async () => {
    const batch = vi.fn().mockResolvedValue(undefined)
    const prepare = prepareEmpty()
    const serviceDeps = deps({
      getAllowedUser: vi.fn().mockResolvedValue({
        email: 'guest@example.com',
        status: 'active',
        grantedAt: '2026-01-01',
        grantedBy: 'owner@example.com',
        lastSeenAt: null,
      }),
      revokeGroup: vi.fn().mockResolvedValue(true),
      listGroupGrants: vi.fn().mockResolvedValue([]),
    })
    serviceDeps.env.DB = { prepare, batch } as unknown as D1Database

    await updateUserGroupGrants(serviceDeps, 'guest@example.com', 'owner@example.com', { expenses: false })
    expect(serviceDeps.mocks.revokeGroup).toHaveBeenCalledWith('guest@example.com', 'expenses')
    expect(batch).toHaveBeenCalledOnce()
  })

  describe('asking again after switching the expenses group off whose purge failed', () => {
    const guest = {
      email: 'guest@example.com',
      status: 'active' as const,
      grantedAt: '2026-01-01',
      grantedBy: 'owner@example.com',
      lastSeenAt: null,
    }
    const off = (serviceDeps: AccessServiceDeps) =>
      updateUserGroupGrants(serviceDeps, 'guest@example.com', 'owner@example.com', { expenses: false })

    it('purges on the repeat, when there is no grant left to remove', async () => {
      const batch = vi.fn().mockRejectedValueOnce(new Error('D1 is down')).mockResolvedValue(undefined)
      const serviceDeps = deps({
        getAllowedUser: vi.fn().mockResolvedValue(guest),
        // The first request removes the grant; by the second there is none.
        revokeGroup: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
        listGroupGrants: vi.fn().mockResolvedValue([]),
      })
      serviceDeps.env.DB = {
        prepare: prepareEmpty(),
        batch,
      } as unknown as D1Database

      await expect(off(serviceDeps)).rejects.toThrow('D1 is down')
      await expect(off(serviceDeps)).resolves.toMatchObject({ email: 'guest@example.com' })

      expect(batch).toHaveBeenCalledTimes(2)
    })

    it.each(['finance', 'legacy', 'oncall'] as const)('purges nothing for the %s group', async (group) => {
      const batch = vi.fn()
      const serviceDeps = deps({
        getAllowedUser: vi.fn().mockResolvedValue(guest),
        revokeGroup: vi.fn().mockResolvedValue(true),
        listGroupGrants: vi.fn().mockResolvedValue(['expenses']),
      })
      serviceDeps.env.DB = { prepare: vi.fn(), batch } as unknown as D1Database

      await updateUserGroupGrants(serviceDeps, 'guest@example.com', 'owner@example.com', { [group]: false })

      expect(batch).not.toHaveBeenCalled()
    })

    it('purges nothing when the group is switched on', async () => {
      const batch = vi.fn()
      const serviceDeps = deps({
        getAllowedUser: vi.fn().mockResolvedValue(guest),
        grantGroup: vi.fn().mockResolvedValue(undefined),
        listGroupGrants: vi.fn().mockResolvedValue(['expenses']),
      })
      serviceDeps.env.DB = { prepare: vi.fn(), batch } as unknown as D1Database

      await updateUserGroupGrants(serviceDeps, 'guest@example.com', 'owner@example.com', { expenses: true })

      expect(batch).not.toHaveBeenCalled()
    })
  })

  it('resolves group grants for a guest', async () => {
    const serviceDeps = deps({
      listGroupGrants: vi.fn().mockResolvedValue(['expenses', 'legacy']),
    })
    const groups = await getGroupGrantsForUser(serviceDeps, 'guest@example.com')
    expect(groups).toEqual({ expenses: true, finance: false, legacy: true, oncall: false })
  })
})

describe('group grants', () => {
  const bootstrap = (allowed: string) => {
    const serviceDeps = deps({ countActiveUsers: vi.fn().mockResolvedValue(0) })
    serviceDeps.env = { ...serviceDeps.env, ALLOW_BOOTSTRAP: '1', ALLOWED_EMAILS: allowed }
    return serviceDeps
  }

  it('grants every group to a bootstrap email while no user is active', async () => {
    const groups = await getGroupGrantsForUser(bootstrap(' Guest@Example.com, other@example.com,'), 'guest@example.com')
    expect(groups).toEqual({ expenses: true, finance: true, legacy: true, oncall: true })
  })

  it('reads the stored grants of an email the bootstrap list does not name', async () => {
    const groups = await getGroupGrantsForUser(bootstrap('other@example.com'), 'guest@example.com')
    expect(groups).toEqual({ expenses: true, finance: false, legacy: false, oncall: false })
  })

  it('reads the stored grants when the bootstrap list is empty', async () => {
    const groups = await getGroupGrantsForUser(bootstrap('  '), 'guest@example.com')
    expect(groups).toEqual({ expenses: true, finance: false, legacy: false, oncall: false })
  })

  it('refuses a blank email and the owner when changing groups', async () => {
    const serviceDeps = deps()
    await expect(updateUserGroupGrants(serviceDeps, '  ', 'owner@example.com', {})).rejects.toMatchObject({
      status: 400,
      message: 'Missing email',
    })
    await expect(
      updateUserGroupGrants(serviceDeps, 'Owner@Example.com', 'owner@example.com', {}),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Cannot change owner access groups',
    })
    expect(serviceDeps.mocks.grantGroup).not.toHaveBeenCalled()
  })
})
