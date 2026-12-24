import { describe, expect, it, vi } from 'vitest'
import { ApiError, isNotSaved } from '#src/data/apiClient.ts'
import type { ExpenseActions } from './actions'
import { gateWrites } from './gateWrites'

const plans = vi.hoisted(() => ({ ask: vi.fn<(wanted: string) => Promise<boolean>>() }))
vi.mock('./subscription/plansAsk', () => ({ askForPlans: plans.ask }))

function actions() {
  return {
    onEdit: vi.fn(),
    onAdd: vi.fn(),
    onDuplicate: vi.fn(),
    statementMarked: vi.fn(),
    deleteTransaction: vi.fn(() => Promise.resolve()),
    createTransaction: vi.fn(() => Promise.resolve({ id: 7 })),
  }
}
const gated = (real: ReturnType<typeof actions>) => gateWrites(real as unknown as ExpenseActions)
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the actions of an account that may not write', () => {
  it('open a payment, and tell the screens of a statement, as ever, asking for nothing', () => {
    const real = actions()
    const shown = gated(real)
    shown.onEdit({ id: 1 } as never)
    shown.statementMarked({} as never)
    expect(real.onEdit).toHaveBeenCalledWith({ id: 1 })
    expect(real.statementMarked).toHaveBeenCalledOnce()
    expect(plans.ask).not.toHaveBeenCalled()
  })

  it.each([
    [true, 1],
    [false, 0],
  ])('open the form to add once the person may write: %s', async (may, opened) => {
    plans.ask.mockResolvedValue(may)
    const real = actions()
    const shown = gated(real)
    shown.onAdd({ description: 'Cafe' })
    shown.onDuplicate({ id: 2 } as never)
    await settle()
    expect(plans.ask).toHaveBeenCalledWith('open')
    expect(real.onAdd).toHaveBeenCalledTimes(opened)
    expect(real.onDuplicate).toHaveBeenCalledTimes(opened)
  })

  it('make a change once the person may write, with what it was asked', async () => {
    plans.ask.mockResolvedValue(true)
    const real = actions()
    await expect(gated(real).createTransaction({ description: 'Cafe' } as never)).resolves.toEqual({ id: 7 })
    expect(plans.ask).toHaveBeenCalledWith('change')
    expect(real.createTransaction).toHaveBeenCalledWith({ description: 'Cafe' })
  })

  it('refuse a change she did not subscribe for, as the server would, and send nothing', async () => {
    plans.ask.mockResolvedValue(false)
    const real = actions()
    const refusal = await gated(real)
      .deleteTransaction(3)
      .catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(ApiError)
    expect((refusal as ApiError).status).toBe(402)
    expect(isNotSaved(refusal)).toBe(true)
    expect(real.deleteTransaction).not.toHaveBeenCalled()
  })
})
