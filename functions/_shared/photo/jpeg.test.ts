import { describe, expect, it } from 'vitest'
import { detailsIn, INVENTED } from '#functions/_shared/testing/inventedDetails.ts'
import { inventedExif } from '#functions/_shared/testing/inventedExif.ts'
import { inventedProfile } from '#functions/_shared/testing/inventedProfile.ts'
import { jpegSegment } from '#functions/_shared/testing/inventedPhotos.ts'
import { ascii, concat, text } from './bytes'
import { cleanJpeg } from './jpeg'
import { orientationIn } from './orientation'

const START = Uint8Array.of(0xff, 0xd8)
const END = Uint8Array.of(0xff, 0xd9)
const FRAME = jpegSegment(0xc0, Uint8Array.of(8, 0, 8, 0, 8, 1, 1, 0x11, 0))
const SCAN = jpegSegment(0xda, Uint8Array.of(1, 1, 0, 0, 63, 0))
/** Compressed data with stuffed 0xFF bytes, one of them written twice, and a restart mark in it. */
const DATA = Uint8Array.of(1, 2, 0xff, 0, 3, 0xff, 0xd3, 4, 0xff, 0xff, 0, 5)
const PICTURE = concat([FRAME, SCAN, DATA])

const jpeg = (...parts: Uint8Array[]) => concat([START, ...parts])
const exif = (orientation: number) => jpegSegment(0xe1, ascii('Exif\0\0'), inventedExif({ orientation }))
const orientationOf = (photo: Uint8Array | null) =>
  photo && text(photo, 6, 4) === 'Exif' ? orientationIn(photo.subarray(12)) : null

