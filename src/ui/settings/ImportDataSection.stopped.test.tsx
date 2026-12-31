/** What is said of an import that stopped once the page it ran in is gone, which is when it can be imported twice. */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { noteAccountHere } from '#src/data/accountHere.ts'
import { ApiError, SignInWantedError } from '#src/data/apiClient.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { installFakeLocks } from '#src/testing/fakeLocks.ts'
import { chooseFile, csvOf, renderSection, rowsOf } from '#src/testing/importKit.tsx'
import { forgetPerson } from '../access/forgetPerson'
import { noteOf } from './importFile'
import { importNoteKey } from './importNote'

type Send = (inputs: NewTransaction[]) => Promise<void>

const refusal = () => new ApiError('Row 30: Unknown category', 400)
const ok = () => Promise.resolve()
const never = () => new Promise<void>(() => undefined)
/** Answers the requests in turn, and takes every one after them. */
const answers = (...turns: Send[]): Send => {
  let at = 0
  return (inputs) => (turns[at++] ?? ok)(inputs)
}
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }))
const note = () => screen.queryByText(/import stopped part way/)?.textContent ?? null
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

/** What another tab keeps of its import of 450 rows. */
const kept = (saved: number) => JSON.stringify([noteOf({ rows: rowsOf(450), errors: [] }, { saved, maybe: 200 })])

let locks: ReturnType<typeof installFakeLocks>
beforeEach(() => {
  localStorage.clear()
  locks = installFakeLocks()
})
afterEach(() => {
  cleanup()
  locks.uninstall()
})

/** Imports `rows` rows until it stops, and opens the section again as after a reload. */
async function stopAndReopen(
  rows: number,
  send: Send,
  unreadable: number[] = [],
): Promise<void> {
  const { container, unmount } = renderSection(send, 'ana')
  await chooseFile(container, csvOf(rows, unreadable))
  confirm()
  await screen.findByRole('button', { name: 'Confirm import' })
  unmount()
  renderSection(ok, 'ana')
  await settled()
}

it('says how many rows were saved and where they end in the file, when a request in the middle was refused', async () => {
  await stopAndReopen(
    450,
    answers(ok, ok, () => Promise.reject(refusal())),
  )
  expect(note()).toBe(
    'Your last import stopped part way: 200 of 450 rows were saved. Look in Transactions before you import the file again, or those rows will be there twice. To import only the rest, delete lines 2 to 201 of the file with 450 rows first.',
  )
})

it('counts the lines of the file and not the rows, when some could not be read', async () => {
  await stopAndReopen(
    253,
    answers(ok, () => Promise.reject(refusal())),
    [4, 90, 240],
  )
  expect(note()).toContain('100 of 250 rows were saved')
  expect(note()).toContain(
    'delete lines 2 to 103 of the file with 250 rows first. 2 of those lines could not be read and were not saved.',
  )
})

it('says it of an import that stopped at its last request', async () => {
  await stopAndReopen(
    320,
    answers(ok, ok, ok, () => Promise.reject(refusal())),
  )
  expect(note()).toContain('300 of 320 rows were saved')
})

it('says nothing when the first request was refused, since nothing was saved', async () => {
  await stopAndReopen(
    250,
    answers(() => Promise.reject(refusal())),
  )
  expect(note()).toBeNull()
  expect(localStorage.length).toBe(0)
})

it('says which rows may have been saved, when the network went and nothing was answered', async () => {
  await stopAndReopen(
    270,
    answers(ok, () => Promise.reject(new TypeError('Failed to fetch'))),
  )
  expect(note()).toBe(
    'Your last import stopped part way: 100 of 270 rows were saved, and the next 100 may have been saved too. Look in Transactions before you import the file again, or those rows will be there twice. The first 100 end at line 101 of the file with 270 rows, the next 100 at line 201.',
  )
})

