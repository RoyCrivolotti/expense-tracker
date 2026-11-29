// @test-stylesheets full
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import './stylesheetsFixture.css'

it('gives a file that asks for them the full stylesheets', () => {
  render(<button className="fixtureInk">Shown</button>)
  expect(getComputedStyle(screen.getByRole('button')).color).toBe('rgb(0, 0, 255)')
  expect(screen.getByRole('button')).toHaveStyle({ color: 'rgb(0, 0, 255)' })
  expect(document.styleSheets.length).toBeGreaterThan(0)
  expect(document.querySelector('style[data-vite-dev-id$="stylesheetsFixture.css"]')?.textContent).toMatch(
    /color: rgb\(0, 0, 255\)/,
  )
})
