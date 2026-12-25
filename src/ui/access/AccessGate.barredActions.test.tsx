/**
 * What gets the actions while an account may read and not write. The screens a person presses on get them, gated, so a
 * press brings up the plans; what writes with no press of its own to ask on gets none, as in any read-only session: the
 * tips, To review, Goals (a lever saves as it moves) and the set-up. Each is stood in for, to see what it was given.
 */
import { fireEvent, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appSource } from '#src/testing/appSource.ts'
import { ANA, installServer, ledgerOf, NOT_ENTITLED, openGate, pass, sessionAnswer } from '#src/testing/gateHarness.tsx'

const given = vi.hoisted(() => ({
  tips: [] as unknown[],
  review: [] as unknown[],
  goals: [] as unknown[],
  setup: [] as unknown[],
}))
const last = (seen: unknown[]) => seen.at(-1)

vi.mock('../tips/ModelTips', () => ({
  ModelTips: ({ actions, children }: { actions: unknown; children: ReactNode }) => {
    given.tips.push(actions)
    return children
  },
}))
vi.mock('../capture/ReviewProvider', () => ({
  ReviewProvider: ({ actions, children }: { actions: unknown; children: ReactNode }) => {
    given.review.push(actions)
    return children
  },
}))
vi.mock('../tabs/goals/GoalsTab', () => ({
  default: ({ actions }: { actions: unknown }) => {
    given.goals.push(actions)
    return <p>Goals</p>
  },
}))
vi.mock('../tabs/SettingsTab', () => ({
  SettingsTab: ({ actions, onRunSetup }: { actions: unknown; onRunSetup: unknown }) => {
    given.setup.push(actions && onRunSetup)
    return <p>Settings</p>
  },
}))

const server = installServer()
beforeEach(() => {
  for (const seen of Object.values(given)) seen.length = 0
})

async function opens(status: ReturnType<typeof sessionAnswer>) {
  server.status = status
  openGate(appSource(ledgerOf(ANA)))
  await pass()
  for (const tab of ['Goals', 'Settings']) {
    fireEvent.click(screen.getByRole('button', { name: tab }))
    await pass(300)
  }
}

describe('without a subscription', () => {
  it('gives the tips, To review, Goals and the set-up nothing to write with', async () => {
    await opens(sessionAnswer(ANA, NOT_ENTITLED))
    expect(last(given.tips)).toBeUndefined()
    expect(last(given.review)).toBeUndefined()
    expect(last(given.goals)).toBeUndefined()
    expect(last(given.setup)).toBeFalsy()
  })
})

describe('with one', () => {
  it('gives them the actions, as ever', async () => {
    await opens(sessionAnswer(ANA))
    expect(last(given.tips)).toBeDefined()
    expect(last(given.review)).toBeDefined()
    expect(last(given.goals)).toBeDefined()
    expect(last(given.setup)).toBeTruthy()
  })
})
