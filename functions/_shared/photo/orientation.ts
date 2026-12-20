import { text, viewOf, type Bytes } from './bytes'

const ORIENTATION = 0x0112
const SHORT = 3
const ENTRY_BYTES = 12

/** Which way up the camera was held, 2 to 8, from the photo's EXIF block; null for upright, absent or unreadable. */
export function orientationIn(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null
  const order = text(tiff, 0, 2)
  if (order !== 'II' && order !== 'MM') return null
  const little = order === 'II'
  const view = viewOf(tiff)
  const directory = view.getUint32(4, little)
  if (directory + 2 > tiff.length) return null
  const entries = view.getUint16(directory, little)
  for (let i = 0; i < entries; i += 1) {
    const at = directory + 2 + i * ENTRY_BYTES
    if (at + ENTRY_BYTES > tiff.length) return null
    if (view.getUint16(at, little) !== ORIENTATION) continue
    if (view.getUint16(at + 2, little) !== SHORT) return null
    const value = view.getUint16(at + 8, little)
    return value >= 2 && value <= 8 ? value : null
  }
  return null
}

/** An EXIF block that holds the orientation and nothing else. */
export function orientationBlock(orientation: number): Bytes {
  const out = new Uint8Array(26)
  const view = viewOf(out)
  out.set([0x4d, 0x4d, 0x00, 0x2a])
  view.setUint32(4, 8)
  view.setUint16(8, 1)
  view.setUint16(10, ORIENTATION)
  view.setUint16(12, SHORT)
  view.setUint32(14, 1)
  view.setUint16(18, orientation)
  return out
}
