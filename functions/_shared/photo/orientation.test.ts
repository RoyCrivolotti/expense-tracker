import { describe, expect, it } from 'vitest'
import { inventedExif } from '#functions/_shared/testing/inventedExif.ts'
import { ascii, concat } from './bytes'
import { orientationBlock, orientationIn } from './orientation'

describe('orientationIn', () => {
  it.each([2, 3, 4, 5, 6, 7, 8])('reads %s in both byte orders, and back from the block written for it', (way) => {
    for (const little of [true, false]) expect(orientationIn(inventedExif({ little, orientation: way }))).toBe(way)
    expect(orientationIn(orientationBlock(way))).toBe(way)
    expect(orientationBlock(way)).toHaveLength(26)
  })

  it.each([undefined, 0, 1, 9, 65535])('has nothing to keep for %s', (orientation) => {
    expect(orientationIn(inventedExif(orientation === undefined ? {} : { orientation }))).toBeNull()
  })

  it('finds nothing in a block that is damaged', () => {
    const block = orientationBlock(6)
    const changed = (
      at: number,
      value: number,
    ) => {
      const out = block.slice()
      out[at] = value
      return out
    }
    for (const damaged of [
      block.subarray(0, 7),
      concat([ascii('XX'), block.subarray(2)]),
      changed(4, 0xff),
      changed(13, 4),
      block.subarray(0, 18),
    ]) {
      expect(orientationIn(damaged)).toBeNull()
    }
  })
})
