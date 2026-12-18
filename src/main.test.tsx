/** The app as `main.tsx` puts it on the page, when something in it breaks that nothing nearer catches. */
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WENT_WRONG } from './boot/startMessages'

vi.mock('./data/resolveSource', () => ({ resolveSource: () => Promise.resolve({}) }))
vi.mock('./ui/ExpensesApp', () => ({
  ExpensesApp: () => {
    throw new Error('broken')
  },
}))

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  document.body.innerHTML = '<div id="root"></div>'
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

it('says so with a button, in place of a blank page', async () => {
  await import('./main')
  expect(await screen.findByText(WENT_WRONG)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})
