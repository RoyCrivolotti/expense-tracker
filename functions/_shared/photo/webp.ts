import { ascii, concat, MAX_PARTS, text, u32, viewOf, type Bytes } from './bytes'
import { cleanColorProfile } from './colorProfile'
import { orientationBlock, orientationIn } from './orientation'

/**
 * A WebP is a RIFF list of chunks, each a name, a length and the data, padded to an even length. A plain one is a single
 * chunk with the picture. An extended one starts with `VP8X`, whose flags say what else there is.
 */
const HEADER_BYTES = 12
const EXIF_MARK = 'Exif\0\0'
/** Before the chunks of one frame of a WebP that moves. */
const FRAME_HEADER_BYTES = 16

const FLAGS = { animation: 0x02, exif: 0x08, alpha: 0x10, profile: 0x20 }

interface Chunk {
  name: string
  data: Uint8Array
}

/** How many more parts the file may have, the ones inside its frames included. Below zero, it had too many. */
interface Room {
  parts: number
}

/** The chunks of `bytes`, or null when one runs past the end or there is no room for it. */
function chunksOf(
  bytes: Uint8Array,
  room: Room,
): Chunk[] | null {
  const view = viewOf(bytes)
  const chunks: Chunk[] = []
  let at = 0
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at + 4, true)
    const end = at + 8 + length
    room.parts -= 1
    if (end > bytes.length || room.parts < 0) return null
    chunks.push({ name: text(bytes, at, 4), data: bytes.subarray(at + 8, end) })
    at = end + (length % 2)
  }
  return chunks
}

function chunk(
  name: string,
  data: Uint8Array,
): Bytes {
  return concat([ascii(name), u32(data.length, true), data, new Uint8Array(data.length % 2)])
}

const isPicture = ({ name }: Chunk) => name === 'VP8 ' || name === 'VP8L'

/** One frame, whose own chunks can be followed by others. */
function cleanFrame(
  data: Uint8Array,
  room: Room,
): Bytes | null {
  const inside = data.length < FRAME_HEADER_BYTES ? null : chunksOf(data.subarray(FRAME_HEADER_BYTES), room)
  if (!inside?.some(isPicture)) return null
  const drawn = inside.filter((each) => isPicture(each) || each.name === 'ALPH')
  return concat([data.subarray(0, FRAME_HEADER_BYTES), ...drawn.map((each) => chunk(each.name, each.data))])
}

function cleanExif(data: Uint8Array): Bytes | null {
  // Some writers put the mark a JPEG needs in front. A reader that is stopped by it is stopped by it here too.
  const mark = text(data, 0, 6) === EXIF_MARK ? ascii(EXIF_MARK) : new Uint8Array(0)
  const orientation = orientationIn(data.subarray(mark.length))
  return orientation === null ? null : concat([mark, orientationBlock(orientation)])
}

/** What is stored of one chunk: itself, a new one in its place, or nothing. */
function cleanData(
  { name, data }: Chunk,
  room: Room,
): Uint8Array | null {
  if (name === 'VP8 ' || name === 'VP8L' || name === 'ALPH') return data
  if (name === 'ANIM') return data.length === 6 ? data : null
  if (name === 'ANMF') return cleanFrame(data, room)
  if (name === 'ICCP') return cleanColorProfile(data)
  return name === 'EXIF' ? cleanExif(data) : null
}

function cleanExtended(
  head: Uint8Array,
  rest: Chunk[],
  room: Room,
): Uint8Array[] | null {
  if (head.length !== 10) return null
  const kept: Chunk[] = []
  const read = new Set<string>()
  for (const each of rest) {
    // A file has one of each of these, and a browser reads the first.
    if ((each.name === 'ICCP' || each.name === 'EXIF') && read.has(each.name)) continue
    read.add(each.name)
    const data = cleanData(each, room)
    if (data) kept.push({ name: each.name, data })
  }
  if (room.parts < 0 || !kept.some((each) => isPicture(each) || each.name === 'ANMF')) return null
  const has = (name: string) => kept.some((each) => each.name === name)
  const flags =
    (head[0]! & (FLAGS.animation | FLAGS.alpha)) | (has('ICCP') ? FLAGS.profile : 0) | (has('EXIF') ? FLAGS.exif : 0)
  const size = head.subarray(4)
  return [
    chunk('VP8X', concat([Uint8Array.of(flags, 0, 0, 0), size])),
    ...kept.map((each) => chunk(each.name, each.data)),
  ]
}

/** The same picture with nothing written beside it, or null when this cannot be read as a WebP. */
export function cleanWebp(bytes: Uint8Array): Bytes | null {
  // What follows the length the file gives itself is not the picture.
  const end = 8 + viewOf(bytes).getUint32(4, true)
  if (end > bytes.length) return null
  const room = { parts: MAX_PARTS }
  const [first, ...rest] = chunksOf(bytes.subarray(HEADER_BYTES, end), room) ?? []
  if (!first) return null
  const body = first.name === 'VP8X' ? cleanExtended(first.data, rest, room) : null
  const chunks = isPicture(first) ? [chunk(first.name, first.data)] : body
  if (!chunks) return null
  const content = concat([ascii('WEBP'), ...chunks])
  return concat([ascii('RIFF'), u32(content.length, true), content])
}
