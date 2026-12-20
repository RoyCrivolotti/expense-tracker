import { describe, expect, it } from 'vitest'
import { INVENTED } from '#functions/_shared/testing/inventedDetails.ts'
import { inventedExif } from '#functions/_shared/testing/inventedExif.ts'
import { inventedProfile } from '#functions/_shared/testing/inventedProfile.ts'
import { pngChunk } from '#functions/_shared/testing/inventedPhotos.ts'
import { ascii, concat, text, type Bytes } from './bytes'
import { cleanColorProfile } from './colorProfile'
import { orientationBlock } from './orientation'
import { cleanPng } from './png'

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
const HEAD = pngChunk('IHDR', new Uint8Array(13))
const DATA = pngChunk('IDAT', Uint8Array.of(1, 2, 3))
const END = pngChunk('IEND', new Uint8Array(0))
const png = (...chunks: Uint8Array[]) => concat([SIGNATURE, HEAD, ...chunks])

async function through(
  stream: CompressionStream | DecompressionStream,
  bytes: Bytes,
): Promise<Bytes> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())
}
const pack = (bytes: Bytes) => through(new CompressionStream('deflate'), bytes)

/** The data of the chunk after `IHDR`. */
const second = (photo: Uint8Array) => {
  const at = SIGNATURE.length + HEAD.length
  return { name: text(photo, at + 4, 4), data: photo.slice(at + 8, photo.length - DATA.length - END.length - 4) }
}

describe('cleanPng', () => {
  it('copies every chunk the picture is drawn with, in order', async () => {
    const chunks: [string, number][] = [
      ['PLTE', 768],
      ['tRNS', 256],
      ['gAMA', 4],
      ['cHRM', 32],
      ['sRGB', 1],
      ['cICP', 4],
      ['acTL', 8],
      ['fcTL', 26],
    ]
    const drawn = chunks.map(([name, length]) => pngChunk(name, new Uint8Array(length).fill(7)))
    const photo = png(...drawn, DATA, DATA, pngChunk('fdAT', Uint8Array.of(9)), END)
    expect(await cleanPng(photo)).toEqual(photo)
    // A byte too many is room to write in.
    const long = chunks.map(([name, length]) => pngChunk(name, new Uint8Array(length + 1)))
    expect(await cleanPng(png(...long, DATA, END))).toEqual(png(DATA, END))
  })

  it('leaves out every other chunk, before the picture and after it', async () => {
    for (const name of ['tEXt', 'zTXt', 'iTXt', 'tIME', 'eXIf', 'iCCP', 'pHYs', 'caBX', 'iDOT', 'toString']) {
      const note = pngChunk(name.slice(0, 4), ascii(INVENTED.owner))
      expect(await cleanPng(png(note, note, DATA, note, END)), name).toEqual(png(DATA, END))
    }
  })

  it('writes the orientation anew, from the first block only', async () => {
    const blocks = [7, 3].map((orientation) => pngChunk('eXIf', inventedExif({ orientation })))
    expect(await cleanPng(png(...blocks, DATA, END))).toEqual(png(pngChunk('eXIf', orientationBlock(7)), DATA, END))
  })

  it('writes the profile anew under a name of its own', async () => {
    const profile = inventedProfile({ points: 300 })
    const named = async (name: string) => pngChunk('iCCP', concat([ascii(`${name}\0\0`), await pack(profile)]))
    const cleaned = await cleanPng(png(await named(INVENTED.display), DATA, END))
    const { name, data } = second(cleaned!)
    expect(name).toBe('iCCP')
    expect(text(data, 0, 5)).toBe('RGB\0\0')
    expect(await through(new DecompressionStream('deflate'), data.slice(5))).toEqual(cleanColorProfile(profile))
    // 79 letters is the most a name can have, and one is the least.
    for (const wrong of ['', 'x'.repeat(80)]) {
      expect(await cleanPng(png(await named(wrong), DATA, END))).toEqual(png(DATA, END))
    }
  })

  it('drops a profile that cannot be unpacked, or that unpacks to far more than a profile', async () => {
    const huge = concat([inventedProfile(), new Uint8Array(40_000_000)])
    for (const packed of [ascii(INVENTED.display), await pack(huge)]) {
      const chunk = pngChunk('iCCP', concat([ascii('name\0\0'), packed]))
      expect(await cleanPng(png(chunk, DATA, END))).toEqual(png(DATA, END))
    }
  })

  it('stops at the end of the picture', async () => {
    expect(await cleanPng(png(DATA, END, ascii(INVENTED.hidden), DATA, END))).toEqual(png(DATA, END))
  })

  it.each([
    ['no end', png(DATA)],
    ['no data', png(END)],
    ['no header', concat([SIGNATURE, DATA, END])],
    ['a header of another length', concat([SIGNATURE, pngChunk('IHDR', new Uint8Array(14)), DATA, END])],
    ['an end that holds something', png(DATA, pngChunk('IEND', ascii(INVENTED.owner)))],
    ['a chunk longer than the file', png(pngChunk('IDAT', new Uint8Array(90)).subarray(0, 60))],
  ])('refuses one with %s', async (_, photo) => {
    expect(await cleanPng(photo)).toBeNull()
  })
})
