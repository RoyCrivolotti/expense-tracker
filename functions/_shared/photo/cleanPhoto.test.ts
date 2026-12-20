/** Every format with the invented details in every place it has for them: none is left, and the picture is the same. */
import sharp, { type Sharp } from 'sharp'
import { describe, expect, it } from 'vitest'
import { sniffContentType } from '#src/domain/data/receiptRules.ts'
import { detailsIn } from '#functions/_shared/testing/inventedDetails.ts'
import { inventedProfile } from '#functions/_shared/testing/inventedProfile.ts'
import {
  jpegSegment,
  jpegWithDetails,
  pngChunk,
  pngWithDetails,
  riff,
  webpChunk,
  webpChunks,
  webpWithDetails,
  type PhotoOptions,
} from '#functions/_shared/testing/inventedPhotos.ts'
import { concat, MAX_PARTS } from './bytes'
import { cleanPhoto } from './cleanPhoto'

/** A picture no turn or mirror leaves as it was, with noise so that the compressed data holds every kind of byte. */
function picture(
  width: number,
  height: number,
  channels: 3 | 4 = 3,
): Sharp {
  const pixels = new Uint8Array(width * height * channels)
  let noise = width * 31 + height
  for (let i = 0; i < pixels.length; i += 1) {
    noise = (noise * 1103515245 + 12345) & 0x7fffffff
    const pixel = Math.floor(i / channels)
    const corner = (pixel % width < width / 2 ? 1 : 0) + (pixel < (width * height) / 2 ? 2 : 0)
    pixels[i] = (corner === i % channels ? 200 : 40) + ((noise >> 16) & 31)
  }
  return sharp(pixels, { raw: { width, height, channels } })
}

const bytesOf = async (made: Sharp) => new Uint8Array(await made.toBuffer())

/** What a viewer shows: turned as the photo says, its colours read through its profile. */
async function shown(photo: Uint8Array) {
  const { data, info } = await sharp(photo, { animated: true }).autoOrient().raw().toBuffer({ resolveWithObject: true })
  return { size: [info.width, info.height, info.channels], pixels: new Uint8Array(data) }
}

async function clean(photo: Uint8Array): Promise<Uint8Array> {
  const type = sniffContentType(photo)
  if (!type || type === 'application/pdf') throw new Error('not a photo')
  const out = await cleanPhoto(photo, type)
  if (!out) throw new Error('refused')
  return out
}

const [WIDE, TALL] = [
  { width: 61, height: 34 },
  { width: 40, height: 93 },
]

const FORMATS: Record<string, (options: PhotoOptions) => Promise<Uint8Array>> = {
  'a JPEG': async (options) => jpegWithDetails(await bytesOf(picture(61, 34).jpeg({ quality: 93 })), options),
  'a progressive JPEG': async (options) =>
    jpegWithDetails(
      await bytesOf(picture(40, 93).jpeg({ progressive: true, chromaSubsampling: '4:4:4', quality: 60 })),
      options,
    ),
  'a PNG': async (options) => pngWithDetails(await bytesOf(picture(61, 34).png()), options),
  'a PNG with a palette and transparency': async (options) =>
    pngWithDetails(await bytesOf(picture(40, 93, 4).png({ palette: true })), options),
  'a WebP': async (options) => webpWithDetails(await bytesOf(picture(61, 34).webp({ quality: 77 })), WIDE, options),
  'a WebP without loss': async (options) =>
    webpWithDetails(await bytesOf(picture(40, 93, 4).webp({ lossless: true })), TALL, { ...options, exifMark: true }),
  'a WebP with transparency': async (options) =>
    webpWithDetails(await bytesOf(picture(40, 93, 4).webp({ quality: 50 })), TALL, options),
}

const ORIENTATIONS = [undefined, 1, 2, 3, 4, 5, 6, 7, 8]

