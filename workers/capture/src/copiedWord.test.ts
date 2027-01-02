// @vitest-environment node
// What messages become after the one-off copy of a source word (scripts/copy-capture-word.ts): the shortcut that sends the
// old word and the one that sends the app's name both find what was learned. Every person, bank and shop is invented.
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { createD1AccessRepository } from '#functions/_shared/adapters/d1AccessRepository.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { applyCopy, planCopy, undoCopy, type Ask, type Copy } from '#scripts/copyCaptureWord/copy.ts'
import { createCaptureKey } from '#src/domain/application/captureKeyService.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { handleCapture } from './handle'

const PERSON = 'alex@example.com'
const ASK: Ask = { person: PERSON, from: 'north', to: 'northcards' }
const NOW = new Date('2026-11-03T12:00:00.000Z')

let sqlite: DatabaseSync
let db: D1Database

describe('the phone after a copy', () => {
  const env = () => ({ DB: db, OWNER_EMAIL: PERSON, CAPTURE_REPLAY_SECRET: 'replay-secret' })
  let keys: Record<'old' | 'new', string>
  let linked: number
  let copied: Copy

  /** One message as each shortcut sends it: the old one with the typed word, the new one with the app's name. */
  async function send(
    by: 'old' | 'new',
    title: string,
    body: string,
    minute: number,
  ): Promise<string> {
    const names = { old: { source: 'north' }, new: { app: 'NorthCards', bundle: 'com.example.north', subtitle: '' } }
    const reasons: string[] = []
    const request = new Request('https://capture.example.test/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keys[by]}` },
      body: JSON.stringify({ ...names[by], title, body, date: `2026-11-03T10:${minute}:00+01:00` }),
    })
    await handleCapture(request, env(), {
      captures: createD1CaptureRepository(env()),
      access: createD1AccessRepository(env()),
      now: () => NOW,
      log: (line) => void reasons.push(line.reason),
    })
    return reasons.join()
  }
  const open = async () => createD1CaptureRepository(env()).listOpenRecommendations(PERSON, 10)
  const PAID = (shop: string) => `Paid 20,00 EUR at ${shop} with card *4321`

  beforeEach(async () => {
    sqlite = migratedDatabase()
    db = sqliteD1(sqlite)
    await createD1AccessRepository(env()).grantAccess(PERSON, PERSON)
    const key = async (label: string) =>
      (await createCaptureKey(createD1CaptureRepository(env()), PERSON, label, NOW))!.key
    keys = { old: await key('Old'), new: await key('New') }
    linked = 7
    sqlite
      .prepare("INSERT INTO accounts (id, owner, name, kind, settlement) VALUES (?, ?, 'Card', 'credit', 'immediate')")
      .run(linked, PERSON)
    await createD1CaptureRepository(env()).saveCard(PERSON, {
      source: 'north',
      digitsKind: 'card',
      digits: '4321',
      accountId: linked,
    })
    // The wordings as the Worker stores them: two shops teach it where the shop sits.
    await send('old', 'Card payment', PAID('Corner Kiosk'), 10)
    await send('old', 'Card payment', PAID('Example Cafe'), 13)
    await send('old', 'Returned', 'Money back 9,50 EUR on card *4321', 16)
    await send('old', 'Balance', 'Your balance is 88,00 EUR', 19)
    sqlite.exec(`UPDATE recommendations SET state = 'dismissed', decided_at = '2026-11-03';
      UPDATE capture_templates SET accepts = 3, type = 'expense', type_streak = 2 WHERE title = 'card payment';
      UPDATE capture_templates SET accepts = 2, type = 'refund', type_streak = 2 WHERE title = 'returned';
      UPDATE capture_templates SET ignored_at = '2026-11-03' WHERE title = 'balance'`)
    copied = await planCopy(db, ASK)
    await applyCopy(db, copied)
  })

  it.each<['old' | 'new', string, string, string, string | null, string]>([
    ['new', 'Card payment', PAID('New Shop'), 'stored', 'New Shop', 'expense'],
    ['old', 'Card payment', PAID('New Shop'), 'stored', 'New Shop', 'expense'],
    ['new', 'Returned', 'Money back 7,00 EUR on card *4321', 'stored', 'Money back 7,00 EUR on card *4321', 'refund'],
    ['old', 'Returned', 'Money back 7,00 EUR on card *4321', 'stored', 'Money back 7,00 EUR on card *4321', 'refund'],
  ])(
    'the %s shortcut alone: %s arrives with its account, its text and its type',
    async (by, title, body, reason, text, type) => {
      expect(await send(by, title, body, 30)).toBe(reason)
      const [payment, ...more] = await open()
      expect(more).toEqual([])
      expect(payment).toMatchObject({ accountId: linked, merchantRaw: text, suggestion: { type, reasons: [] } })
    },
  )

  it.each<'old' | 'new'>(['old', 'new'])('the %s shortcut alone: a muted wording stays muted', async (by) => {
    expect(await send(by, 'Balance', 'Your balance is 66,00 EUR', 30)).toBe('ignored-shape')
    expect(await open()).toEqual([])
  })

  it.each<[string, ['old' | 'new', 'old' | 'new']]>([
    ['the old first', ['old', 'new']],
    ['the new first', ['new', 'old']],
  ])('both on, %s: one payment', async (_name, [first, second]) => {
    expect(await send(first, 'Card payment', PAID('New Shop'), 30)).toBe('stored')
    expect(await send(second, 'Card payment', PAID('New Shop'), 30)).toBe('grouped')
    expect(await open()).toMatchObject([{ accountId: linked, merchantRaw: 'New Shop' }])
  })

  it('an undo leaves the old shortcut as it was', async () => {
    await undoCopy(db, copied)
    expect(sqlite.prepare("SELECT * FROM capture_templates WHERE source = 'northcards'").all()).toEqual([])
    await send('old', 'Card payment', PAID('New Shop'), 30)
    expect(await open()).toMatchObject([{ accountId: linked, merchantRaw: 'New Shop' }])
  })
})
