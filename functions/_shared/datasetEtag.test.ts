// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PARTS_FORMAT, ifNoneMatchMatches, partEtag } from './datasetEtag'

describe('ifNoneMatchMatches', () => {
  const revision = { token: '0a1b2c3d4e5f6071', budgetMonth: '2026-10' }
  const etag = partEtag('reference', revision)

  it('matches the tag a browser sends back, weak prefix and all', () => {
    expect(ifNoneMatchMatches(etag, etag)).toBe(true)
  })

  it('matches by weak comparison, so a proxy that dropped the prefix still matches', () => {
    expect(ifNoneMatchMatches(etag.slice(2), etag)).toBe(true)
  })

  it('matches one tag among several', () => {
    expect(ifNoneMatchMatches(`W/"other", ${etag} , "third"`, etag)).toBe(true)
  })

  it('does not match another token, month, part or format', () => {
    expect(ifNoneMatchMatches(partEtag('reference', { ...revision, token: 'ffffffffffffffff' }), etag)).toBe(false)
    expect(ifNoneMatchMatches(partEtag('reference', { ...revision, budgetMonth: '2026-11' }), etag)).toBe(false)
    expect(ifNoneMatchMatches(partEtag('months', revision), etag)).toBe(false)
    expect(ifNoneMatchMatches(etag.replace(`reference${PARTS_FORMAT}"`, 'reference0"'), etag)).toBe(false)
  })

  it('does not match when the header is missing or empty', () => {
    expect(ifNoneMatchMatches(null, etag)).toBe(false)
    expect(ifNoneMatchMatches('', etag)).toBe(false)
  })

  it('does not treat a wildcard as a match, so the answer is always a full body', () => {
    expect(ifNoneMatchMatches('*', etag)).toBe(false)
  })
})
