import { describe, expect, it } from 'vitest'
import { installFakeLocks } from '#src/testing/fakeLocks.ts'
import { importNoteKey, isImporting, parseImportNotes, type ImportNote } from './importNote'
import { aboutNote } from './importNoteWords'

const wordsOf = (note: ImportNote): string => aboutNote(note, null).words

const note = (over: Partial<ImportNote> = {}): ImportNote => ({
  total: 1450,
  saved: 1200,
  savedLine: 1207,
  maybe: 1200,
  maybeLine: 1207,
  skipped: 0,
  sizes: [1450],
  firsts: [10],
  before: 11,
  next: 12,
  upTo: 11,
  last: 13,
  earlier: false,
  ...over,
})

describe('parseImportNotes', () => {
  it('reads what was kept', () => {
    expect(parseImportNotes(JSON.stringify([note()]))).toEqual([note()])
  })

  it.each([
    ['nothing', null],
    ['what is not JSON', '{'],
    ['null', 'null'],
    ['a list of null', '[null]'],
    ['a note alone', JSON.stringify(note())],
    ['one that does not say if it is earlier', JSON.stringify([{ ...note(), earlier: undefined }])],
    ['one without marks of first rows', JSON.stringify([{ ...note(), firsts: undefined }])],
    ['a missing count', JSON.stringify([{ total: 3, saved: 1 }])],
    ['a count that is no whole number', JSON.stringify([note({ saved: 1.5 })])],
    ['a negative count', JSON.stringify([note({ saved: -1 })])],
    ['more saved than there are', JSON.stringify([note({ saved: 1500, maybe: 1500 })])],
    ['more saved than may be', JSON.stringify([note({ maybe: 1100 })])],
    ['no row saved or in doubt', JSON.stringify([note({ saved: 0, maybe: 0 })])],
  ])('is no note for %s', (_, raw) => {
    expect(parseImportNotes(raw)).toEqual([])
  })
})

it('takes only the lock of this person’s own import for one', async () => {
  const locks = installFakeLocks()
  locks.holdElsewhere(importNoteKey('u8'))
  expect(await isImporting(importNoteKey('u7'))).toBe(false)
  expect(await isImporting(importNoteKey('u8'))).toBe(true)
  locks.uninstall()
})

it('keeps a note for each person, and one for nobody in the demo', () => {
  expect(importNoteKey('u7')).not.toBe(importNoteKey('u8'))
  expect(importNoteKey(undefined)).toBe('expense:import-part-done')
})

describe('aboutNote, with no file chosen', () => {
  it('groups the thousands of a count and not of a line', () => {
    expect(wordsOf(note())).toContain('1,200 of 1,450 rows were saved.')
    expect(wordsOf(note())).toContain('delete lines 2 to 1207 of the file with 1,450 rows first.')
  })

  it('names one line alone', () => {
    expect(wordsOf(note({ saved: 1, savedLine: 2, maybe: 1, maybeLine: 2 }))).toContain('delete line 2 of the')
  })

  it('says "its" of a file that was one request', () => {
    const one = { savedLine: 0, saved: 0 }
    expect(wordsOf(note({ ...one, total: 7, maybe: 7, maybeLine: 9 }))).toBe(
      'Your last import stopped part way: its 7 rows may have been saved. Look in Transactions before you import the file again, or those rows may be there twice. They end at line 9 of the file with 7 rows.',
    )
  })

  it('speaks of one row as one', () => {
    expect(wordsOf(note({ saved: 0, savedLine: 0, total: 1, maybe: 1, maybeLine: 2 }))).toBe(
      'Your last import stopped part way: its 1 row may have been saved. Look in Transactions before you import the file again, or that row may be there twice. It is at line 2 of the file with 1 row.',
    )
    expect(wordsOf(note({ total: 101, saved: 100, savedLine: 101, maybe: 101, maybeLine: 102 }))).toBe(
      'Your last import stopped part way: 100 of 101 rows were saved, and the last one may have been saved too. Look in Transactions before you import the file again, or those rows will be there twice. The first 100 end at line 101 of the file with 101 rows, the last one is at line 102.',
    )
  })

  it('says how many of the lines were not saved because they could not be read', () => {
    expect(wordsOf(note({ skipped: 6 }))).toMatch(/first\. 6 of those lines could not be read and were not saved\.$/)
    expect(wordsOf(note({ skipped: 1, maybe: 1300, maybeLine: 1308 }))).toMatch(
      /at line 1308\. 1 of the lines up to there could not be read and was not saved\.$/,
    )
  })
})
