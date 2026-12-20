import { ascii, concat, u32, viewOf, type Bytes } from '#functions/_shared/photo/bytes.ts'
import { INVENTED } from './inventedDetails'

const fixed = (value: number) => u32(Math.round(value * 65536) >>> 0)

function words(value: string): Bytes {
  const wide = Uint8Array.from([...value].flatMap((letter) => [0, letter.charCodeAt(0)]))
  return concat([ascii('mluc'), u32(0), u32(1), u32(12), ascii('enUS'), u32(wide.length), u32(28), wide])
}

/** The curve of Display P3 and sRGB as a function, or as a table of `points`. */
function curve(points: number): Bytes {
  if (points === 0) {
    const parameters = [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045]
    return concat([ascii('para'), u32(0), Uint8Array.of(0, 3, 0, 0), ...parameters.map(fixed)])
  }
  const table = new Uint8Array(points * 2)
  for (let i = 0; i < points; i += 1) {
    const x = i / (points - 1)
    const y = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    viewOf(table).setUint16(i * 2, Math.round(y * 65535))
  }
  return concat([ascii('curv'), u32(0), u32(points), table])
}

export interface ProfileOptions {
  /** 0 writes the curve as a function, as phones do; more writes a table, as older profiles do. */
  points?: number
  gray?: boolean
  /** Leaves tags out or puts others in their place. */
  tags?: Record<string, Uint8Array | null>
}

/** Display P3 (or its curve alone, for a gray picture), with a person's display written into it. */
export function inventedProfile({ points = 0, gray = false, tags = {} }: ProfileOptions = {}): Bytes {
  const xyz = (...values: number[]) => concat([ascii('XYZ '), u32(0), ...values.map(fixed)])
  const shared = curve(points)
  const color: Record<string, Uint8Array> = gray
    ? { kTRC: shared }
    : {
        rXYZ: xyz(0.51512, 0.2412, -0.00105),
        gXYZ: xyz(0.29198, 0.69225, 0.04189),
        bXYZ: xyz(0.1571, 0.06657, 0.78407),
        rTRC: shared,
        gTRC: shared,
        bTRC: shared,
      }
  const all: Record<string, Uint8Array | null> = {
    desc: words(INVENTED.display),
    cprt: words(INVENTED.owner),
    dmnd: words(INVENTED.maker),
    mmod: concat([ascii('mmod'), u32(0), ascii(INVENTED.serial)]),
    wtpt: xyz(0.9642, 1, 0.82491),
    ...color,
    ...tags,
  }
  const used = Object.entries(all).filter((entry): entry is [string, Uint8Array] => entry[1] !== null)
  const places = new Map<Uint8Array, number>()
  const data: Uint8Array[] = []
  let at = 132 + used.length * 12
  for (const [, value] of used) {
    if (places.has(value)) continue
    places.set(value, at)
    const padded = concat([value, new Uint8Array(-value.length & 3)])
    data.push(padded)
    at += padded.length
  }
  const header = concat([
    u32(at),
    ascii('appl'),
    u32(0x04000000),
    ascii(gray ? 'mntrGRAYXYZ ' : 'mntrRGB XYZ '),
    // Made on 3 February 2031, for the maker's own model.
    Uint8Array.of(0x07, 0xef, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6),
    ascii('acspAPPL'),
    u32(0),
    ascii('INVENONE'),
    new Uint8Array(12),
    concat([u32(0xf6d6), u32(0x10000), u32(0xd32d)]),
    ascii('NOBO'),
    new Uint8Array(44),
  ])
  const table = used.map(([tag, value]) => concat([ascii(tag), u32(places.get(value)!), u32(value.length)]))
  return concat([header, u32(used.length), ...table, ...data])
}
