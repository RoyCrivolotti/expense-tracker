// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerPlansWith, askForPlans } from './plansAsk'

const pressed = (isActive: boolean | undefined) =>
  Object.defineProperty(navigator, 'userActivation', {
    value: isActive === undefined ? undefined : { isActive },
    configurable: true,
  })

afterEach(() => {
  answerPlansWith(null)
  pressed(undefined)
})

describe('asking for the plans', () => {
  it('is answered by whoever is there, for a press of the person’s', async () => {
    const answer = vi.fn(() => Promise.resolve(true))
    answerPlansWith(answer)
    pressed(true)
    await expect(askForPlans('change')).resolves.toBe(true)
    expect(answer).toHaveBeenCalledWith('change')
  })

  it.each([false, undefined])('never brings them up without a press (%s), and the answer is no', async (isActive) => {
    const answer = vi.fn(() => Promise.resolve(true))
    answerPlansWith(answer)
    pressed(isActive)
    await expect(askForPlans('open')).resolves.toBe(false)
    expect(answer).not.toHaveBeenCalled()
  })

  it('is no where nothing answers it, as at the old address', async () => {
    pressed(true)
    await expect(askForPlans('open')).resolves.toBe(false)
  })
})
