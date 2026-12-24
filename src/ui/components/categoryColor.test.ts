import { describe, expect, it } from 'vitest'
import { CATEGORY_HUE_COUNT, categoryColor, categorySlot } from './categoryColor'

describe('categorySlot', () => {
  it('gives the same id the same slot every time, starting from the first', () => {
    expect(categorySlot({ id: 1 })).toBe(1)
    expect(categorySlot({ id: 1 })).toBe(1)
    expect(categorySlot({ id: 2 })).toBe(2)
    expect(categorySlot({ id: CATEGORY_HUE_COUNT + 3 })).toBe(3)
  })

  it('reaches every slot from neighbouring ids, and never the grey one', () => {
    const slots = Array.from({ length: CATEGORY_HUE_COUNT }, (_, i) => categorySlot({ id: i + 1 }))
    expect(new Set(slots).size).toBe(CATEGORY_HUE_COUNT)
    for (const id of [-7, 0, 2.5, 10_000]) {
      const slot = categorySlot({ id })
      expect(slot).not.toBe('none')
      expect(slot).toBeGreaterThanOrEqual(1)
      expect(slot).toBeLessThanOrEqual(CATEGORY_HUE_COUNT)
    }
  })

  it('takes nothing from the name or the order, so a rename or a reorder changes nothing', () => {
    const before = { id: 4, name: 'Dining out', sortOrder: 1, monthlyBudgetCents: 0, active: true }
    const after = { ...before, name: 'Eating out', sortOrder: 7 }
    expect(categoryColor(after)).toBe(categoryColor(before))
  })

  it('is grey for no category', () => {
    expect(categorySlot(null)).toBe('none')
    expect(categorySlot(undefined)).toBe('none')
    expect(categorySlot({ id: Number.NaN })).toBe('none')
    expect(categoryColor(null)).toBe('var(--category-hue-none)')
  })
})

describe('categoryColor', () => {
  it("names the slot's theme token", () => {
    expect(categoryColor({ id: 2 })).toBe('var(--category-hue-2)')
  })

  it('uses a valid colour stored on the category', () => {
    expect(categoryColor({ id: 2, color: '#123456' })).toBe('#123456')
    expect(categoryColor({ id: 2, color: ' #AbC ' })).toBe('#AbC')
  })

  it('falls back to the slot when the stored colour is empty or not a colour', () => {
    for (const color of ['', '  ', 'red', '#12345', '#1234567', 'url(x)', 'var(--x)']) {
      expect(categoryColor({ id: 2, color })).toBe('var(--category-hue-2)')
    }
  })
})
