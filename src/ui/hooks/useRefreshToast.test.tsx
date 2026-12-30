import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import type { RefreshOutcome } from '../expenseModel'
import { ToastContext } from './useToast'
import { useRefreshToast } from './useRefreshToast'

const showToast = vi.fn()
const wrapper = ({ children }: { children: ReactNode }) => (
  <ToastContext.Provider value={{ showToast }}>{children}</ToastContext.Provider>
)

it('says how a refresh ended, and nothing of a read nobody asked for', () => {
  const reload = vi.fn()
  const { result, rerender } = renderHook(
    ({ refreshing, outcome }: { refreshing: boolean; outcome: RefreshOutcome }) =>
      useRefreshToast(refreshing, outcome, reload),
    { wrapper, initialProps: { refreshing: false, outcome: null as RefreshOutcome } },
  )
  const refresh = (outcome: RefreshOutcome) => {
    rerender({ refreshing: true, outcome: null })
    rerender({ refreshing: false, outcome })
  }
  for (const outcome of ['ok', 'fail'] as const) {
    result.current()
    refresh(outcome)
  }
  expect(reload).toHaveBeenCalledTimes(2)
  expect(showToast).not.toHaveBeenCalled()
  refresh('fail')
  refresh('ok')
  expect(showToast.mock.calls).toEqual([
    ["Couldn't refresh", 'error'],
    ['Updated', 'success'],
  ])
})
