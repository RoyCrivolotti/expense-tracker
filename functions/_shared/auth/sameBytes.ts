type TimingSafeSubtle = SubtleCrypto & {
  timingSafeEqual?: (
    a: ArrayBufferView,
    b: ArrayBufferView,
  ) => boolean
}

/**
 * Whether two byte strings are equal, taking a time that does not depend on how much of them agrees. Workers have
 * `crypto.subtle.timingSafeEqual`; elsewhere every byte is read without stopping at the first difference. Lengths are
 * not secret here: both sides are always the same fixed length when they come from this server.
 */
export function sameBytes(
  a: Uint8Array,
  b: Uint8Array,
): boolean {
  if (a.length !== b.length) return false
  const subtle = crypto.subtle as TimingSafeSubtle
  if (typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(a, b)
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= (a[i] as number) ^ (b[i] as number)
  return difference === 0
}
