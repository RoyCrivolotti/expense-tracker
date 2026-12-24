import { describe, expect, it } from 'vitest'
import type { Claim } from '#src/native/purchase.ts'
import type { StoreOutcome } from '#src/native/storeOps.ts'
import { claimsSay, inCard, visitSays } from './purchaseOutcome'

const theirs = (entitled = true): Claim => ({ id: '1', said: 'theirs', entitled })
const elsewhere: Claim = { id: '2', said: 'elsewhere' }
const notYet: Claim = { id: '3', said: 'not-yet' }
const notKeels: Claim = { id: '4', said: 'not-keels' }

describe('what the server’s claims say', () => {
  it.each<[Claim[], boolean, string | null]>([
    [[theirs()], false, 'thanks'],
    [[theirs()], true, 'back'],
    [[elsewhere, notYet, theirs()], false, 'thanks'],
    [[notYet, elsewhere], false, 'elsewhere'],
    [[notKeels, notYet], false, 'unconfirmed'],
    [[theirs(false)], false, 'not-running'],
    [[notKeels], false, null],
    [[], false, null],
  ])('%j, found again %s: %s', (claims, again, kind) => {
    expect(claimsSay(claims, again)?.kind ?? null).toBe(kind)
  })
})

describe('what a tap on Subscribe came to', () => {
  const visit = (
    app: StoreOutcome,
    claims: Claim[] = [],
  ) => visitSays({ app, claims })

  it('believes the server over the app', () => {
    expect(visit({ outcome: 'purchased', ids: ['1'] }, [theirs()])).toEqual({ kind: 'thanks' })
    expect(visit({ outcome: 'restored', ids: ['1'] }, [theirs()])).toEqual({ kind: 'back' })
    expect(visit({ outcome: 'alreadySubscribed', ids: ['1'] }, [theirs()])).toEqual({ kind: 'back' })
    // Handed over and refused, or not answered for: nothing is thanked for.
    expect(visit({ outcome: 'purchased', ids: ['2'] }, [elsewhere])).toEqual({ kind: 'elsewhere' })
    expect(visit({ outcome: 'purchased', ids: ['3'] }, [notYet])).toEqual({ kind: 'unconfirmed' })
    expect(visit({ outcome: 'purchased', ids: ['4'] }, [notKeels])).toBeNull()
    expect(visit({ outcome: 'purchased', ids: ['1'] }, [theirs(false)])).toEqual({ kind: 'not-running' })
  })

  it('waits for an approval, and says nothing of a cancel or a failure the app has told', () => {
    expect(visit({ outcome: 'awaitingApproval' })).toEqual({ kind: 'waiting' })
    expect(visit({ outcome: 'cancelled' })).toBeNull()
    expect(visit({ outcome: 'failed', why: 'offline', told: true })).toBeNull()
  })

  it('says what only the page knows, in the words of the plans that did not open', () => {
    expect(visit({ outcome: 'failed', why: 'keel-unreachable', told: false })).toEqual({
      kind: 'trouble',
      words: { title: 'Can’t reach Keel', text: 'Check your connection and try again.' },
    })
    expect(visit({ outcome: 'failed', why: 'update-app', told: false })).toMatchObject({
      words: { title: 'Update Keel' },
    })
    expect(visit({ outcome: 'failed', why: 'no-app', told: false })).toBeNull()
  })

  it('says some in a card and the rest over the page', () => {
    expect(['confirming', 'thanks', 'back', 'unconfirmed', 'waiting'].every((kind) => inCard({ kind } as never))).toBe(
      true,
    )
    expect(inCard({ kind: 'elsewhere' })).toBe(false)
    expect(inCard({ kind: 'trouble', words: { title: '', text: '' } })).toBe(false)
    expect(inCard(null)).toBe(false)
  })
})
