import type { Category } from '#src/domain/types.ts'

/** How many hues rotate. Grey is kept out of the rotation for no category, so it always means that. */
export const CATEGORY_HUE_COUNT = 5

/** The theme token a category's colour comes from: 1 to CATEGORY_HUE_COUNT, or 'none' for no category. */
export type CategorySlot = number | 'none'

/**
 * The slot a category takes, by its id: not the name or the sort order, so renaming or reordering
 * a category never changes its colour. Ids start at 1, which takes the first slot.
 */
export function categorySlot(category: Pick<Category, 'id'> | null | undefined): CategorySlot {
  if (!category || !Number.isFinite(category.id)) return 'none'
  const n = CATEGORY_HUE_COUNT
  return ((((Math.trunc(category.id) - 1) % n) + n) % n) + 1
}

/**
 * A category's colour as a CSS value: its slot's theme token. A colour stored on the category is not
 * used, since nothing sets one and an unmeasured colour could leave its letter unreadable.
 */
export function categoryColor(category: Pick<Category, 'id'> | null | undefined): string {
  return `var(--category-hue-${categorySlot(category)})`
}
