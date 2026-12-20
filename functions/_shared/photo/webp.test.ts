import { describe, expect, it } from 'vitest'
import { INVENTED } from '#functions/_shared/testing/inventedDetails.ts'
import { inventedExif } from '#functions/_shared/testing/inventedExif.ts'
import { inventedProfile } from '#functions/_shared/testing/inventedProfile.ts'
import { riff, webpChunk } from '#functions/_shared/testing/inventedPhotos.ts'
import { ascii, concat, MAX_PARTS } from './bytes'
import { cleanColorProfile } from './colorProfile'
import { orientationBlock } from './orientation'
import { cleanWebp } from './webp'

const SIZE = [60, 0, 0, 33, 0, 0]
const extended = (
  flags: number,
  ...reserved: number[]
) => webpChunk('VP8X', Uint8Array.of(flags, ...(reserved.length ? reserved : [0, 0, 0]), ...SIZE))
const LOSSY = webpChunk('VP8 ', Uint8Array.of(1, 2, 3))
const LOSSLESS = webpChunk('VP8L', Uint8Array.of(4, 5, 6, 7))
const ALPHA = webpChunk('ALPH', Uint8Array.of(8))
const NOTE = webpChunk('NOTE', ascii(INVENTED.owner))
const FRAME_HEAD = new Uint8Array(16).fill(3)
const frame = (...inside: Uint8Array[]) => webpChunk('ANMF', concat([FRAME_HEAD, ...inside]))
const ANIM = webpChunk('ANIM', new Uint8Array(6))

describe('cleanWebp', () => {
  it.each([
    ['lossy', LOSSY],
    ['lossless', LOSSLESS],
  ])('keeps the one chunk of a plain %s picture and nothing after it', (_, picture) => {
    expect(cleanWebp(riff([picture, NOTE, LOSSY]))).toEqual(riff([picture]))
  })

  it('keeps the chunks an extended picture is drawn with', () => {
    for (const photo of [
      riff([extended(0x10), ALPHA, LOSSY]),
      riff([extended(0x10), LOSSLESS]),
      riff([extended(0x12), ANIM, frame(ALPHA, LOSSY), frame(LOSSLESS)]),
    ]) {
      expect(cleanWebp(photo)).toEqual(photo)
    }
  })

  it('leaves out every other chunk, also inside a frame, and says so in the flags', () => {
    const xmp = webpChunk('XMP ', ascii(INVENTED.owner))
    const noted = [NOTE, xmp, webpChunk('EXIF', inventedExif()), webpChunk('ICCP', ascii(INVENTED.display))]
    expect(cleanWebp(riff([extended(0xff, 1, 2, 3), ...noted, LOSSY, ...noted]))).toEqual(riff([extended(0x12), LOSSY]))
    expect(cleanWebp(riff([extended(0x0e), ANIM, frame(NOTE, LOSSY, NOTE)]))).toEqual(
      riff([extended(0x02), ANIM, frame(LOSSY)]),
    )
  })

  it('drops parts of another length than they have', () => {
    const photo = riff([extended(0), webpChunk('ANIM', new Uint8Array(8)), frame(NOTE), LOSSY])
    expect(cleanWebp(photo)).toEqual(riff([extended(0), LOSSY]))
    const short = webpChunk('ANMF', new Uint8Array(15))
    expect(cleanWebp(riff([extended(0), short, LOSSY]))).toEqual(riff([extended(0), LOSSY]))
  })

  it.each(['', 'Exif\0\0'])('writes the orientation anew, after the mark it had (%j)', (mark) => {
    const photo = riff([extended(0), LOSSY, webpChunk('EXIF', concat([ascii(mark), inventedExif({ orientation: 5 })]))])
    expect(cleanWebp(photo)).toEqual(
      riff([extended(0x08), LOSSY, webpChunk('EXIF', concat([ascii(mark), orientationBlock(5)]))]),
    )
  })

  it('writes the profile anew', () => {
    const profile = inventedProfile()
    expect(cleanWebp(riff([extended(0), webpChunk('ICCP', profile), LOSSY]))).toEqual(
      riff([extended(0x20), webpChunk('ICCP', cleanColorProfile(profile)!), LOSSY]),
    )
  })

  it('keeps the first profile and the first orientation only, as a browser reads them', () => {
    const exif = (orientation: number) => webpChunk('EXIF', inventedExif({ orientation }))
    const profiles = [0, 64].map((points) => webpChunk('ICCP', inventedProfile({ points })))
    const photo = (...orientations: number[]) => riff([extended(0), ...profiles, LOSSY, ...orientations.map(exif)])
    const profile = webpChunk('ICCP', cleanColorProfile(inventedProfile())!)
    expect(cleanWebp(photo(6, 3))).toEqual(
      riff([extended(0x28), profile, LOSSY, webpChunk('EXIF', orientationBlock(6))]),
    )
    // Upright is written by leaving it out, and the second block does not take its place.
    expect(cleanWebp(photo(1, 3))).toEqual(riff([extended(0x20), profile, LOSSY]))
  })

  it('counts the parts inside every frame with those of the file', () => {
    const none = webpChunk('NOTE', new Uint8Array(0))
    const inside = 99
    const full = frame(LOSSY, ...Array.from({ length: inside - 1 }, () => none))
    // The first part, and each frame with what is inside it.
    const frames = Math.floor((MAX_PARTS - 1) / (inside + 1))
    const photo = (count: number) => riff([extended(0x02), ...Array.from({ length: count }, () => full)])
    expect(cleanWebp(photo(frames))).toEqual(
      riff([extended(0x02), ...Array.from({ length: frames }, () => frame(LOSSY))]),
    )
    expect(cleanWebp(photo(frames + 1))).toBeNull()
    expect(cleanWebp(riff([LOSSY, ...Array.from({ length: MAX_PARTS }, () => none)]))).toBeNull()
  })

  it('stops where the file says it ends', () => {
    expect(cleanWebp(concat([riff([LOSSY]), ascii(INVENTED.hidden)]))).toEqual(riff([LOSSY]))
  })

  it('reads a last chunk whose padding was left out', () => {
    const photo = riff([LOSSY])
    const unpadded = photo.slice(0, -1)
    unpadded[4] = unpadded[4]! - 1
    expect(cleanWebp(unpadded)).toEqual(photo)
  })

  it.each([
    ['nothing in it', riff([])],
    ['no picture', riff([extended(0), NOTE])],
    ['no picture first', riff([NOTE, LOSSY])],
    ['a first chunk of another length', riff([webpChunk('VP8X', new Uint8Array(12)), LOSSY])],
    ['a chunk longer than the file', riff([extended(0), LOSSY, LOSSLESS.subarray(0, 10)])],
    ['less than it says', riff([LOSSY]).subarray(0, 20)],
  ])('refuses one with %s', (_, photo) => {
    expect(cleanWebp(photo)).toBeNull()
  })
})
