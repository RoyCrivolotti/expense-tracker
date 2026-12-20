/** Reading and writing the bytes of a photo's container. Nothing here decodes a picture. */

export type Bytes = Uint8Array<ArrayBuffer>

/**
 * A file with more parts than this is refused. A photo of 5 MB has a few hundred; one made of empty parts has over a
 * million, and listing them takes a second and more memory than a Worker has.
 */
export const MAX_PARTS = 20_000

export function concat(parts: readonly Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** One character per byte, so it compares and slices like the bytes do. Short runs only: names and signatures. */
export function text(
  bytes: Uint8Array,
  from: number,
  length: number,
): string {
  return String.fromCharCode(...bytes.subarray(from, from + length))
}

export function ascii(value: string): Bytes {
  return Uint8Array.from(value, (character) => character.charCodeAt(0))
}

export function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function u32(
  value: number,
  littleEndian = false,
): Bytes {
  const out = new Uint8Array(4)
  viewOf(out).setUint32(0, value, littleEndian)
  return out
}
