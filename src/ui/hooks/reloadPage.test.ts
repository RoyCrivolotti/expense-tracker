import { afterEach, expect, it, vi } from 'vitest'
import { noteAccountHere } from '#src/data/accountHere.ts'
import { noteNamed, takeNobodyHere } from '#src/data/unusedDays.ts'
import { reloadPageWhenNothingOpen } from './reloadPage'
import { holdUpdateReload, resetUpdateReloadHoldForTests } from './updateReloadHold'

const HOUR = 60 * 60 * 1000
const reload = vi.hoisted(() => vi.fn())
vi.mock('#src/boot/pageReload.ts', () => ({ reloadPage: reload }))

afterEach(() => {
  resetUpdateReloadHoldForTests()
  localStorage.clear()
  sessionStorage.clear()
})

it('tells the page that loads next whether anybody was there, as of when it loads', () => {
  noteAccountHere('u1041')
  noteNamed('u1041', 7, Date.now() - HOUR)
  const release = holdUpdateReload()
  reloadPageWhenNothingOpen()
  expect(reload).not.toHaveBeenCalled()
  expect(takeNobodyHere()).toBe(false)
  release()
  expect(reload).toHaveBeenCalledTimes(1)
  expect(takeNobodyHere()).toBe(true)
})

it('asks again when the page is still there as it is looked at again, as after a phone suspended it', () => {
  const state = vi.spyOn(document, 'visibilityState', 'get')
  const turn = (to: DocumentVisibilityState) => {
    state.mockReturnValue(to)
    document.dispatchEvent(new Event('visibilitychange'))
  }
  reload.mockClear()
  reloadPageWhenNothingOpen()
  turn('hidden')
  expect(reload).toHaveBeenCalledTimes(1)
  turn('visible')
  expect(reload).toHaveBeenCalledTimes(2)
  state.mockRestore()
})
