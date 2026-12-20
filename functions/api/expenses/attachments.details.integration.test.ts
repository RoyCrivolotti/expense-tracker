// @vitest-environment node
/**
 * A photo sent to the upload route as any client may send it, with invented details in every place it has for them, and
 * read back from the bucket and from the route that serves it. The browser's own shrinking plays no part here.
 */
import sharp, { type Sharp } from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionAttachment } from '#src/domain/types.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createExpenseWorld, pinClock, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { detailsIn, INVENTED } from '#functions/_shared/testing/inventedDetails.ts'
import { jpegWithDetails, pngWithDetails, webpWithDetails } from '#functions/_shared/testing/inventedPhotos.ts'
import { seedLedger } from '#functions/_shared/testing/seedLedger.ts'
import { plainJpeg } from '#functions/_shared/testing/seedBodies.ts'
import { onRequestPost as upload } from './attachments/index'
import { onRequestGet as getAttachment } from './attachments/[id]'

let world: World
let transactionId: number
let stored: Map<string, Uint8Array>

beforeEach(async () => {
  pinClock('2026-10-15')
  const sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  transactionId = (await seedLedger(world)).transactions[1]!
  stored = new Map()
  const bucket = world.env.RECEIPTS!
  const put = bucket.put.bind(bucket) as (
    key: string,
    body: ArrayBuffer,
  ) => Promise<R2Object>
  bucket.put = ((
    key: string,
    body: ArrayBuffer,
  ) => {
    stored.set(key, new Uint8Array(body))
    return put(key, body)
  }) as typeof bucket.put
})

afterEach(() => {
  vi.useRealTimers()
})

const SIZE = { width: 64, height: 40 }
const drawn = (background: string) => sharp({ create: { ...SIZE, channels: 3, background } })
const bytesOf = async (made: Sharp) => new Uint8Array(await made.toBuffer())

const PHOTOS: Record<string, () => Promise<Uint8Array>> = {
  jpg: async () => jpegWithDetails(await bytesOf(drawn('#a34').jpeg()), { orientation: 6 }),
  png: async () => pngWithDetails(await bytesOf(drawn('#3a4').png()), { orientation: 3 }),
  webp: async () => webpWithDetails(await bytesOf(drawn('#34a').webp()), SIZE, { orientation: 8 }),
}

function send(
  file: Uint8Array,
  thumb?: Uint8Array,
): Promise<Response> {
  const form = new FormData()
  form.set('transactionId', String(transactionId))
  form.set('file', new Blob([file.slice()], { type: 'application/octet-stream' }), 'lunch')
  if (thumb) form.set('thumb', new Blob([thumb.slice()]), 'thumb.jpg')
  return world.call(upload, { method: 'POST', path: '/attachments', rawBody: form })
}

async function served(
  id: number,
  query = '',
): Promise<Uint8Array> {
  const response = await world.call(getAttachment, {
    path: `/attachments/${id}${query}`,
    params: { id: String(id) },
  })
  expect(response.status).toBe(200)
  return new Uint8Array(await response.arrayBuffer())
}

describe('POST /attachments with a photo that tells about its owner', () => {
  it.each(Object.keys(PHOTOS))('stores and serves a %s with none of it, and the same picture', async (kind) => {
    const photo = await PHOTOS[kind]!()
    const thumb = await PHOTOS.jpg!()
    expect(detailsIn(photo).length).toBeGreaterThan(10)

    const response = await send(photo, thumb)

    expect(response.status).toBe(201)
    const receipt = await response.json<TransactionAttachment>()
    expect([...stored.keys()].map((key) => key.replace(/^.*\/[0-9a-f]{64}/, ''))).toEqual([`.${kind}`, '_thumb.jpg'])
    for (const bytes of stored.values()) expect(detailsIn(bytes)).toEqual([])
    const [file, small] = [await served(receipt.id), await served(receipt.id, '?variant=thumb')]
    expect([file, small]).toEqual([...stored.values()])
    // What counts against the quota is what is kept, not what was sent.
    expect(receipt.byteSize).toBe(file.length + small.length)
    const look = (bytes: Uint8Array) => sharp(bytes).autoOrient().raw().toBuffer()
    expect(await look(file)).toEqual(await look(photo))
  })

  it('names the file by what is stored, so the same photo with other details is one receipt', async () => {
    const plain = await bytesOf(drawn('#222').jpeg())
    const ids = []
    for (const little of [true, false]) {
      const response = await send(jpegWithDetails(plain, { little, orientation: 6 }))
      ids.push((await response.json<TransactionAttachment>()).id)
    }
    expect(ids[0]).toBe(ids[1])
    expect(stored.size).toBe(1)
  })

  it('refuses a photo it cannot clean, and a small copy it cannot clean, with nothing stored', async () => {
    const broken = (await PHOTOS.jpg!()).slice(0, 300)
    for (const [file, thumb] of [[broken], [plainJpeg(), broken]] as [Uint8Array, Uint8Array?][]) {
      const response = await send(file, thumb)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'Receipts must be a JPEG, PNG, WebP or PDF' })
    }
    expect(stored.size).toBe(0)
  })

  it('holds what is stored to the limits, not only what was sent', async () => {
    // Cut short, so cleaning adds the two bytes of its end.
    const grows = plainJpeg(66).slice(0, 64)
    const used = plainJpeg().length
    const tries: [Partial<World['env']>, Uint8Array, Uint8Array?][] = [
      [{ RECEIPT_MAX_FILE_BYTES: '64' }, grows],
      [{ RECEIPT_MAX_FILE_BYTES: '64' }, plainJpeg(), grows],
      [{ RECEIPT_MAX_OWNER_BYTES: String(used + 64) }, grows],
      [{ RECEIPT_MAX_OWNER_BYTES: String(used + 128) }, plainJpeg(), grows],
    ]
    for (const [limit, file, thumb] of tries) {
      Object.assign(world.env, { RECEIPT_MAX_FILE_BYTES: '1000', RECEIPT_MAX_OWNER_BYTES: '1000' }, limit)
      expect((await send(file, thumb)).status).toBe(400)
      expect(stored.size).toBe(0)
    }
    // The last of them, with nothing that grows, is just within.
    expect((await send(plainJpeg(), plainJpeg())).status).toBe(201)
  })

  it('refuses a HEIC, as before', async () => {
    const heic = new TextEncoder().encode(`\0\0\0\x18ftypheic\0\0\0\0mif1heic${INVENTED.placeName}`)
    expect((await send(heic)).status).toBe(400)
    expect(stored.size).toBe(0)
  })

  it('stores a PDF as it came', async () => {
    const pdf = new TextEncoder().encode(`%PDF-1.7\n1 0 obj << /Author (${INVENTED.owner}) >> endobj\n%%EOF`)
    expect((await send(pdf)).status).toBe(201)
    expect([...stored.values()]).toEqual([pdf])
  })
})