it('says it at once and after a reload when the very first request got no answer', async () => {
  const { container, unmount } = renderSection(() => Promise.reject(new TypeError('Failed to fetch')), 'ana')
  await chooseFile(container, csvOf(250))
  confirm()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The first 100 of 250 transactions may or may not have been saved (Failed to fetch). Confirm again: they will not be added twice.',
  )
  expect(screen.getByText('250 rows ready')).toBeInTheDocument()
  unmount()
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toContain('the first 100 of 250 rows may have been saved. Look in Transactions')
})

it('says it of a page that went with a request on its way', async () => {
  const { container, unmount } = renderSection(answers(ok, never), 'ana')
  await chooseFile(container, csvOf(180))
  confirm()
  await screen.findByRole('button', { name: 'Importing… 100 of 180' })
  unmount()
  // The browser lets go of a page's locks with the page.
  locks.uninstall()
  locks = installFakeLocks()
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toContain('100 of 180 rows were saved, and the next 80 may have been saved too')
})

it('says it when the same file is chosen again, where every row of it would be sent', async () => {
  const { container } = renderSection(
    answers(ok, () => Promise.reject(refusal())),
    'ana',
  )
  await chooseFile(container, csvOf(250))
  confirm()
  await screen.findByRole('alert')
  expect(note()).toBeNull()
  await chooseFile(container, csvOf(250))
  expect(screen.getByText('250 rows ready')).toBeInTheDocument()
  expect(note()).toContain('100 of 250 rows were saved')
})

it('keeps saying it when the file chosen next is refused from its first row', async () => {
  await stopAndReopen(
    250,
    answers(ok, () => Promise.reject(refusal())),
  )
  cleanup()
  await stopAndReopen(
    130,
    answers(() => Promise.reject(refusal())),
  )
  expect(note()).toContain('100 of 250 rows were saved')
})

it('is of the whole file when the rest is confirmed on the page and stops again', async () => {
  const { container, unmount } = renderSection(
    answers(
      ok,
      () => Promise.reject(refusal()),
      ok,
      () => Promise.reject(refusal()),
    ),
    'ana',
  )
  await chooseFile(container, csvOf(390))
  confirm()
  await screen.findByText(/Imported 100 of 390 transactions/)
  confirm()
  expect(await screen.findByText(/Imported 200 of 390 transactions.*Row 230: /)).toBeInTheDocument()
  expect(screen.getByText('190 rows ready')).toBeInTheDocument()
  unmount()
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toContain('200 of 390 rows were saved')
  expect(note()).toContain('lines 2 to 201')
})

it('goes when the rest is imported, and is not there for an import that finished', async () => {
  const { container, unmount } = renderSection(
    answers(ok, () => Promise.reject(refusal())),
    'ana',
  )
  await chooseFile(container, csvOf(250))
  confirm()
  await screen.findByRole('alert')
  confirm()
  await screen.findAllByText('Imported the last 150 transactions, 250 in all')
  expect(localStorage.length).toBe(0)
  unmount()
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toBeNull()
})

it('goes for good when it is dismissed', async () => {
  await stopAndReopen(
    250,
    answers(ok, () => Promise.reject(refusal())),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(note()).toBeNull()
  expect(localStorage.length).toBe(0)
})

it('is kept for the person whose import it was, when another signs in during it', async () => {
  const { container, unmount } = renderSection(
    answers(ok, ok, () => Promise.reject(new SignInWantedError())),
    'ana',
  )
  await chooseFile(container, csvOf(450))
  confirm()
  await screen.findByRole('alert')
  unmount()
  const bens = renderSection(ok, 'ben')
  await settled()
  expect(note()).toBeNull()
  bens.unmount()
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toContain('200 of 450 rows were saved')
})

it('outlives a session that was ended on purpose, which takes everything else the browser kept', async () => {
  localStorage.setItem('expense:stopped-recurring:ana', '{}')
  const { container, unmount } = renderSection(
    answers(ok, () => {
      noteAccountHere('')
      return Promise.reject(new ApiError('Not authenticated', 401))
    }),
    'ana',
  )
  await chooseFile(container, csvOf(250))
  confirm()
  await screen.findByRole('alert')
  await forgetPerson().catch(() => undefined)
  unmount()
  expect(localStorage.getItem('expense:stopped-recurring:ana')).toBeNull()
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toContain('100 of 250 rows were saved')
})

it('is not shown of an import that goes on in another tab: that one is counted, and no other can be started', async () => {
  const key = importNoteKey('ana')
  const end = locks.holdElsewhere(key)
  localStorage.setItem(key, kept(100))
  const { container, createTransactions } = renderSection(ok, 'ana')
  expect(await screen.findByRole('button', { name: 'Importing… 100 of 450' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Choose CSV file' })).toBeDisabled()
  expect(note()).toBeNull()

  // Chosen before that import started: its button is off too.
  await chooseFile(container, csvOf(3))
  localStorage.setItem(key, kept(200))
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key })))
  expect(await screen.findByRole('button', { name: 'Importing… 200 of 450' })).toBeDisabled()
  expect(createTransactions).not.toHaveBeenCalled()

  act(end)
  await waitFor(() => expect(note()).toContain('200 of 450 rows were saved'))
  expect(screen.getByRole('button', { name: 'Confirm import' })).toBeEnabled()
})

