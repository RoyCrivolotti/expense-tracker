/** Forms drawn in the page, not in a dialog: no focus trap marks them as open, so each holds a reload back itself. */
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as captureKeys from '#src/data/captureKeysApi.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeScenario } from '#src/testing/factories.ts'
import { CaptureKeySetting } from '../settings/CaptureKeySetting'
import { ActiveScenarioHeader } from '../tabs/goals/ActiveScenarioHeader'
import { useRegisterOpenForm } from '../tabs/goals/openForms'
import { AddAccount } from '../tabs/goals/WealthAccountParts'
import { isReloadHeld, resetUpdateReloadHoldForTests } from './updateReloadHold'

vi.mock('#src/data/captureKeysApi.ts')
afterEach(() => {
  resetUpdateReloadHoldForTests()
  vi.resetAllMocks()
})

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe('a form in the page holds a reload while it is open', () => {
  it('a life event and a monthly change, which count as open forms', () => {
    function Form() {
      useRegisterOpenForm()
      return null
    }
    const { unmount } = render(<Form />)
    expect(isReloadHeld()).toBe(true)
    unmount()
    expect(isReloadHeld()).toBe(false)
  })

  it('a new wealth account', () => {
    render(<AddAccount count={0} actions={makeActions()} />)
    expect(isReloadHeld()).toBe(false)
    press('+ Add account')
    expect(isReloadHeld()).toBe(true)
    press('Cancel')
    expect(isReloadHeld()).toBe(false)
  })

  it('the name of a scenario’s copy', () => {
    const scenario = makeScenario({ id: 7 })
    const nothing = () => undefined
    render(
      <ActiveScenarioHeader
        draft={scenario}
        activeScenario={scenario}
        actions={makeActions()}
        dirty={false}
        hasEdits={false}
        canWrite
        saving={false}
        creating={false}
        onPatch={nothing}
        onDiscard={nothing}
        onDuplicate={nothing}
        onActivate={nothing}
        onSaveDraft={nothing}
        onSaveChanges={nothing}
      />,
    )
    expect(isReloadHeld()).toBe(false)
    press('Save as new scenario…')
    expect(isReloadHeld()).toBe(true)
    press('Cancel')
    expect(isReloadHeld()).toBe(false)
  })

  it('a capture key’s name, and the key while it is shown, which is once', async () => {
    const key = { keyId: 'a1', label: 'Phone', createdAt: '2026-11-03T09:00:00.000Z', lastUsedAt: null }
    vi.mocked(captureKeys.fetchCaptureKeys).mockResolvedValue([])
    vi.mocked(captureKeys.createCaptureKey).mockResolvedValue({ ...key, key: 'shown once' })
    render(<CaptureKeySetting />)
    await screen.findByText('No keys yet.')
    expect(isReloadHeld()).toBe(false)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Phone' } })
    expect(isReloadHeld()).toBe(true)
    press('Make a key')
    await screen.findByText('shown once')
    expect(screen.getByLabelText('Name')).toHaveValue('')
    expect(isReloadHeld()).toBe(true)
    press('Done')
    expect(isReloadHeld()).toBe(false)
  })
})
