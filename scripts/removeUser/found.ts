/** The person `npm run auth:remove-user` was given, as the database has them before anything is removed. */
import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { photosOf } from '#functions/_shared/auth/removedPhotos.ts'
import { guardSql } from '#functions/_shared/batchGuard.ts'
import { stillRenewing, type StillRenewing } from '#functions/_shared/entitlement/subscriptionRepository.ts'
import type { Env } from '#functions/_shared/env.ts'
import { ownerOf, type User } from '#src/domain/users.ts'
import { ledgerSize } from '../freeMark/plan'

export interface Found {
  user: User
  size: string
  photos: string[]
  /** Fails a batch if a photo was added or deleted since `photos` was read: one added would be left with no name. */
  samePhotos: D1PreparedStatement
  renewing: StillRenewing[]
}

export async function find(
  { DB }: Env,
  userId: number,
): Promise<Found | null> {
  const user = await createD1UserRepository({ DB }).findUser(userId)
  if (!user) return null
  const owner = ownerOf(user)
  const size = await ledgerSize(DB, user)
  const rows = 'SELECT COUNT(*) AS n, COALESCE(SUM(id), 0) AS ids FROM transaction_attachments WHERE owner = ?'
  // Before the names, so that a photo saved between the two reads fails the batch as well.
  const { n, ids } = (await DB.prepare(rows).bind(owner).first<{ n: number; ids: number }>()) ?? { n: 0, ids: 0 }
  const samePhotos = DB.prepare(guardSql(`(SELECT n = ? AND ids = ? FROM (${rows}))`)).bind(n, ids, owner)
  return { user, size, photos: await photosOf({ DB }, owner), samePhotos, renewing: await stillRenewing(DB, userId) }
}
