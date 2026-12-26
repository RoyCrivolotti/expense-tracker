import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Both rules are one class strong on their own, and then the order the files load in decides: the legend lost its place
// under the head once, by an import that moved.
it("takes the legend's top margin off under the head by weight, not by load order", () => {
  const css = readFileSync('src/ui/tabs/goals/charts/heroSheet/HeroChartSheet.module.css', 'utf8')
  expect(css).toMatch(/\.rail \.railHead \+ \* \{\s*margin-top: 0;/)
})
