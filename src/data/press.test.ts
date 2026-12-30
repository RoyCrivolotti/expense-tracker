import { describe, expect, it, vi } from 'vitest'
import { MaybeSavedError } from './addOnce'
import { ApiError } from './apiClient'
import { pressed } from './press'

const lost = () => new TypeError('Failed to fetch')

/** A request of two steps, a plan and its payment, against answers given in turn. Says the key of each sending. */
function request(...ends: unknown[]) {
  const sent: [string, string][] = []
  const answer = (step: string) => (key: string) => {
    sent.push([step, key])
    const end = ends.shift()
    return end instanceof Error ? Promise.reject(end) : Promise.resolve(end)
  }
  const press = (input: object) =>
    pressed(input, async (p) => [await p.step('plan', answer('plan')), await p.step('payment', answer('payment'))])
  return { sent, press, keys: () => new Set(sent.map(([, key]) => key)).size }
}

describe('a press of a button that adds something', () => {
  it('sends the same request again under the key it had, and asks only for what was not answered', async () => {
    const input = {}
    const { sent, press, keys } = request('plan 9', lost(), 'row 4')
    await expect(press(input)).rejects.toBeInstanceOf(MaybeSavedError)
    expect(await press(input)).toEqual(['plan 9', 'row 4'])
    expect(sent.map(([step]) => step)).toEqual(['plan', 'payment', 'payment'])
    expect(keys()).toBe(1)
  })

  it('never sends another request under a key that was sent, however alike the two are', async () => {
    const { press, keys } = request('plan 9', lost(), 'plan 10', 'row 5')
    await expect(press({})).rejects.toBeInstanceOf(MaybeSavedError)
    await press({})
    expect(keys()).toBe(2)
  })

  it('starts over once it is known how the last one ended', async () => {
    for (const end of ['row 4', new ApiError('No room', 409)]) {
      const input = {}
      const { sent, press, keys } = request('plan 9', end, 'plan 10', 'row 5')
      await press(input).catch(vi.fn())
      await press(input)
      expect(sent.map(([step]) => step)).toEqual(['plan', 'payment', 'plan', 'payment'])
      expect(keys()).toBe(2)
    }
  })

  it('still does not know how an earlier press ended when the next is turned away first', async () => {
    const input = {}
    const { press } = request('plan 9', lost(), new ApiError('Slow down', 429), 'row 4')
    await expect(press(input)).rejects.toBeInstanceOf(MaybeSavedError)
    await expect(press(input)).rejects.toBeInstanceOf(MaybeSavedError)
    expect(await press(input)).toEqual(['plan 9', 'row 4'])
  })
})
