import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ProgressView } from './ProgressView'
import { makeScenario, makeWealthAccount, makeWealthCheckin } from '#src/testing/factories.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { planValueAtDate, DEFAULT_INFLATION_RATE } from '#src/engine/index.ts'

beforeAll(() => {
  // The check-in chart's tooltip reads a media query; jsdom has no matchMedia.
  installFakeMatchMedia()
})

describe('ProgressView', () => {
  it('sends the user to Assumptions when there is no account to log against', () => {
    const onOpenAssumptions = vi.fn()
    render(
      <ProgressView
        accounts={[makeWealthAccount({ id: 1, archived: true })]}
        checkins={[]}
        milestones={[]}
        reached={new Map()}
        plan={null}
        actions={makeActions()}
        canWrite
        onOpenAssumptions={onOpenAssumptions}
      />,
    )

    expect(screen.queryByRole('button', { name: '+ Log check-in' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Set up accounts' }))
    expect(onOpenAssumptions).toHaveBeenCalled()
  })

  it('offers to log a check-in once an account exists, and keeps the assumptions in their own view', () => {
    render(
      <ProgressView
        accounts={[makeWealthAccount({ id: 1 })]}
        checkins={[]}
        milestones={[]}
        reached={new Map()}
        plan={null}
        actions={makeActions()}
        canWrite
      />,
    )

    const log = screen.getByRole('button', { name: '+ Log check-in' })
    const history = screen.getByRole('heading', { level: 3, name: 'History' }).closest('section')!
    expect(history).toContainElement(log)
    expect(screen.queryByText('Wealth accounts')).not.toBeInTheDocument()
    expect(screen.queryByText('Milestones')).not.toBeInTheDocument()
  })

  it('puts the form in the place of the button that opens it, and brings the button back when it closes', () => {
    render(
      <ProgressView
        accounts={[makeWealthAccount({ id: 1 })]}
        checkins={[]}
        milestones={[]}
        reached={new Map()}
        plan={null}
        actions={makeActions()}
        canWrite
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '+ Log check-in' }))
    expect(screen.getByRole('heading', { name: 'New check-in' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Log check-in' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: '+ Log check-in' })).toBeInTheDocument()
  })

  it('hands the re-baseline button to the tab, which owns the plan and its draft', () => {
    const actions = makeActions()
    const onRebaseline = vi.fn()
    const plan = makeScenario({ id: 7, isActive: true, planStartDate: '2025-01-01' })
    const accounts = [makeWealthAccount({ id: 1, kind: 'investment' })]
    const behind = (
      id: number,
      date: string,
    ) =>
      makeWealthCheckin({
        id,
        checkinDate: date,
        entries: [{ accountId: 1, valueCents: planValueAtDate(plan, date, DEFAULT_INFLATION_RATE)! - 50_000_00 }],
      })
    const checkins = [behind(1, '2026-01-01'), behind(2, '2026-04-01'), behind(3, '2026-07-15')]
    render(
      <ProgressView
        accounts={accounts}
        checkins={checkins}
        milestones={[]}
        reached={new Map()}
        plan={plan}
        actions={actions}
        onRebaseline={onRebaseline}
        canWrite
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Re-baseline from latest check-in' }))

    expect(onRebaseline).toHaveBeenCalledTimes(1)
    expect(actions.updateScenario).not.toHaveBeenCalled()
  })

  it('offers nothing to log in a read-only session', () => {
    render(
      <ProgressView
        accounts={[]}
        checkins={[]}
        milestones={[]}
        reached={new Map()}
        plan={null}
        actions={undefined}
        canWrite={false}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Set up accounts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Log check-in' })).not.toBeInTheDocument()
  })
})
