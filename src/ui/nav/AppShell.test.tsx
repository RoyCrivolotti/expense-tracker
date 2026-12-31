import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyGroupGrants } from '#src/domain/accessGroups.ts'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { ReviewContext, type ReviewCore } from '../capture/reviewContext'
import { OPENING_ANIMATION, resetOpeningAnimationForTests } from '../hooks/openingAnimation'
import { AppShell } from './AppShell'

const baseProps = {
  activeId: 'dashboard' as const,
  onSelect: vi.fn(),
  title: 'Keel',
  hubGrants: emptyGroupGrants(),
}

describe('AppShell brand', () => {
  it('draws the mark in the rail and beside the name in the header, each as a button whose drawing is hidden from a screen reader, and names the page by the title alone', () => {
    render(<AppShell {...baseProps}>content</AppShell>)

    const logos = screen.getAllByTestId('logo')
    expect(logos).toHaveLength(2)
    for (const logo of logos) expect(logo).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('heading', { level: 1, name: 'Keel' })).toBeInTheDocument()
    // Each mark is a button that replays it; the heading keeps the name.
    for (const logo of logos) expect(logo.closest('button')).toHaveAccessibleName('Replay the logo animation')
  })
})

describe('AppShell active tab', () => {
  it('marks the tab you are on with the text colour and a heavier label, not the link blue', () => {
    render(<AppShell {...baseProps}>content</AppShell>)

    const [active] = screen.getAllByRole('button', { name: /Dashboard/ })
    const [other] = screen.getAllByRole('button', { name: /Transactions/ })
    expect(getComputedStyle(active!).color).toBe('var(--color-text)')
    expect(getComputedStyle(active!).fontWeight).toBe('var(--weight-strong)')
    expect(getComputedStyle(other!).fontWeight).not.toBe('var(--weight-strong)')
  })
})

describe('AppShell Add button', () => {
  it('draws the plus sign in the dark ink that reads on the orange, not white', () => {
    render(
      <AppShell {...baseProps} onAdd={vi.fn()}>
        content
      </AppShell>,
    )

    expect(getComputedStyle(screen.getByRole('button', { name: 'Add transaction' })).color).toBe('var(--exp-brand-ink)')
  })
})

describe('AppShell opening', () => {
  afterEach(() => {
    setMotionDisabledForTests(true)
  })

  const swinging = (logo: HTMLElement) => logo.querySelector('g')?.getAttribute('class') ?? ''
  const growing = (logo: HTMLElement) => logo.querySelector('g > path')?.getAttribute('class') ?? ''

  // With the trial switched off there is no opening to describe; the last test covers that case.
  describe.runIf(OPENING_ANIMATION)('with the trial on', () => {
    beforeEach(() => {
      setMotionDisabledForTests(false)
      resetOpeningAnimationForTests()
    })

    it('moves the mark and holds the name back for the first shell only', () => {
      const first = render(<AppShell {...baseProps}>content</AppShell>)
      for (const logo of first.getAllByTestId('logo')) {
        expect(swinging(logo)).toMatch(/swing/)
        expect(growing(logo)).toMatch(/grow/)
      }
      expect(first.getByText('Keel').className).toMatch(/titleOpening/)
      first.unmount()

      const second = render(<AppShell {...baseProps}>content</AppShell>)
      for (const logo of second.getAllByTestId('logo')) {
        expect(swinging(logo)).toBe('')
        expect(growing(logo)).not.toMatch(/grow/)
      }
      expect(second.getByText('Keel').className).toBe('')
    })

    it('takes the opening off both marks and the name when one mark finishes, so nothing is left to play again', () => {
      render(<AppShell {...baseProps}>content</AppShell>)
      const [rail, header] = screen.getAllByTestId('logo')

      // Only the mark that is drawn ever finishes: the other is hidden at this width.
      const egg = header!.querySelector('g > path')!
      // React listens under one of these two names, depending on what the environment's styles support.
      for (const type of ['animationend', 'webkitAnimationEnd']) fireEvent(egg, new Event(type, { bubbles: true }))

      for (const logo of [rail!, header!]) {
        expect(swinging(logo)).toBe('')
        expect(growing(logo)).not.toMatch(/grow/)
      }
      expect(screen.getByText('Keel').className).toBe('')
    })
  })

  it('leaves the mark still when motion is off', () => {
    resetOpeningAnimationForTests()
    render(<AppShell {...baseProps}>content</AppShell>)

    for (const logo of screen.getAllByTestId('logo')) expect(swinging(logo)).toBe('')
  })
})

