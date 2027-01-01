import { describe, expect, it } from 'vitest'
import { MALFORMED_SOURCE, MAX_SOURCES_PER_OWNER, isSourceWord, sourceWordOf, sourceWordOfBundle } from './source'

describe('isSourceWord', () => {
  it.each(['iberia', 'a', 'bank-2', '0', 'my-bank-', 'a'.repeat(32)])('accepts %s', (word) => {
    expect(isSourceWord(word)).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['a hyphen alone, the word unreadable requests are counted under', MALFORMED_SOURCE],
    ['a leading hyphen', '-bank'],
    ['33 characters', 'a'.repeat(33)],
    ['uppercase', 'Iberia'],
    ['a space', 'my bank'],
    ['a trailing newline', 'iberia\n'],
    ['an accent', 'bañco'],
    ['a look-alike letter', 'ibеria'],
    ['an underscore', 'my_bank'],
    ['a path', '../iberia'],
    ['a slash', 'a/b'],
    ['SQL', "x'; DROP TABLE capture_events;--"],
    ['a null byte', 'a\0b'],
    ['a number', 5],
    ['null', null],
    ['undefined', undefined],
    ['an object', { toString: () => 'iberia' }],
  ])('refuses %s', (_name, word) => {
    expect(isSourceWord(word)).toBe(false)
  })

  it('allows a handful of sources per person', () => {
    expect(MAX_SOURCES_PER_OWNER).toBe(8)
  })
})

describe('sourceWordOf', () => {
  it.each([
    ['SampleCards', 'samplecards'],
    ['Example Bank', 'example-bank'],
    ['Bank 24 Online', 'bank-24-online'],
    ['Banco Ñandú', 'banco-nandu'],
    ['  My   Bank!  ', 'my-bank'],
    ['Bank & Co.', 'bank-co'],
    ['ＢＡＮＫ', 'bank'],
    ['a'.repeat(40), 'a'.repeat(32)],
    [`${'a'.repeat(31)} b`, 'a'.repeat(31)],
  ])('folds %j to %s', (app, word) => {
    expect(sourceWordOf(app)).toBe(word)
    expect(isSourceWord(word)).toBe(true)
  })

  it.each(['', '   ', '!!!', '\u2014', '🏦', '\u200f'])('gives no word for %j', (app) => {
    expect(sourceWordOf(app)).toBeNull()
  })
})

describe('sourceWordOfBundle', () => {
  it.each([
    ['com.example.cards', 'com-example-cards'],
    ['com.Example.Bank24', 'com-example-bank24'],
    ['bank', 'bank'],
    ['.com..example.', 'com-example'],
    [`com.example.${'a'.repeat(20)}`, `com-example-${'a'.repeat(20)}`],
  ])('folds %j to %s', (bundle, word) => {
    expect(sourceWordOfBundle(bundle)).toBe(word)
    expect(isSourceWord(word)).toBe(true)
  })

  // Written out, since stored payments are filed under these very words: a change here is a change for people who have
  // some. The last parts are FNV-1a marks, worked out apart from the code.
  it.each([
    [`com.example.${'a'.repeat(21)}`, 'com-example-aaaaaaaaaaaa-19t3kt3'],
    ['com.firstexamplebank.consumer.mobile.app', 'com-firstexamplebank-con-02zbxep'],
    ['com.examplebank.consumer.mobile.ios.cards', 'com-examplebank-consumer-0ow79gg'],
  ])('cuts %j to its beginning and a mark of the whole: %s', (bundle, word) => {
    expect(sourceWordOfBundle(bundle)).toBe(word)
    expect(isSourceWord(word)).toBe(true)
    // Apple reads capitals and small letters in an identifier as the same.
    expect(sourceWordOfBundle(bundle.toUpperCase())).toBe(word)
  })

  it.each([
    ['at the start', 'com.firstexamplebank.consumer.mobile.app', 'com.secondexamplebank.consumer.mobile.app'],
    ['in the middle', 'com.examplebank.consumer.cards.mobile.ios', 'com.examplebank.consumer.loans.mobile.ios'],
    ['at the end', 'com.examplebank.consumer.mobile.ios.cards', 'com.examplebank.consumer.mobile.ios.loans'],
    ['in the last letters of a long label', `com.example.${'a'.repeat(36)}one`, `com.example.${'a'.repeat(36)}two`],
    ['in a dot for a hyphen', 'com.example-bank.consumer.mobile.app', 'com.example.bank.consumer.mobile.app'],
  ])('keeps two long identifiers apart that differ only %s', (_where, one, other) => {
    expect(sourceWordOfBundle(one)).not.toBe(sourceWordOfBundle(other))
  })

  it.each(['', '...', '!!!', '🏦.🏦'])('gives no word for %j', (bundle) => {
    expect(sourceWordOfBundle(bundle)).toBeNull()
  })
})
