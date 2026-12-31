import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { SegmentedStrip } from './SegmentedStrip'

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
]

afterEach(() => vi.restoreAllMocks())

it('sizes the options of the control it draws to the strip, and chooses as the control does', async () => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 60, 16))
  const onChange = vi.fn()
  render(<SegmentedStrip options={options} value="a" onChange={onChange} ariaLabel="Test" />)
  expect(screen.getByRole('radiogroup', { name: 'Test' }).style.getPropertyValue('--strip-padding')).toBe('0.750rem')

  screen.getByRole('radio', { name: 'A' }).focus()
  await userEvent.keyboard('{ArrowRight}')
  expect(onChange).toHaveBeenCalledWith('b')
})
