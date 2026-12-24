/**
 * A session ended on purpose: what this browser keeps of anyone's goes, the settings at once and the rest once its chunk
 * has loaded. The breaking case is a tab closed in between, which must not leave a person's settings behind.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { dropEverything, finishDropping } from './dropKept'

const person = vi.hoisted(() => ({ forget: vi.fn<() => Promise<void>>() }))
vi.mock('./forgetPerson', () => ({ forgetPerson: person.forget }))

beforeEach(() => {
  noteAccountHere('u7')
  localStorage.setItem('exp-onboarding-skipped:u7', '1')
  localStorage.setItem('expenses-capture-setup:u7', '{}')
  localStorage.setItem('unrelated', 'stays')
  person.forget.mockReset()
})

afterEach(() => localStorage.clear())

it('removes every person setting before the rest has loaded', () => {
  person.forget.mockReturnValue(new Promise(() => undefined))
  void dropEverything()
  expect(accountHere()).toBe('')
  expect(localStorage.getItem('exp-onboarding-skipped:u7')).toBeNull()
  expect(localStorage.getItem('expenses-capture-setup:u7')).toBeNull()
  expect(localStorage.getItem('unrelated')).toBe('stays')
})

it('settles once the rest has gone, and not before', async () => {
  let gone: () => void = () => undefined
  person.forget.mockReturnValue(new Promise((resolve) => (gone = resolve)))
  let settled = false
  const dropping = dropEverything().then(() => (settled = true))
  await vi.waitFor(() => expect(person.forget).toHaveBeenCalled())
  await Promise.resolve()
  expect(settled).toBe(false)
  gone()
  await dropping
  expect(settled).toBe(true)
})

it('settles when the rest cannot be removed', async () => {
  person.forget.mockRejectedValue(new Error('refused'))
  await expect(dropEverything()).resolves.toBeUndefined()
})

it('leaves what it could not finish to the next start, which finishes it', async () => {
  person.forget.mockReturnValue(new Promise(() => undefined))
  void dropEverything()
  await vi.waitFor(() => expect(person.forget).toHaveBeenCalled())
  // The tab is closed here. The next page's start finds the rest owed.
  person.forget.mockReset().mockResolvedValue(undefined)
  finishDropping()
  await vi.waitFor(() => expect(person.forget).toHaveBeenCalledTimes(1))
  // Done once: the start after that owes nothing.
  await vi.waitFor(() => expect(localStorage.getItem('keel:forgetting')).toBeNull())
  finishDropping()
  await Promise.resolve()
  expect(person.forget).toHaveBeenCalledTimes(1)
})

it('finishes it at the start too while somebody else is signed in, whose things stay', async () => {
  localStorage.setItem('keel:forgetting', '1')
  person.forget.mockResolvedValue(undefined)
  finishDropping()
  await vi.waitFor(() => expect(person.forget).toHaveBeenCalledTimes(1))
})

it('deletes nothing at the old address, where the app never leaves the note', async () => {
  noteAccountHere(null)
  localStorage.setItem('keel:forgetting', '1')
  person.forget.mockResolvedValue(undefined)
  finishDropping()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(person.forget).not.toHaveBeenCalled()
  expect(localStorage.getItem('exp-onboarding-skipped:u7')).toBe('1')
})

it('owes nothing at a start when nothing was begun', async () => {
  finishDropping()
  await Promise.resolve()
  expect(person.forget).not.toHaveBeenCalled()
})