describe('cleanJpeg', () => {
  it('copies every segment the picture is drawn with, in order', () => {
    const tables = [0xc4, 0xcc, 0xdb].map((code) => jpegSegment(code, Uint8Array.of(code, 1, 2)))
    tables.push(...[0xdc, 0xdd].map((code) => jpegSegment(code, Uint8Array.of(0, 8))))
    const photo = jpeg(...tables, PICTURE, tables[0]!, SCAN, DATA, END)
    expect(cleanJpeg(photo)).toEqual(photo)
  })

  it.each([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])(
    'takes 0x%x for the start of a picture',
    (code) => {
      const photo = jpeg(jpegSegment(code, Uint8Array.of(8)), SCAN, DATA, END)
      expect(cleanJpeg(photo)).toEqual(photo)
    },
  )

  it.each([0xdc, 0xdd])('leaves out a number (0x%x) with something written after it', (code) => {
    const noted = jpegSegment(code, Uint8Array.of(0, 8), ascii(INVENTED.owner))
    expect(cleanJpeg(jpeg(noted, PICTURE, END))).toEqual(jpeg(PICTURE, END))
  })

  it('leaves out every segment it does not know, before the picture and inside it', () => {
    const known = new Set([0xc0, 0xc4, 0xcc, 0xd8, 0xd9, 0xda, 0xdb, 0xdc, 0xdd])
    const frames = (code: number) => code >= 0xc0 && code <= 0xcf && code !== 0xc8
    for (let code = 2; code < 0xff; code += 1) {
      if (known.has(code) || frames(code) || (code >= 0xd0 && code <= 0xd7)) continue
      const note = jpegSegment(code, ascii(INVENTED.owner))
      expect(cleanJpeg(jpeg(note, FRAME, SCAN, DATA, note, SCAN, DATA, END)), code.toString(16)).toEqual(
        jpeg(PICTURE, SCAN, DATA, END),
      )
    }
  })

  it('keeps the resolution, not the small picture after it', () => {
    const jfif = [ascii('JFIF\0'), Uint8Array.of(1, 2, 1, 0, 72, 0, 73)]
    const small = [Uint8Array.of(2, 3), ascii(INVENTED.thumbnail)]
    const again = jpegSegment(0xe0, ascii('JFXX\0'), ascii(INVENTED.thumbnail))
    expect(cleanJpeg(jpeg(jpegSegment(0xe0, ...jfif, ...small), again, PICTURE, END))).toEqual(
      jpeg(jpegSegment(0xe0, ...jfif, Uint8Array.of(0, 0)), PICTURE, END),
    )
  })

  it.each([0, 1, 2])('keeps how the colours are coded (%s), not what is written around it', (transform) => {
    const adobe = [ascii('Adobe'), Uint8Array.of(0, 101, 1, 2, 3, 4, transform)]
    expect(cleanJpeg(jpeg(jpegSegment(0xee, ...adobe, ascii(INVENTED.owner)), PICTURE, END))).toEqual(
      jpeg(jpegSegment(0xee, ascii('Adobe'), Uint8Array.of(0, 100, 0, 0, 0, 0, transform)), PICTURE, END),
    )
  })

  it('reads a name only in the segment it belongs to, and whole', () => {
    const cut = [jpegSegment(0xe0, ascii('JFIF\0\x01')), jpegSegment(0xee, ascii('Adobe\0d'))]
    const elsewhere = [
      jpegSegment(0xe4, ascii('JFIF\0'), new Uint8Array(9)),
      jpegSegment(0xe4, ascii('Adobe'), new Uint8Array(9)),
      jpegSegment(0xe4, ascii('Exif\0\0'), inventedExif({ orientation: 6 })),
      jpegSegment(0xe4, ascii('ICC_PROFILE\0\x01\x01'), inventedProfile()),
    ]
    expect(cleanJpeg(jpeg(...cut, ...elsewhere, PICTURE, END))).toEqual(jpeg(PICTURE, END))
  })

  it('turns the photo as its first EXIF block says, the one a browser reads', () => {
    expect(orientationOf(cleanJpeg(jpeg(exif(6), exif(3), PICTURE, END)))).toBe(6)
    expect(orientationOf(cleanJpeg(jpeg(exif(1), exif(3), PICTURE, END)))).toBeNull()
    expect(cleanJpeg(jpeg(FRAME, SCAN, DATA, exif(3), SCAN, DATA, END))).toEqual(jpeg(PICTURE, SCAN, DATA, END))
  })

  it('puts a profile cut in parts together by their numbers', () => {
    const profile = inventedProfile({ points: 256 })
    const part = (
      number: number,
      from: number,
      to: number,
    ) => jpegSegment(0xe2, ascii('ICC_PROFILE\0'), Uint8Array.of(number, 3), profile.subarray(from, to))
    const parts = [part(1, 0, 200), part(2, 200, 450), part(3, 450, profile.length)]
    const ordered = cleanJpeg(jpeg(...parts, PICTURE, END))
    const mixed = cleanJpeg(jpeg(parts[2]!, parts[0]!, parts[1]!, parts[1]!, PICTURE, END))
    expect(text(ordered!, 6, 11)).toBe('ICC_PROFILE')
    expect(mixed).toEqual(ordered)
    // With one missing there is nothing to read the colours with.
    expect(cleanJpeg(jpeg(parts[0]!, parts[1]!, PICTURE, END))).toEqual(jpeg(PICTURE, END))
  })

  it.each([
    ['a second photo', jpeg(exif(3), PICTURE, END)],
    ['anything else', ascii(INVENTED.hidden)],
  ])('stops at the end of the picture, before %s', (_, after) => {
    expect(cleanJpeg(jpeg(PICTURE, END, after))).toEqual(jpeg(PICTURE, END))
  })

  it('stops at a second photo that starts before the first has ended', () => {
    expect(cleanJpeg(jpeg(PICTURE, jpeg(exif(3), PICTURE, END)))).toEqual(jpeg(PICTURE, END))
  })

  it('ends a picture that was cut short, so that nothing can be read past it', () => {
    expect(cleanJpeg(jpeg(PICTURE))).toEqual(jpeg(PICTURE, END))
    expect(cleanJpeg(jpeg(PICTURE, Uint8Array.of(0xff)))).toEqual(jpeg(PICTURE, END))
  })

  it('reads past stray bytes between segments and drops them', () => {
    const stray = concat([ascii(INVENTED.owner), Uint8Array.of(0xff, 0, 0xff, 0xff, 0xff, 0x01)])
    const cleaned = cleanJpeg(jpeg(stray, exif(8), stray, PICTURE, Uint8Array.of(0xff, 0xff), END))
    expect(orientationOf(cleaned)).toBe(8)
    expect(detailsIn(cleaned!)).toEqual([])
    expect(cleaned!.subarray(-PICTURE.length - 2)).toEqual(concat([PICTURE, END]))
  })

  it.each([
    ['no picture', jpeg(exif(6), END)],
    ['a frame with no scan', jpeg(FRAME, END)],
    ['a scan with no frame', jpeg(SCAN, DATA, END)],
    ['a segment longer than the file', jpeg(PICTURE, Uint8Array.of(0xff, 0xe1, 0x20, 0))],
    ['a length shorter than itself', jpeg(Uint8Array.of(0xff, 0xe1, 0, 1), PICTURE, END)],
    ['a code at the very end', jpeg(PICTURE, Uint8Array.of(0xff, 0xe1))],
  ])('refuses %s', (_, photo) => {
    expect(cleanJpeg(photo)).toBeNull()
  })
})
