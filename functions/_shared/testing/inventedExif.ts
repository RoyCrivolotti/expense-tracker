import { ascii, concat, u32, viewOf, type Bytes } from '#functions/_shared/photo/bytes.ts'
import { INVENTED, PLACE } from './inventedDetails'

interface Field {
  tag: number
  type: number
  count: number
  value: Uint8Array
}

export interface ExifOptions {
  /** The order of the bytes in a number: cameras use both. */
  little?: boolean
  orientation?: number
}

function u16(
  value: number,
  little: boolean,
): Bytes {
  const out = new Uint8Array(2)
  viewOf(out).setUint16(0, value, little)
  return out
}

const letters = (
  tag: number,
  value: string,
): Field => ({ tag, type: 2, count: value.length + 1, value: ascii(`${value}\0`) })

const raw = (
  tag: number,
  value: string,
): Field => ({ tag, type: 7, count: value.length, value: ascii(value) })

const long = (
  tag: number,
  value: number,
  little: boolean,
): Field => ({ tag, type: 4, count: 1, value: u32(value, little) })

const place = (
  tag: number,
  seconds: number,
  little: boolean,
): Field => ({
  tag,
  type: 5,
  count: 3,
  value: concat([1, 1, 2, 1, seconds, 1000].map((part) => u32(part, little))),
})

/** The fields of one directory at `at`, each value that does not fit put after them, and where the next one is. */
function directory(
  at: number,
  fields: Field[],
  little: boolean,
  next = 0,
): Bytes {
  let room = at + 2 + fields.length * 12 + 4
  const entries: Uint8Array[] = []
  const values: Uint8Array[] = []
  for (const { tag, type, count, value } of fields) {
    const fits = value.length <= 4
    const padded = concat([value, new Uint8Array(fits ? 4 - value.length : value.length % 2)])
    entries.push(u16(tag, little), u16(type, little), u32(count, little), fits ? padded : u32(room, little))
    if (fits) continue
    values.push(padded)
    room += padded.length
  }
  return concat([u16(fields.length, little), ...entries, u32(next, little), ...values])
}

const taken = [
  letters(0x9003, INVENTED.taken),
  letters(0x9011, INVENTED.zone),
  raw(0x927c, INVENTED.makerNote),
  raw(0x9286, INVENTED.placeName),
  letters(0xa430, INVENTED.owner),
  letters(0xa431, INVENTED.serial),
]

/** An EXIF block as a phone writes it: the camera, the owner, the place, the maker's own notes and a small copy. */
export function inventedExif({ little = false, orientation }: ExifOptions = {}): Bytes {
  const camera = (
    takenAt: number,
    whereAt: number,
  ): Field[] => [
    letters(0x010f, INVENTED.maker),
    letters(0x0110, INVENTED.model),
    ...(orientation === undefined ? [] : [{ tag: 0x0112, type: 3, count: 1, value: u16(orientation, little) }]),
    letters(0x0131, INVENTED.software),
    letters(0x0132, INVENTED.taken),
    letters(0x013b, INVENTED.owner),
    long(0x8769, takenAt, little),
    long(0x8825, whereAt, little),
    // The author as Windows writes it, in two-byte letters.
    { tag: 0x9c9d, type: 1, count: INVENTED.owner.length * 2, value: ascii([...INVENTED.owner, ''].join('\0')) },
  ]
  const where = [
    letters(0x0001, 'N'),
    place(0x0002, PLACE[0], little),
    letters(0x0003, 'E'),
    place(0x0004, PLACE[1], little),
  ]
  const small = concat([Uint8Array.of(0xff, 0xd8), ascii(INVENTED.thumbnail), Uint8Array.of(0xff, 0xd9)])
  const smallCopy = (at: number) => [long(0x0201, at, little), long(0x0202, small.length, little)]

  const sizeOf = (fields: Field[]) => directory(0, fields, little).length
  const takenAt = 8 + sizeOf(camera(0, 0))
  const whereAt = takenAt + sizeOf(taken)
  const smallAt = whereAt + sizeOf(where)
  const copyAt = smallAt + sizeOf(smallCopy(0))
  return concat([
    ascii(little ? 'II' : 'MM'),
    u16(42, little),
    u32(8, little),
    directory(8, camera(takenAt, whereAt), little, smallAt),
    directory(takenAt, taken, little),
    directory(whereAt, where, little),
    directory(smallAt, smallCopy(copyAt), little),
    small,
  ])
}
