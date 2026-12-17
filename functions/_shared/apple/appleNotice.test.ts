import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  TEST_APPLE,
  TEST_NOW,
  signedLikeApple,
  testRenewalPayload,
  testTransactionPayload,
} from '#functions/_shared/testing/appleTesting.ts'
import * as reader from './appleNotice'
import { claimedByNotice } from './appleNotice'

const UUID = ['00000000', '0000', '4000', '8000', '000000000009'].join('-')

const posted = async (
  top: Record<string, unknown> = {},
  data: Record<string, unknown> = {},
) => ({
  signedPayload: await signedLikeApple({
    notificationType: 'REFUND',
    subtype: 'VOLUNTARY',
    notificationUUID: UUID,
    signedDate: TEST_NOW,
    data: {
      bundleId: TEST_APPLE.bundleId,
      environment: 'Production',
      status: 5,
      signedTransactionInfo: await signedLikeApple(testTransactionPayload({ revocationDate: TEST_NOW })),
      signedRenewalInfo: await signedLikeApple(testRenewalPayload()),
      ...data,
    },
    ...top,
  }),
})

describe('what a posted notice claims', () => {
  it('is which subscription and how late the news, and nothing about what happened to it', async () => {
    expect(claimedByNotice(await posted())).toEqual({
      type: 'REFUND',
      uuid: UUID,
      signedDate: TEST_NOW,
      bundleId: TEST_APPLE.bundleId,
      originalTransactionId: '2000000000000001',
    })
  })

  it('has no subscription when the notice names none', async () => {
    for (const body of [
      await posted({}, { signedTransactionInfo: undefined }),
      await posted({}, { signedTransactionInfo: null }),
    ]) {
      expect(claimedByNotice(body)).toMatchObject({ originalTransactionId: null, bundleId: TEST_APPLE.bundleId })
    }
    const noData = claimedByNotice(await posted({ data: undefined, summary: {} }))
    expect(noData).toMatchObject({ originalTransactionId: null, bundleId: null })
  })

  it('keeps a word or an id that is not in Apple’s form out of the log', async () => {
    for (const type of ['refund', 'A B', '', `A${'_'.repeat(40)}`, 'A\nB']) {
      expect(claimedByNotice(await posted({ notificationType: type }))?.type, type).toBe('OTHER')
    }
    expect(claimedByNotice(await posted({ notificationUUID: 'x' }))?.uuid).toBeNull()
  })
})

describe('a posted notice is read in one place', () => {
  it('only the notifications route imports the reader, and it hands on nothing else', () => {
    const root = path.resolve(import.meta.dirname, '../../..')
    const importers = ['functions', 'workers', 'src', 'scripts'].flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(ts|tsx|mjs)$/.test(file) && !file.includes('node_modules'))
        .map((file) => path.join(dir, file))
        .filter((file) => /['"][^'"]*\/appleNotice(\.ts)?['"]/.test(readFileSync(path.join(root, file), 'utf8'))),
    )
    expect(importers.sort()).toEqual([
      'functions/_shared/apple/appleNotice.test.ts',
      'functions/_shared/store/notifications.ts',
    ])
    expect(Object.keys(reader)).toEqual(['claimedByNotice'])
  })
})
