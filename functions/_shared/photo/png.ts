import { ascii, concat, MAX_PARTS, text, u32, viewOf, type Bytes } from './bytes'
import { cleanColorProfile } from './colorProfile'
import { orientationBlock, orientationIn } from './orientation'

/**
 * A PNG is a signature and a list of chunks, each a length, a name, the data and a checksum. Only the chunks a browser
 * draws with are copied, and those with one right length only at that length.
 */
const SIGNATURE_BYTES = 8
/** Length, name and checksum. */
const FRAME_BYTES = 12

const DRAWN: Record<string, (length: number) => boolean> = {
  IHDR: (length) => length === 13,
  PLTE: (length) => length % 3 === 0 && length <= 768,
  IDAT: () => true,
  IEND: (length) => length === 0,
  tRNS: (length) => length <= 256,
  gAMA: (length) => length === 4,
  cHRM: (length) => length === 32,
  sRGB: (length) => length === 1,
  cICP: (length) => length === 4,
  // The frames of one that moves.
  acTL: (length) => length === 8,
  fcTL: (length) => length === 26,
  fdAT: () => true,
}

/**
 * A profile longer than this is not read. It is checked unpacked, since 250 KB can unpack to 250 MB, and packed, since
 * 5 MB can take half a second and unpack to nothing.
 */
const MAX_PROFILE_BYTES = 256 * 1024

/**
 * How much of a packed profile is handed over at a time. Cloudflare's runtime unpacks all it has been given before the
 * first read returns, whatever the reader then does, and this much unpacks to 132 KB at most.
 */
const PACKED_PIECE_BYTES = 128

let checksums: Uint32Array | null = null

function crc32(bytes: Uint8Array): number {
  checksums ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c
  })
  let crc = 0xffffffff
  for (const byte of bytes) crc = checksums[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(
  name: string,
  data: Uint8Array,
): Bytes {
  const checked = concat([ascii(name), data])
  return concat([u32(data.length), checked, u32(crc32(checked))])
}

/** What comes out of `stream`, or null when it is damaged or longer than `limit`. */
async function collect(
  stream: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Bytes | null> {
  const parts: Uint8Array[] = []
  let total = 0
  const reader = stream.getReader()
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      total += read.value.length
      if (total > limit) {
        await reader.cancel()
        return null
      }
      parts.push(read.value)
    }
  } catch {
    return null
  }
  return concat(parts)
}

/** Gives `packed` to the stream a piece at a time, each only once the one before was taken, until the reader stops. */
async function feed(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  packed: Uint8Array,
): Promise<void> {
  try {
    for (let at = 0; at < packed.length; at += PACKED_PIECE_BYTES) {
      await writer.write(packed.slice(at, at + PACKED_PIECE_BYTES))
    }
    await writer.close()
  } catch {
    // Damaged, or stopped at the limit: the reader answers for both.
  }
}

async function unpack(packed: Uint8Array): Promise<Bytes | null> {
  if (packed.length > MAX_PROFILE_BYTES) return null
  const stream = new DecompressionStream('deflate')
  const writer = stream.writable.getWriter()
  const fed = feed(writer, packed)
  const out = await collect(stream.readable, MAX_PROFILE_BYTES)
  if (!out) await writer.abort().catch(() => undefined)
  await fed
  return out
}

/** `iCCP` is a name the maker chose, a zero, the method (always 0) and the profile, packed. */
async function cleanProfileChunk(data: Uint8Array): Promise<Bytes | null> {
  const nameEnd = data.indexOf(0)
  if (nameEnd < 1 || nameEnd > 79) return null
  const profile = await unpack(data.subarray(nameEnd + 2))
  const clean = profile && cleanColorProfile(profile)
  if (!clean) return null
  const repacked = new Blob([clean]).stream().pipeThrough(new CompressionStream('deflate'))
  const out = await collect(repacked, MAX_PROFILE_BYTES)
  return out && chunk('iCCP', concat([ascii('RGB\0\0'), out]))
}

async function rewritten(
  name: string,
  data: Uint8Array,
): Promise<Bytes | null> {
  if (name === 'iCCP') return cleanProfileChunk(data)
  const orientation = name === 'eXIf' ? orientationIn(data) : null
  return orientation === null ? null : chunk('eXIf', orientationBlock(orientation))
}

/** The same picture with nothing written beside it, or null when this cannot be read as a PNG. */
export async function cleanPng(bytes: Uint8Array): Promise<Bytes | null> {
  const view = viewOf(bytes)
  const out: Uint8Array[] = [bytes.subarray(0, SIGNATURE_BYTES)]
  const copied = new Set<string>()
  const read = new Set<string>()
  let at = SIGNATURE_BYTES
  let parts = 0
  // What follows IEND is not the picture: some phones left the uncropped screenshot there.
  while (!copied.has('IEND')) {
    if (at + FRAME_BYTES > bytes.length) return null
    const length = view.getUint32(at)
    const end = at + FRAME_BYTES + length
    parts += 1
    if (end > bytes.length || parts > MAX_PARTS) return null
    const name = text(bytes, at + 4, 4)
    if (DRAWN[name]?.(length)) {
      out.push(bytes.subarray(at, end))
      copied.add(name)
    } else if (!read.has(name)) {
      const replacement = await rewritten(name, bytes.subarray(at + 8, end - 4))
      if (replacement) out.push(replacement)
      read.add(name)
    }
    at = end
  }
  return copied.has('IHDR') && copied.has('IDAT') ? concat(out) : null
}