describe('AppShell fab', () => {
  it('renders the add-transaction fab only when onAdd is provided', () => {
    const { rerender } = render(
      <AppShell {...baseProps} onAdd={vi.fn()}>
        content
      </AppShell>,
    )
    expect(screen.getByLabelText('Add transaction')).toBeInTheDocument()

    rerender(<AppShell {...baseProps}>content</AppShell>)
    expect(screen.queryByLabelText('Add transaction')).not.toBeInTheDocument()
  })

  it('asks to add a transaction when it is pressed', () => {
    const onAdd = vi.fn()
    render(
      <AppShell {...baseProps} onAdd={onAdd}>
        content
      </AppShell>,
    )

    fireEvent.click(screen.getByLabelText('Add transaction'))

    expect(onAdd).toHaveBeenCalledTimes(1)
  })

  it('hides the fab while the page scrolls and shows it again once settled', () => {
    vi.useFakeTimers()
    try {
      render(
        <AppShell {...baseProps} onAdd={vi.fn()}>
          content
        </AppShell>,
      )
      const fab = screen.getByLabelText('Add transaction')
      expect(fab.className).not.toMatch(/fabHidden/)

      act(() => {
        fireEvent.scroll(window)
      })
      expect(fab.className).toMatch(/fabHidden/)

      act(() => {
        vi.advanceTimersByTime(250)
      })
      expect(fab.className).not.toMatch(/fabHidden/)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('AppShell fab leaving', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setMotionDisabledForTests(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setMotionDisabledForTests(true)
  })

  it('scales away when the selection bar takes its corner, and takes no press on the way out', () => {
    const onAdd = vi.fn()
    const { rerender } = render(
      <AppShell {...baseProps} onAdd={onAdd}>
        content
      </AppShell>,
    )
    const fab = screen.getByLabelText('Add transaction')
    expect(fab.className).not.toMatch(/fabLeaving/)

    rerender(<AppShell {...baseProps}>content</AppShell>)

    expect(fab.className).toMatch(/fabLeaving/)
    expect(fab.hasAttribute('inert')).toBe(true)
    expect(fab.style.getPropertyValue('--exit-ms')).toBe(`${EXIT_MS.fade}ms`)

    act(() => {
      vi.advanceTimersByTime(EXIT_MS.fade)
    })
    expect(screen.queryByLabelText('Add transaction')).not.toBeInTheDocument()
  })

  it('comes back as a fresh button when the corner is free again', () => {
    const { rerender } = render(
      <AppShell {...baseProps} onAdd={vi.fn()}>
        content
      </AppShell>,
    )
    rerender(<AppShell {...baseProps}>content</AppShell>)
    rerender(
      <AppShell {...baseProps} onAdd={vi.fn()}>
        content
      </AppShell>,
    )

    const fab = screen.getByLabelText('Add transaction')
    expect(fab.className).not.toMatch(/fabLeaving/)
    expect(fab.hasAttribute('inert')).toBe(false)
  })
})

describe('AppShell badges', () => {
  const review = (count: number) => ({ count }) as ReviewCore

  it('puts the count of payments to review on the Dashboard tab, and keeps Settings for access requests', () => {
    render(
      <ReviewContext.Provider value={review(4)}>
        <AppShell {...baseProps} settingsBadge={2}>
          content
        </AppShell>
      </ReviewContext.Provider>,
    )

    expect(screen.getAllByLabelText('4 payments to review').length).toBeGreaterThan(0)
    expect(screen.getAllByLabelText('2 pending access requests').length).toBeGreaterThan(0)
    expect(screen.queryByLabelText('4 pending access requests')).not.toBeInTheDocument()
  })

  it('says payment, not payments, for one', () => {
    render(
      <ReviewContext.Provider value={review(1)}>
        <AppShell {...baseProps}>content</AppShell>
      </ReviewContext.Provider>,
    )

    expect(screen.getAllByLabelText('1 payment to review').length).toBeGreaterThan(0)
    expect(screen.queryByLabelText('1 payments to review')).not.toBeInTheDocument()
  })

  it('shows no Dashboard badge with nothing to review or with the flag off, and 9+ for a long queue', () => {
    const { rerender } = render(
      <ReviewContext.Provider value={review(0)}>
        <AppShell {...baseProps}>content</AppShell>
      </ReviewContext.Provider>,
    )
    expect(screen.queryByLabelText(/payments to review/)).not.toBeInTheDocument()

    rerender(<AppShell {...baseProps}>content</AppShell>)
    expect(screen.queryByLabelText(/payments to review/)).not.toBeInTheDocument()

    rerender(
      <ReviewContext.Provider value={review(12)}>
        <AppShell {...baseProps}>content</AppShell>
      </ReviewContext.Provider>,
    )
    expect(screen.getAllByLabelText('12 payments to review')[0]).toHaveTextContent('9+')
  })
})
