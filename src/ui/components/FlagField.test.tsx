import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { makeFlag } from '#src/testing/factories.ts'
import { FlagField } from './FlagField'
import styles from './FlagField.module.css'

const work = makeFlag({ id: 1, name: 'Work travel' })
const tax = makeFlag({ id: 2, name: 'Tax deductible', color: '#10b981', sortOrder: 1 })

function renderField(props: Partial<Parameters<typeof FlagField>[0]> = {}) {
  const onChange = vi.fn()
  const onTrapPausedChange = vi.fn()
  render(
    <FlagField
      flags={[work, tax]}
      value={null}
      onChange={onChange}
      onTrapPausedChange={onTrapPausedChange}
      {...props}
    />,
  )
  return { onChange, onTrapPausedChange }
}

describe('FlagField', () => {
  it('reads "No flag" when nothing is applied', () => {
    renderField()

    expect(screen.getByRole('button', { name: /No flag/ })).toBeInTheDocument()
  })

  it('names the applied flag', () => {
    renderField({ value: 1 })

    expect(screen.getByRole('button', { name: /Work travel/ })).toBeInTheDocument()
  })

  it('sets a chip’s words in the text colour once it holds a flag, and not before', () => {
    renderField({ compact: true, value: 1 })
    expect(screen.getByText('Work travel')).toHaveClass(styles.held!)
    renderField({ compact: true })
    expect(screen.getByText('No flag')).not.toHaveClass(styles.held!)
  })

  it('is present before any flag exists, so the feature is discoverable', async () => {
    // The Flagged card hides itself when nothing is flagged, so if this hid too
    // there would be no trace of flags anywhere in the Transactions tab.
    render(<FlagField flags={[]} value={null} onChange={vi.fn()} />)

    await userEvent.click(screen.getByRole('button', { name: /No flag/ }))

    expect(screen.getByText(/Settings/)).toBeInTheDocument()
  })

  it('opens the picker and reports a choice', async () => {
    const { onChange } = renderField()

    await userEvent.click(screen.getByRole('button', { name: /No flag/ }))
    await userEvent.click(screen.getByRole('button', { name: /Tax deductible/ }))

    expect(onChange).toHaveBeenCalledWith(2)
  })

  it('pauses the enclosing modal focus trap while the picker is open', async () => {
    // Without this the Modal's own Escape handler closes the whole editor and
    // its trap pulls focus back out of the portalled popover.
    const { onTrapPausedChange } = renderField()

    await userEvent.click(screen.getByRole('button', { name: /No flag/ }))
    expect(onTrapPausedChange).toHaveBeenLastCalledWith(true)

    await userEvent.click(screen.getByRole('button', { name: /Work travel/ }))
    expect(onTrapPausedChange).toHaveBeenLastCalledWith(false)
  })

  it('marks the trigger as a dialog opener for assistive tech', async () => {
    renderField()
    const trigger = screen.getByRole('button', { name: /No flag/ })

    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(trigger)

    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('FlagField — reporting to the modal trap', () => {
  it('reports open and close synchronously; the owner defers the un-pause', () => {
    // The exit-length deferral lives in usePopoverTrapPause, at the single owner, so a
    // late un-pause can never race another popover's pause — see that hook's tests.
    const { onTrapPausedChange } = renderField()

    fireEvent.click(screen.getByRole('button', { name: /No flag/ }))
    expect(onTrapPausedChange).toHaveBeenLastCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: /Work travel/ }))
    expect(onTrapPausedChange).toHaveBeenLastCalledWith(false)
  })
})
