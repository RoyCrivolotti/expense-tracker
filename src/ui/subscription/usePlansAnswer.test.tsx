import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerPlansWith, askForPlans, mayWriteNow } from './plansAsk'
import type { Standing } from './standing'
import { usePlansAnswer, useSubscriptionToasts } from './usePlansAnswer'

const edge = vi.hoisted(() => ({ inTheApp: vi.fn(() => true) }))
vi.mock('#src/native/keelChannel.ts', () => ({ inTheApp: edge.inTheApp }))

const PAYING: Standing = { kind: 'quiet' }
const BARRED: Standing = { kind: 'barred', barred: { why: 'month-over', on: '2026-12-15' }, removeAfter: null }

describe('leave to write, as the server says', () => {
  afterEach(() => answerPlansWith(null))

  it('lets changes through while she may write, and takes that back once the server says she may not', async () => {
    const plans = vi.fn(() => Promise.resolve(true))
    answerPlansWith(plans)
    const { rerender } = renderHook(({ standing }) => useSubscriptionToasts(standing, vi.fn()), {
      initialProps: { standing: PAYING as Standing },
    })
    await expect(askForPlans('change')).resolves.toBe(true)

    rerender({ standing: BARRED })
    // No press of the person's is behind this one, so the plans are not asked for either.
    await expect(askForPlans('change')).resolves.toBe(false)
    expect(plans).not.toHaveBeenCalled()
  })
})

describe('Try again on the sheet for a subscription Keel could not check', () => {
  afterEach(() => {
    answerPlansWith(null)
    vi.unstubAllGlobals()
  })

  it('says Not saved once the new answer is in, in its words, when it found that she has none', async () => {
    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: true } })
    const notSaved = vi.fn()
    const CANT_CHECK: Standing = { kind: 'cant-check' }
    const props = (standing: Standing) => ({
      buy: vi.fn(() => Promise.resolve(false)),
      whereToBuy: vi.fn(() => Promise.resolve('none' as const)),
      notSaved,
      standing,
    })
    const { rerender } = renderHook((p) => usePlansAnswer(p), { initialProps: props(CANT_CHECK) })
    mayWriteNow(false)

    await expect(askForPlans('change')).resolves.toBe(false)
    // Not yet: what was known before Try again is that Keel could not check.
    expect(notSaved).not.toHaveBeenCalled()
    rerender(props(BARRED))
    expect(notSaved).toHaveBeenCalledOnce()
  })
})

describe('a change that was refused', () => {
  afterEach(() => {
    answerPlansWith(null)
    edge.inTheApp.mockReturnValue(true)
    vi.unstubAllGlobals()
  })

  it('is said over the button it was pressed with, not over the one that closed the sheet in between', async () => {
    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: true } })
    edge.inTheApp.mockReturnValue(false)
    const press = (name: string) => {
      const button = document.body.appendChild(document.createElement('button'))
      button.textContent = name
      button.click()
      return button
    }
    const notSaved = vi.fn()
    const whereToBuy = vi.fn(() => {
      press('Not now')
      return Promise.resolve(false)
    })
    renderHook(() => usePlansAnswer({ buy: vi.fn(), whereToBuy, notSaved, standing: BARRED }))
    mayWriteNow(false)
    const save = press('Save changes')

    await expect(askForPlans('change')).resolves.toBe(false)
    expect(notSaved).toHaveBeenCalledWith(true, save)
    document.body.replaceChildren()
  })
})

describe('the plans asked for by name', () => {
  afterEach(() => {
    answerPlansWith(null)
    vi.unstubAllGlobals()
  })

  it('open in the iPhone app in the free month, while she may write, where a change would just go ahead', async () => {
    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: true } })
    const buy = vi.fn(() => Promise.resolve(false))
    const props = { buy, whereToBuy: vi.fn(), notSaved: vi.fn(), standing: PAYING }
    renderHook(() => usePlansAnswer(props))
    mayWriteNow(true)

    await expect(askForPlans('open')).resolves.toBe(true)
    expect(buy).not.toHaveBeenCalled()
    await askForPlans('see')
    // Not quietly: what the purchase came to is said where See the plans was pressed.
    expect(buy).toHaveBeenCalledWith(false)
  })
})
