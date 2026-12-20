import { ascii, concat, u32, type Bytes } from '#functions/_shared/photo/bytes.ts'

/**
 * Everything a camera or an app writes about a photo, invented, and the blocks it is written in. A test puts them in a
 * picture and looks for every one of them in what was stored.
 */
export const INVENTED = {
  maker: 'Inventa Optics',
  model: 'Nonsuch 9000',
  software: 'Imaginary OS 99',
  owner: 'Nobody Atall',
  serial: 'SN-INVENTED-0042',
  taken: '2031:02:03 04:05:06',
  zone: '+05:45',
  makerNote: 'MAKER-NOTE-OF-NOBODY',
  placeName: 'Neverwhere Square',
  thumbnail: 'SMALL-COPY-OF-THE-ORIGINAL',
  hidden: 'UNCROPPED-ORIGINAL-AFTER-THE-END',
  display: 'Display of Nobody',
} as const

/** Seconds of the invented latitude and longitude, as the thousandths EXIF writes. */
export const PLACE = [12_345, 54_321] as const

/** Which invented details can be read in `bytes`, in one-byte or two-byte letters, or as the numbers of the place. */
export function detailsIn(bytes: Uint8Array): string[] {
  const whole = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
  const wide = (value: string) => [...value].join('\0')
  const found = Object.entries(INVENTED)
    .filter(([, value]) => whole.includes(value) || whole.includes(wide(value)))
    .map(([name]) => name)
  const number = (
    value: number,
    little: boolean,
  ) => String.fromCharCode(...u32(value, little), ...u32(1000, little))
  const place = PLACE.some((value) => [true, false].some((little) => whole.includes(number(value, little))))
  return place ? [...found, 'place'] : found
}

export function inventedXmp(orientation = 1): Bytes {
  return ascii(
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
      `<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" ` +
      `xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" tiff:Make="${INVENTED.maker}" ` +
      `tiff:Orientation="${orientation}" dc:creator="${INVENTED.owner}" photoshop:City="${INVENTED.placeName}"/>` +
      `</rdf:RDF></x:xmpmeta>`,
  )
}

/** Photoshop's block: the author and the town as IPTC, and its own small copy. */
export function inventedIptc(): Bytes {
  const field = (
    set: number,
    value: string,
  ) => concat([Uint8Array.of(0x1c, 2, set, 0, value.length), ascii(value)])
  const resource = (
    id: number,
    value: Uint8Array,
  ) =>
    concat([
      ascii('8BIM'),
      Uint8Array.of(id >> 8, id & 0xff, 0, 0),
      u32(value.length),
      value,
      new Uint8Array(value.length % 2),
    ])
  return concat([
    ascii('Photoshop 3.0\0'),
    resource(0x0404, concat([field(80, INVENTED.owner), field(90, INVENTED.placeName)])),
    resource(0x040c, ascii(INVENTED.thumbnail)),
  ])
}
