/** The parts of a screen that used to be missing without a word, or took the whole app with them, when their file was. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CANT_REACH } from '#src/boot/startMessages.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { makeRecommendation } from '#src/testing/reviewKit.ts'
import { ReviewCardSlot } from './capture/ReviewCardSlot'
import { ReviewContext, type ReviewCore } from './capture/reviewContext'
import { ExpensesOnboarding } from './components/ExpensesOnboarding'
import { useSeedParts } from './components/seedParts'
import { ChunkBoundary } from './components/ChunkBoundary'
import { setMotionDisabledForTests } from './hooks/motion'
import { CaptureView } from './settings/CaptureView'
import type { ExpenseModel } from './useExpenseData'

const gone = vi.hoisted(() => () => {
  throw new Error('the file is gone')
})
vi.mock('./capture/ReviewCard', gone)
vi.mock('./capture/SameBlock', gone)
vi.mock('./onboarding/OnboardingWizard', gone)
vi.mock('./settings/PushSetting', gone)

beforeEach(() => {
  setMotionDisabledForTests(true)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('a part whose file is gone', () => {
  it('the To review card says so in its place', async () => {
    const core = { items: [makeRecommendation()], count: 1, model: {} } as unknown as ReviewCore
    render(
      <ReviewContext.Provider value={core}>
        <ReviewCardSlot />
      </ReviewContext.Provider>,
    )
    expect(await screen.findByText(CANT_REACH)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('Settings, Capture says so in place of its cards', async () => {
    render(<CaptureView model={{} as ExpenseModel} />)
    expect(await screen.findByText("Couldn't load this screen")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('the setup box says so and can be closed', async () => {
    const onClose = vi.fn()
    render(
      <ExpensesOnboarding
        open
        source={{ canWrite: true }}
        dataset={syntheticLedger({ months: 1, perMonth: 1, seed: 1 })}
        firstRun
        onAdd={vi.fn()}
        onClose={onClose}
        applyPatch={vi.fn()}
      />,
    )
    expect(await screen.findByRole('dialog', { name: "Couldn't load this screen" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('a captured payment’s form does not open without a part it may need, and any other form does', async () => {
    function Form({ recommendationId }: { recommendationId?: string }) {
      useSeedParts(recommendationId === undefined ? {} : { recommendationId })
      return <p>the form</p>
    }
    const inPlace = (form: React.ReactNode) => <ChunkBoundary fallback={() => <p>not loaded</p>}>{form}</ChunkBoundary>
    const { unmount } = render(inPlace(<Form />))
    expect(screen.getByText('the form')).toBeInTheDocument()
    unmount()
    // Awaited, because the form waits for its parts as it is drawn.
    await act(() => Promise.resolve(render(inPlace(<Form recommendationId="r1" />))))
    expect(await screen.findByText('not loaded')).toBeInTheDocument()
    expect(screen.queryByText('the form')).not.toBeInTheDocument()
  })
})
