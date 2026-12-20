import { ascii, concat, MAX_PARTS, text, viewOf, type Bytes } from './bytes'
import { cleanColorProfile } from './colorProfile'
import { orientationBlock, orientationIn } from './orientation'

/**
 * A JPEG is a list of segments, each a 0xFF byte, a code and a length, with the compressed picture after each "start of
 * scan". The segments that draw the picture are copied as they are, so not one pixel changes. Everything else is left out
 * unless it is named here: cameras keep inventing places to write in.
 */
const START = 0xd8
const END = 0xd9
const SCAN = 0xda
const APP0 = 0xe0
const APP1 = 0xe1
const APP2 = 0xe2
const APP14 = 0xee

const PROFILE_MARK = 'ICC_PROFILE\0'

/** Start of frame: the size and the coding of the picture. The three codes left out are tables and a reserved one. */
const isFrame = (code: number) => code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code)

/** Huffman and arithmetic tables, quantization tables. */
const isTable = (code: number) => [0xc4, 0xcc, 0xdb].includes(code)

/** The number of lines and the restart interval: one number of two bytes each, so anything longer is room to write in. */
const isNumber = (code: number) => code === 0xdc || code === 0xdd

/** Codes with no length after them: restart marks and one that means nothing. */
const standsAlone = (code: number) => code === 0x01 || (code >= 0xd0 && code <= 0xd7)

/** What the header says about showing the picture, read out of the segments that are then left behind. */
interface Header {
  jfif: Bytes | null
  adobe: Bytes | null
  /** Undefined until the first EXIF block, which is the one a browser reads. */
  orientation: number | null | undefined
  profile: Map<number, Uint8Array>
}

function segment(
  code: number,
  payload: Uint8Array,
): Bytes {
  const length = payload.length + 2
  return concat([Uint8Array.of(0xff, code, length >> 8, length & 0xff), payload])
}

/** The next code at or after `at`, past any stray bytes, as decoders look for it. */
function nextMarker(
  bytes: Uint8Array,
  at: number,
): { code: number; after: number } | null {
  let i = bytes.indexOf(0xff, at)
  while (i !== -1) {
    while (bytes[i] === 0xff) i += 1
    const code = bytes[i]
    if (code === undefined) return null
    if (code !== 0) return { code, after: i + 1 }
    i = bytes.indexOf(0xff, i)
  }
  return null
}

/** Where the compressed data that starts at `at` stops: the first code that is not part of it, or the end of the file. */
function endOfScan(
  bytes: Uint8Array,
  at: number,
): number {
  let i = bytes.indexOf(0xff, at)
  while (i !== -1) {
    let last = i
    while (bytes[last + 1] === 0xff) last += 1
    const code = bytes[last + 1]
    if (code !== 0 && !(code !== undefined && code >= 0xd0 && code <= 0xd7)) return i
    i = bytes.indexOf(0xff, last + 2)
  }
  return bytes.length
}

/** The resolution, without the small picture that may follow it. */
function jfifIn(payload: Uint8Array): Bytes | null {
  if (text(payload, 0, 5) !== 'JFIF\0' || payload.length < 12) return null
  return concat([payload.subarray(0, 12), Uint8Array.of(0, 0)])
}

/** How the colours are coded, which is the last of its twelve bytes. */
function adobeIn(payload: Uint8Array): Bytes | null {
  if (text(payload, 0, 5) !== 'Adobe' || payload.length < 12) return null
  return concat([ascii('Adobe'), Uint8Array.of(0, 100, 0, 0, 0, 0), payload.subarray(11, 12)])
}

function readHeader(
  header: Header,
  code: number,
  payload: Uint8Array,
): void {
  if (code === APP0) header.jfif ??= jfifIn(payload)
  if (code === APP14) header.adobe ??= adobeIn(payload)
  if (code === APP1 && header.orientation === undefined && text(payload, 0, 5) === 'Exif\0') {
    header.orientation = orientationIn(payload.subarray(6))
  }
  if (code === APP2 && text(payload, 0, 12) === PROFILE_MARK) {
    const part = payload[12]
    if (part !== undefined) header.profile.set(part, payload.subarray(14))
  }
}

function writeHeader(header: Header): Uint8Array[] {
  const out: Uint8Array[] = []
  if (header.jfif) out.push(segment(APP0, header.jfif))
  if (header.orientation != null) {
    out.push(segment(APP1, concat([ascii('Exif\0\0'), orientationBlock(header.orientation)])))
  }
  if (header.adobe) out.push(segment(APP14, header.adobe))
  const parts = [...header.profile].sort(([a], [b]) => a - b).map(([, part]) => part)
  const profile = cleanColorProfile(concat(parts))
  if (profile) out.push(segment(APP2, concat([ascii(PROFILE_MARK), Uint8Array.of(1, 1), profile])))
  return out
}

interface Segment {
  code: number
  /** After the length. */
  payload: Uint8Array
  /** From the length on, with the compressed data that follows a start of scan. */
  raw: Uint8Array
}

/**
 * The segments up to the end of the picture, or null when one runs past the end of the file. What follows the end is not
 * the picture: a second photo, a video, the uncropped original.
 */
function segmentsOf(bytes: Uint8Array): Segment[] | null {
  const view = viewOf(bytes)
  const segments: Segment[] = []
  let marker = nextMarker(bytes, 2)
  while (marker && marker.code !== END && marker.code !== START) {
    const { code, after } = marker
    let next = after
    if (!standsAlone(code)) {
      const length = after + 2 <= bytes.length ? view.getUint16(after) : 0
      const end = after + length
      if (length < 2 || end > bytes.length || segments.length === MAX_PARTS) return null
      next = code === SCAN ? endOfScan(bytes, end) : end
      segments.push({ code, payload: bytes.subarray(after + 2, end), raw: bytes.subarray(after, next) })
    }
    marker = nextMarker(bytes, next)
  }
  return segments
}

/** The same picture with nothing written beside it, or null when this cannot be read as a JPEG. */
export function cleanJpeg(bytes: Uint8Array): Bytes | null {
  const segments = segmentsOf(bytes)
  const firstScan = segments?.findIndex(({ code }) => code === SCAN) ?? -1
  if (!segments || firstScan === -1 || !segments.some(({ code }) => isFrame(code))) return null

  const header: Header = { jfif: null, adobe: null, orientation: undefined, profile: new Map() }
  for (const { code, payload } of segments.slice(0, firstScan)) readHeader(header, code, payload)
  const picture = segments
    .filter(
      ({ code, payload }) =>
        code === SCAN || isFrame(code) || isTable(code) || (isNumber(code) && payload.length === 2),
    )
    .flatMap(({ code, raw }) => [Uint8Array.of(0xff, code), raw])
  return concat([Uint8Array.of(0xff, START), ...writeHeader(header), ...picture, Uint8Array.of(0xff, END)])
}
