import { describe, expect, it } from 'vitest'
import { carriedName } from './carriedName'

describe('the name the charge takes from its announcement', () => {
  const named = (merchantRaw: string) => ({ merchantRaw, named: true })
  const message = (merchantRaw: string) => ({ merchantRaw, named: false })
  const none = { merchantRaw: null, named: false }

  it.each([
    [
      'an unnamed charge takes the announcement’s merchant',
      message('A movement of -9,10 EUR'),
      named('Water Example'),
      'Water Example',
    ],
    ['a charge with no text at all takes it too', none, named('Power Example'), 'Power Example'],
    ['a charge with a name of its own keeps it', named('Own Name'), named('Water Example'), null],
    [
      'an announcement that names no merchant gives nothing',
      message('A movement of -9,10 EUR'),
      message('A bill of 9,10 EUR'),
      null,
    ],
    ['an announcement with no text gives nothing', none, none, null],
  ])('%s', (_case, charge, announcement, expected) => {
    expect(carriedName(charge, announcement)).toBe(expected)
  })
})
