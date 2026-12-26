/** The parts of a screen that used to be missing without a word, or took the whole app with them, when their file was. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CANT_REACH } from '#src/boot/startMessages.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { makeRecommendation } from '#src/testing/reviewKit.ts'
import { buildExpenseModel } from './buildExpenseModel'
import { ReviewCardSlot } from './capture/ReviewCardSlot'
import { ReviewContext, type ReviewCore } from './capture/reviewContext'
import { ExpensesOnboarding } from './components/ExpensesOnboarding'
import { useSeedParts } from './components/seedParts'
import { ChunkBoundary } from './components/ChunkBoundary'
import { setMotionDisabledForTests } from './hooks/motion'
import { CaptureView } from './settings/CaptureView'
import { DashboardTab } from './tabs/DashboardTab'
import { DASHBOARD_OPENING_MQ } from './tabs/useDashboardColumns'
import type { ExpenseModel } from './expenseModel'

const gone = vi.hoisted(() => () => {
  throw new Error('the file is gone')
})
vi.mock('./capture/ReviewCard', gone)
vi.mock('./capture/SameBlock', gone)
vi.mock('./onboarding/OnboardingWizard', gone)
vi.mock('./settings/PushSetting', gone)
vi.mock('./tabs/monthOpening/MonthChart', gone)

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

  it('a phone’s Dashboard says so where the chart would be, and has all its figures and sections', async () => {
    const media = installFakeMatchMedia()
    const model = buildExpenseModel(syntheticLedger({ months: 2, perMonth: 8, seed: 1 }))
    const month = model.months.at(-1)!
    const figures = () =>
      ['Expenses', 'Income', 'Net saving', 'Invested'].map(
        (n) => screen.getAllByText(n)[0]!.nextElementSibling?.textContent,
      )
    // A wide screen has no such chart, so nothing there waits for the file.
    const wide = render(<DashboardTab model={model} month={month} />)
    const expected = figures()
    const sections = screen.getAllByRole('heading').map((h) => h.textContent)
    expect(expected.every((figure) => /\d/.test(figure ?? ''))).toBe(true)
    wide.unmount()

    media.setMatching((query) => query === DASHBOARD_OPENING_MQ)
    render(<DashboardTab model={model} month={month} />)
    expect(await screen.findByText('The chart did not load.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(figures()).toEqual(expected)
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(expect.arrayContaining(sections))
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
