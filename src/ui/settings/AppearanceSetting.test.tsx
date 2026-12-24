import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppearanceSetting } from './AppearanceSetting'

describe('AppearanceSetting', () => {
  it('shows the theme in use and changes it from the picker', () => {
    const onChange = vi.fn()
    render(<AppearanceSetting theme="system" onChange={onChange} />)
    const picker = screen.getByRole('combobox', { name: 'Appearance' })
    expect(picker.parentElement).toHaveTextContent('System')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['System', 'Light', 'Dark'])

    fireEvent.change(picker, { target: { value: 'dark' } })
    expect(onChange).toHaveBeenCalledWith('dark')
  })
})
