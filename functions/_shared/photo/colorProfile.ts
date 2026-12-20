import { ascii, concat, text, u32, viewOf, type Bytes } from './bytes'

/**
 * A colour profile says how the numbers in a picture become colours: without the one an iPhone writes (Display P3), reds
 * and greens turn dull. It also carries names, dates, and on a Mac screenshot the maker and serial number of the display.
 * So a new one is built from the curves and primaries alone, each read by its own type and cut to the length that type
 * has. A profile made of tables (printers, some scanners) is dropped: the picture is then shown as sRGB.
 */
const HEADER_BYTES = 128
/** Four curves of 4,096 points are under this, and it fits in one JPEG segment. */
const MAX_PROFILE_BYTES = 60_000

const NEEDED: Record<string, readonly string[]> = {
  'RGB ': ['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC'],
  GRAY: ['kTRC'],
}
const OPTIONAL = ['wtpt', 'chad']

/** The type each tag must have. */
function typesFor(tag: string): readonly string[] {
  if (tag.endsWith('TRC')) return ['curv', 'para']
  return tag === 'chad' ? ['sf32'] : ['XYZ ']
}

/** Parameters of each function a `para` curve can name. */
const CURVE_PARAMETERS = [1, 3, 4, 5, 7]

function lengthOf(
  type: string,
  view: DataView,
  at: number,
): number | null {
  if (type === 'XYZ ') return 20
  if (type === 'sf32') return 44
  if (type === 'curv') return 12 + 2 * view.getUint32(at + 8)
  const parameters = CURVE_PARAMETERS[view.getUint16(at + 8)]
  return parameters === undefined ? null : 12 + 4 * parameters
}

/** Where each wanted tag's value is, or null when the profile does not say. */
function readTags(
  profile: Uint8Array,
  wanted: readonly string[],
): Map<string, number> {
  const view = viewOf(profile)
  const tags = new Map<string, number>()
  const count = view.getUint32(HEADER_BYTES)
  for (let i = 0; i < count; i += 1) {
    const at = HEADER_BYTES + 4 + i * 12
    if (at + 12 > profile.length) break
    const tag = text(profile, at, 4)
    if (wanted.includes(tag) && !tags.has(tag)) tags.set(tag, view.getUint32(at + 4))
  }
  return tags
}

function valueAt(
  profile: Uint8Array,
  tag: string,
  at: number,
): Uint8Array | null {
  if (at + 12 > profile.length) return null
  const type = text(profile, at, 4)
  if (!typesFor(tag).includes(type)) return null
  const length = lengthOf(type, viewOf(profile), at)
  if (length === null || at + length > profile.length) return null
  return concat([ascii(type), u32(0), profile.subarray(at + 8, at + length)])
}

/** The two texts a profile must have, the same in every photo. */
function fixedText(): Bytes {
  const words = 'RGB'
  const utf16 = Uint8Array.from([...words].flatMap((letter) => [0, letter.charCodeAt(0)]))
  return concat([ascii('mluc'), u32(0), u32(1), u32(12), ascii('enUS'), u32(utf16.length), u32(28), utf16])
}

function header(
  profile: Uint8Array,
  length: number,
): Bytes {
  const out = new Uint8Array(HEADER_BYTES)
  out.set(u32(length), 0)
  // Version, kind of device, colour space and connection space.
  out.set(profile.subarray(8, 12), 8)
  out.set(ascii(text(profile, 12, 12)), 12)
  out.set(ascii('acsp'), 36)
  // The illuminant every profile must name: D50.
  out.set(concat([u32(0xf6d6), u32(0x10000), u32(0xd32d)]), 68)
  return out
}

function build(
  profile: Uint8Array,
  values: Map<string, Uint8Array>,
): Bytes | null {
  const table: Uint8Array[] = [u32(values.size)]
  const data: Uint8Array[] = []
  const placed = new Map<Uint8Array, number>()
  let at = HEADER_BYTES + 4 + values.size * 12
  for (const [tag, value] of values) {
    let offset = placed.get(value)
    if (offset === undefined) {
      offset = at
      placed.set(value, offset)
      const padding = -value.length & 3
      data.push(value, new Uint8Array(padding))
      at += value.length + padding
    }
    table.push(ascii(tag), u32(offset), u32(value.length))
  }
  return at > MAX_PROFILE_BYTES ? null : concat([header(profile, at), ...table, ...data])
}

/** The profile with nothing but what draws the colours, or null when it holds no such thing. */
export function cleanColorProfile(profile: Uint8Array): Bytes | null {
  if (profile.length < HEADER_BYTES + 4) return null
  if (text(profile, 36, 4) !== 'acsp' || text(profile, 20, 4) !== 'XYZ ') return null
  const needed = NEEDED[text(profile, 16, 4)]
  if (!needed) return null

  const tags = readTags(profile, [...needed, ...OPTIONAL])
  const words = fixedText()
  const values = new Map<string, Uint8Array>([
    ['desc', words],
    ['cprt', words],
  ])
  // Curves often share one value, kept once here as there.
  const read = new Map<string, Uint8Array | null>()
  for (const [tag, at] of tags) {
    const key = `${typesFor(tag).join()} ${at}`
    const value = read.get(key) ?? valueAt(profile, tag, at)
    read.set(key, value)
    if (value) values.set(tag, value)
  }
  return needed.every((tag) => values.has(tag)) ? build(profile, values) : null
}
