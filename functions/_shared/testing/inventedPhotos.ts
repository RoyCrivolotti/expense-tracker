import { ascii, concat, text, u32, viewOf, type Bytes } from '#functions/_shared/photo/bytes.ts'
import { INVENTED, inventedIptc, inventedXmp } from './inventedDetails'
import { inventedExif, type ExifOptions } from './inventedExif'
import { inventedProfile } from './inventedProfile'

/** Puts the invented details in every place a JPEG, a PNG or a WebP has for them. The picture is left as it was. */
export interface PhotoOptions extends ExifOptions {
  /** A profile to put in; `null` for none. */
  profile?: Uint8Array | null
}

const profileOf = ({ profile }: PhotoOptions) => (profile === undefined ? inventedProfile() : profile)

/** What phones put after the end: a second photo with its own details, a video, the rest of an uncropped original. */
const AFTER_THE_END = concat([
  Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 40),
  ascii(`Exif\0\0${INVENTED.model}`),
  Uint8Array.of(0xff, 0xd9),
  ascii(INVENTED.hidden),
])

export function jpegSegment(
  code: number,
  ...payload: Uint8Array[]
): Bytes {
  const body = concat(payload)
  return concat([Uint8Array.of(0xff, code, (body.length + 2) >> 8, (body.length + 2) & 0xff), body])
}

/** The profile cut in two, as one that does not fit in a segment is. */
function profileSegments(profile: Uint8Array): Bytes[] {
  const half = profile.length >> 1
  const part = (
    number: number,
    bytes: Uint8Array,
  ) => jpegSegment(0xe2, ascii('ICC_PROFILE\0'), Uint8Array.of(number, 2), bytes)
  return [part(1, profile.subarray(0, half)), part(2, profile.subarray(half))]
}

export function jpegWithDetails(
  jpeg: Uint8Array,
  options: PhotoOptions = {},
): Bytes {
  const profile = profileOf(options)
  const app = (
    code: number,
    mark: string,
    ...rest: Uint8Array[]
  ) => jpegSegment(code, ascii(mark), ...rest)
  return concat([
    Uint8Array.of(0xff, 0xd8),
    app(0xe1, 'Exif\0\0', inventedExif(options)),
    app(0xe1, 'http://ns.adobe.com/xap/1.0/\0', inventedXmp(options.orientation)),
    app(0xe1, 'http://ns.adobe.com/xmp/extension/\0', ascii(INVENTED.placeName)),
    ...(profile ? profileSegments(profile) : []),
    app(0xe2, 'MPF\0', ascii(INVENTED.serial)),
    app(0xe5, INVENTED.serial),
    app(0xeb, 'JP', ascii(INVENTED.software)),
    app(0xed, '', inventedIptc()),
    app(0xfe, INVENTED.owner),
    jpeg.subarray(2),
    AFTER_THE_END,
  ])
}

async function deflated(bytes: Bytes): Promise<Bytes> {
  const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(packed).arrayBuffer())
}

function checksum(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

export function pngChunk(
  name: string,
  data: Uint8Array,
): Bytes {
  const checked = concat([ascii(name), data])
  return concat([u32(data.length), checked, u32(checksum(checked))])
}

/** Length, name, data and checksum of `IHDR`, after the signature. */
const PNG_HEADER_END = 8 + 25

export async function pngWithDetails(
  png: Uint8Array,
  options: PhotoOptions = {},
): Promise<Bytes> {
  const profile = profileOf(options)
  const packedOwner = await deflated(ascii(INVENTED.owner))
  const before = [
    ...(profile
      ? [pngChunk('iCCP', concat([ascii(`${INVENTED.display}\0\0`), await deflated(concat([profile]))]))]
      : []),
    pngChunk('eXIf', inventedExif(options)),
    pngChunk('tEXt', ascii(`Author\0${INVENTED.owner}`)),
    pngChunk('zTXt', concat([ascii('Author\0\0'), packedOwner])),
    pngChunk('iTXt', concat([ascii('XML:com.adobe.xmp\0\0\0\0\0'), inventedXmp(options.orientation)])),
    pngChunk('tIME', Uint8Array.of(0x07, 0xef, 2, 3, 4, 5, 6)),
    pngChunk('zzZz', ascii(INVENTED.serial)),
  ]
  return concat([png.subarray(0, PNG_HEADER_END), ...before, png.subarray(PNG_HEADER_END), AFTER_THE_END])
}

export function webpChunk(
  name: string,
  data: Uint8Array,
): Bytes {
  return concat([ascii(name), u32(data.length, true), data, new Uint8Array(data.length % 2)])
}

export function riff(chunks: Uint8Array[]): Bytes {
  const content = concat([ascii('WEBP'), ...chunks])
  return concat([ascii('RIFF'), u32(content.length, true), content])
}

/** The name and the data of each chunk. */
export function webpChunks(webp: Uint8Array): { name: string; data: Uint8Array }[] {
  const chunks = []
  for (let at = 12; at + 8 <= webp.length;) {
    const length = viewOf(webp).getUint32(at + 4, true)
    chunks.push({ name: text(webp, at, 4), data: webp.subarray(at + 8, at + 8 + length) })
    at += 8 + length + (length % 2)
  }
  return chunks
}

/** `webp` is of `width` by `height` pixels; `exifMark` puts in front of the EXIF block what a JPEG needs there. */
export function webpWithDetails(
  webp: Uint8Array,
  { width, height }: { width: number; height: number },
  { exifMark = false, ...options }: PhotoOptions & { exifMark?: boolean } = {},
): Bytes {
  const profile = profileOf(options)
  const inside = webpChunks(webp)
  const pictures = inside.filter(({ name }) => ['VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF'].includes(name))
  const has = (...names: string[]) => inside.some(({ name }) => names.includes(name))
  const flags = 0x0c | (profile ? 0x20 : 0) | (has('ALPH', 'VP8L') ? 0x10 : 0) | (has('ANIM') ? 0x02 : 0)
  const size = [width - 1, height - 1].flatMap((value) => [value & 0xff, (value >> 8) & 0xff, value >> 16])
  return concat([
    riff([
      webpChunk('VP8X', Uint8Array.of(flags, 0, 0, 0, ...size)),
      ...(profile ? [webpChunk('ICCP', profile)] : []),
      ...pictures.map(({ name, data }) => webpChunk(name, data)),
      webpChunk('EXIF', concat([ascii(exifMark ? 'Exif\0\0' : ''), inventedExif(options)])),
      webpChunk('XMP ', inventedXmp(options.orientation)),
      webpChunk('NOTE', ascii(INVENTED.serial)),
    ]),
    AFTER_THE_END,
  ])
}