describe.each(Object.entries(FORMATS))('%s', (_, make) => {
  it.each(ORIENTATIONS)('keeps none of the details and shows the same picture, with orientation %s', async (way) => {
    for (const little of [true, false]) {
      const photo = await make({ little, ...(way === undefined ? {} : { orientation: way }) })
      expect(detailsIn(photo).length).toBeGreaterThan(10)

      const stored = await clean(photo)

      expect(detailsIn(stored)).toEqual([])
      expect(await shown(stored)).toEqual(await shown(photo))
      const { orientation, exif, xmp, iptc, comments } = await sharp(stored).metadata()
      expect(orientation ?? 1).toBe(way ?? 1)
      expect(exif?.length ?? 0).toBeLessThanOrEqual(32)
      expect({ xmp, iptc, comments }).toEqual({})
    }
  })

  it('is the same file when it is cleaned again', async () => {
    for (const orientation of [1, 6]) {
      const once = await clean(await make({ orientation }))
      expect(await clean(once)).toEqual(once)
    }
  })

  it('keeps the colours of its profile, whatever kind of curve it has, and nothing else of it', async () => {
    for (const points of [0, 2, 1024]) {
      const photo = await make({ profile: inventedProfile({ points }) })
      const without = await make({ profile: null })

      const stored = await clean(photo)

      expect(await shown(stored)).toEqual(await shown(photo))
      // The profile does change what is seen, so the line above says something.
      expect(await shown(photo)).not.toEqual(await shown(without))
      const { icc } = await sharp(stored).metadata()
      expect(icc).toBeDefined()
      expect(detailsIn(icc!)).toEqual([])
      expect((await sharp(await clean(without)).metadata()).icc).toBeUndefined()
    }
  })

  it('is refused, never stored as it came, when it is cut short before the picture', async () => {
    const photo = await make({ orientation: 6 })
    const type = sniffContentType(photo)!
    for (let length = 12; length < 1200; length += 7) {
      expect(await cleanPhoto(photo.subarray(0, length), type as 'image/jpeg')).toBeNull()
    }
  })
})

describe('other pictures', () => {
  it.each([
    ['a gray JPEG', async () => jpegWithDetails(await bytesOf(picture(61, 34).grayscale().jpeg()), GRAY)],
    ['a gray PNG', async () => pngWithDetails(await bytesOf(picture(61, 34).grayscale().png()), GRAY)],
    [
      'a PNG of 16 bits a colour',
      async () => pngWithDetails(await bytesOf(picture(61, 34).toColourspace('rgb16').png()), {}),
    ],
    [
      'a JPEG of four inks',
      async () =>
        jpegWithDetails(await bytesOf(picture(61, 34).toColourspace('cmyk').jpeg()), { profile: null, orientation: 3 }),
    ],
    [
      'a WebP that moves',
      async () =>
        webpWithDetails(
          await bytesOf(
            sharp([await bytesOf(picture(61, 34).png()), await bytesOf(picture(61, 34).negate().png())], {
              join: { animated: true },
            }).webp({ quality: 80 }),
          ),
          WIDE,
        ),
    ],
  ])('%s keeps none of the details and shows the same picture', async (_, make) => {
    const photo = await make()
    const stored = await clean(photo)
    expect(detailsIn(stored)).toEqual([])
    expect(await shown(stored)).toEqual(await shown(photo))
    expect((await sharp(stored).metadata()).pages).toBe((await sharp(photo).metadata()).pages)
  })

  it('a photo with nothing beside the picture is stored byte for byte', async () => {
    const plain = [
      await bytesOf(picture(61, 34).jpeg()),
      await bytesOf(picture(61, 34).webp()),
      await bytesOf(picture(40, 93, 4).webp()),
    ]
    for (const photo of plain) expect(await clean(photo)).toEqual(photo)
  })

  it('is refused when it has more parts than any photo', async () => {
    const none = new Uint8Array(0)
    const many = (part: Uint8Array) => concat(Array.from({ length: MAX_PARTS }, () => part))
    const jpeg = await bytesOf(picture(61, 34).jpeg())
    const png = await bytesOf(picture(61, 34).png())
    const [webp] = webpChunks(await bytesOf(picture(61, 34).webp()))
    const head = webpChunk('VP8X', Uint8Array.of(0, 0, 0, 0, 60, 0, 0, 33, 0, 0))
    expect(
      await cleanPhoto(concat([jpeg.subarray(0, 2), many(jpegSegment(0xe4)), jpeg.subarray(2)]), 'image/jpeg'),
    ).toBeNull()
    expect(
      await cleanPhoto(concat([png.subarray(0, 33), many(pngChunk('teSt', none)), png.subarray(33)]), 'image/png'),
    ).toBeNull()
    expect(
      await cleanPhoto(riff([head, webpChunk('VP8 ', webp!.data), many(webpChunk('NOTE', none))]), 'image/webp'),
    ).toBeNull()
  })

  it('never fails on damaged bytes: it is cleaned or refused', async () => {
    let chance = 7
    const next = (below: number) => {
      chance = (chance * 1103515245 + 12345) & 0x7fffffff
      return (chance >> 8) % below
    }
    for (const make of Object.values(FORMATS)) {
      const photo = await make({ orientation: 8 })
      const type = sniffContentType(photo)! as 'image/jpeg'
      for (let round = 0; round < 150; round += 1) {
        const damaged = photo.slice()
        for (let i = 0; i < 4; i += 1) damaged[12 + next(damaged.length - 12)] = next(256)
        const out = await cleanPhoto(damaged, type)
        expect(out === null || out instanceof Uint8Array).toBe(true)
      }
    }
  })
})

const GRAY: PhotoOptions = { profile: inventedProfile({ gray: true, points: 64 }), orientation: 5 }
