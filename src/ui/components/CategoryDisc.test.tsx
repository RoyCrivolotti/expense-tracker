import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CategoryDisc } from './CategoryDisc'

const disc = (ui: React.ReactElement) => render(ui).container.firstElementChild as HTMLElement

describe('CategoryDisc', () => {
  it("shows the name's first letter on the slot's colour, hidden from screen readers", () => {
    const el = disc(<CategoryDisc category={{ id: 2, name: 'dining' }} />)
    expect(el).toHaveTextContent(/^D$/)
    expect(el).toHaveAttribute('aria-hidden', 'true')
    expect(el.style.getPropertyValue('--disc')).toBe('var(--category-hue-2)')
    expect(el.style.getPropertyValue('--disc-size')).toBe('2.25rem')
  })

  it('shows the emoji when the category has one', () => {
    expect(disc(<CategoryDisc category={{ id: 1, name: 'Groceries', icon: ' 🛒 ' }} />)).toHaveTextContent(/^🛒$/)
  })

  it('is grey with a question mark for no category, or a category with no name to take a letter from', () => {
    const none = disc(<CategoryDisc category={null} />)
    expect(none).toHaveTextContent(/^\?$/)
    expect(none.style.getPropertyValue('--disc')).toBe('var(--category-hue-none)')
    expect(disc(<CategoryDisc category={{ id: 3, name: '  ' }} />)).toHaveTextContent(/^\?$/)
  })

  it('takes its size in rem and a class from the caller', () => {
    const el = disc(<CategoryDisc category={{ id: 1, name: 'Groceries' }} size={1.5} className="mine" />)
    expect(el.style.getPropertyValue('--disc-size')).toBe('1.5rem')
    expect(el.className).toContain('mine')
  })
})