it('does not start beside an import that has just started in another tab, nor once that one is done', async () => {
  const { container, createTransactions } = renderSection(ok, 'ana')
  await chooseFile(container, csvOf(3))
  const end = locks.holdElsewhere(importNoteKey('ana'))
  confirm()
  await settled()
  act(end)
  await settled()
  expect(createTransactions).not.toHaveBeenCalled()
})

it('takes no notice of an import of someone else that is under way', async () => {
  locks.holdElsewhere(importNoteKey('ben'))
  localStorage.setItem(importNoteKey('ana'), kept(200))
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toContain('200 of 450 rows were saved')
  expect(screen.getByRole('button', { name: 'Choose CSV file' })).toBeEnabled()
})

it('says nothing of an import until it is known whether it is still under way', async () => {
  localStorage.setItem(importNoteKey('ana'), kept(200))
  const held = navigator.locks.query.bind(navigator.locks)
  let answer: () => void = () => undefined
  const asked = new Promise<void>((resolve) => (answer = resolve))
  navigator.locks.query = () => asked.then(held)
  renderSection(ok, 'ana')
  await settled()
  expect(note()).toBeNull()
  answer()
  await settled()
  expect(note()).toContain('200 of 450 rows were saved')
})

it('goes on being counted when the section is left and opened again while it runs', async () => {
  let refuse: () => void = () => undefined
  const held = () => new Promise<void>((_, reject) => (refuse = () => reject(refusal())))
  const { container, unmount } = renderSection(answers(ok, held), 'ana')
  await chooseFile(container, csvOf(250))
  confirm()
  await screen.findByRole('button', { name: 'Importing… 100 of 250' })
  unmount()
  renderSection(ok, 'ana')
  expect(await screen.findByRole('button', { name: 'Importing… 100 of 250' })).toBeDisabled()
  act(() => refuse())
  await waitFor(() => expect(note()).toContain('100 of 250 rows were saved. Look'))
})

it('imports, and says what stopped, in a browser that keeps nothing and has no locks', async () => {
  locks.uninstall()
  const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  const { container } = renderSection(
    answers(ok, () => Promise.reject(refusal())),
    'ana',
  )
  await chooseFile(container, csvOf(250))
  confirm()
  expect(await screen.findByRole('alert')).toHaveTextContent('Imported 100 of 250 transactions')
  refuse.mockRestore()
})

it('sends the request that got no answer again with its own key when the rest is confirmed', async () => {
  const { container, createTransactions } = renderSection(
    answers(ok, () => Promise.reject(new TypeError('Failed to fetch'))),
    'ana',
  )
  await chooseFile(container, csvOf(250))
  confirm()
  await screen.findByRole('alert')
  confirm()
  await waitFor(() => expect(createTransactions).toHaveBeenCalledTimes(4))
  const calls = vi.mocked(createTransactions).mock.calls as unknown as [NewTransaction[], string][]
  const [saved, lost, again, last] = calls
  expect(again).toEqual(lost)
  expect(new Set([saved![1], lost![1], last![1]]).size).toBe(3)
  await settled()
})
