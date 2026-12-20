import { describe, expect, it } from 'vitest'
import { detailsIn, INVENTED } from '#functions/_shared/testing/inventedDetails.ts'
import { inventedProfile } from '#functions/_shared/testing/inventedProfile.ts'
import { ascii, concat, text, u32, viewOf } from './bytes'
import { cleanColorProfile } from './colorProfile'

const tagsOf = (profile: Uint8Array) =>
  Array.from({ length: viewOf(profile).getUint32(128) }, (_, i) => text(profile, 132 + i * 12, 4))

const changed = (
  at: number,
  value: Uint8Array,
) => {
  const profile = inventedProfile()
  profile.set(value, at)
  return profile
}

describe('cleanColorProfile', () => {
  it('keeps the tags the colours are read with, and puts fixed words where a profile must have some', () => {
    const color = cleanColorProfile(inventedProfile({ tags: { chad: concat([ascii('sf32'), new Uint8Array(40)]) } }))!
    expect(tagsOf(color)).toEqual([...['desc', 'cprt', 'wtpt', 'rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC', 'chad']])
    expect(tagsOf(cleanColorProfile(inventedProfile({ gray: true }))!)).toEqual(['desc', 'cprt', 'wtpt', 'kTRC'])
  })

  it('leaves out a tag it does not know, also one that reads like a colour', () => {
    const unknown = concat([ascii('XYZ '), u32(0), u32(1), u32(2), u32(3)])
    expect(cleanColorProfile(inventedProfile({ tags: { zzzz: unknown } }))).toEqual(
      cleanColorProfile(inventedProfile()),
    )
  })

  it('has nothing in its header of who made it, when and for what', () => {
    const before = inventedProfile()
    const after = cleanColorProfile(before)!
    expect(after.slice(8, 24)).toEqual(before.slice(8, 24))
    expect(viewOf(after).getUint32(0)).toBe(after.length)
    const rest = after.slice(0, 128)
    rest.fill(0, 0, 4).fill(0, 8, 24).fill(0, 36, 40).fill(0, 68, 80)
    expect(rest).toEqual(new Uint8Array(128))
  })

  it('cuts each value to the length its type has, and clears the bytes no one reads', () => {
    const hide = (value: Uint8Array) => {
      const out = concat([value, ascii(INVENTED.owner)])
      out.set(ascii('NOBO'), 4)
      return out
    }
    for (const points of [0, 16]) {
      const plain = inventedProfile({ points })
      const tag = (name: string) => {
        const i = tagsOf(plain).indexOf(name)
        const at = viewOf(plain).getUint32(132 + i * 12 + 4)
        return plain.slice(at, at + viewOf(plain).getUint32(132 + i * 12 + 8))
      }
      const tags = Object.fromEntries(['wtpt', 'rXYZ', 'rTRC'].map((name) => [name, hide(tag(name))]))
      const cleaned = cleanColorProfile(inventedProfile({ points, tags }))!
      expect(detailsIn(cleaned)).toEqual([])
      expect(text(cleaned, 0, cleaned.length)).not.toContain('NOBO')
    }
  })

  it.each([0, 1, 2, 3, 4])('reads a curve that is function %s', (kind) => {
    const parameters = [1, 3, 4, 5, 7][kind]! * 4
    const curve = concat([ascii('para'), u32(0), Uint8Array.of(0, kind, 0, 0), new Uint8Array(parameters).fill(1)])
    const cleaned = cleanColorProfile(inventedProfile({ tags: { gTRC: concat([curve, ascii(INVENTED.owner)]) } }))!
    expect(text(cleaned, 0, cleaned.length)).toContain(text(curve, 0, curve.length))
    expect(detailsIn(cleaned)).toEqual([])
  })

  it('keeps a curve three colours share once', () => {
    const cleaned = cleanColorProfile(inventedProfile({ points: 4096 }))!
    expect(cleaned.length).toBeLessThan(10_000)
  })

  const xyz = concat([ascii('XYZ '), u32(0), u32(1), u32(1), u32(1)])
  const curve = concat([ascii('curv'), u32(0), u32(30_000), new Uint8Array(60_000)])
  it.each([
    ['is too short', inventedProfile().subarray(0, 131)],
    ['is not one', changed(36, ascii('text'))],
    ['is for inks', changed(16, ascii('CMYK'))],
    ['goes through tables', changed(20, ascii('Lab '))],
    ['lacks a colour', inventedProfile({ tags: { gXYZ: null } })],
    ['reads a colour and a curve from one place', inventedProfile({ tags: { bXYZ: xyz, bTRC: xyz } })],
    ['has words for a curve', inventedProfile({ tags: { bTRC: ascii(`text\0\0\0\0${INVENTED.owner}`) } })],
    ['has a curve for a colour', inventedProfile({ tags: { bXYZ: curve } })],
    ['has a colour for a curve', inventedProfile({ tags: { bTRC: xyz } })],
    [
      'names a function there is not',
      inventedProfile({ tags: { rTRC: concat([ascii('para'), u32(0), u32(0x50000)]) } }),
    ],
    ['is larger than a photo has', inventedProfile({ tags: { rTRC: curve } })],
    ['ends inside a value', inventedProfile({ points: 99 }).subarray(0, 600)],
    ['ends inside its list', inventedProfile().subarray(0, 180)],
  ])('drops one that %s', (_, profile) => {
    expect(cleanColorProfile(profile)).toBeNull()
  })
})
