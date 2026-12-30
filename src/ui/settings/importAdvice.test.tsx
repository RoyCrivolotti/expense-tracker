/** A person who does what the note says, whatever stops the import and however often: every row once, and none lost. */
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { installFakeLocks } from '#src/testing/fakeLocks.ts'
import { chooseFile, csvOf, renderSection } from '#src/testing/importKit.tsx'

type Turn = 'ok' | 'refused' | 'lost' | 'lost, saved'

let locks: ReturnType<typeof installFakeLocks>
let ledger: string[]
beforeEach(() => {
  localStorage.clear()
  locks = installFakeLocks()
  ledger = []
})
afterEach(() => {
  cleanup()
  locks.uninstall()
})

const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
const notes = () => screen.queryAllByText(/import stopped part way/).map((one) => one.textContent ?? '')
const without = (
  file: string,
  to: number,
): string =>
  file
    .split('\n')
    .filter((_, i) => i === 0 || i + 1 > to)
    .join('\n')

/** Answers each request with the next of `turns`, and refuses none after them. */
const serve = (turns: Turn[]) => {
  let at = 0
  return (inputs: NewTransaction[]): Promise<void> => {
    const turn = turns[at++] ?? 'ok'
    if (turn === 'ok' || turn === 'lost, saved') ledger.push(...inputs.map((row) => row.description))
    if (turn === 'refused') return Promise.reject(new ApiError('Row 1: no', 400))
    return turn === 'ok' ? Promise.resolve() : Promise.reject(new TypeError('Failed to fetch'))
  }
}

/** Opens the section as after a reload and chooses `file`: what the notes say beside it. */
async function open(
  file: string,
  turns: Turn[] = [],
): Promise<string[]> {
  cleanup()
  const { container } = renderSection(serve(turns), 'ana')
  await chooseFile(container, file)
  await settled()
  return notes()
}

async function confirm(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }))
  while (screen.queryByText(/^Importing…/)) await settled()
  await settled()
}

async function importing(
  file: string,
  turns: Turn[] = [],
): Promise<string[]> {
  const said = await open(file, turns)
  await confirm()
  return said
}

const withoutRow = (
  file: string,
  row: number,
): string => file.replace(new RegExp(`\\n[^\\n]*Import ${row},[^\\n]*`), '')

/** What is left of a file once each row of it has been looked for in the ledger. */
const withoutSaved = (file: string): string =>
  file
    .split('\n')
    .filter((line) => !ledger.includes(line.split(',')[3]!))
    .join('\n')

/** The file after doing what `note` says: looking in the ledger for rows in doubt, and deleting the lines of those there. */
function advised(
  note: string,
  file: string,
): string {
  if (!note.includes(' at line ') && !note.includes('delete line')) return withoutSaved(file)
  const known = /delete lines? (?:2 to )?(\d+) of the file/.exec(note)
  if (known) return without(file, Number(known[1]))
  const named = (line: number) => file.split('\n')[line - 1]!.split(',')[3]!
  const [first, second] = [...note.matchAll(/at line (\d+)/g)].map((match) => Number(match[1]))
  const last = second ?? first!
  if (ledger.includes(named(last))) return without(file, last)
  return second === undefined ? file : without(file, first!)
}

const parsedNames = (file: string): { line: number; name: string }[] =>
  file.split('\n').flatMap((text, i) => {
    const [, , , name = '', category] = text.split(',')
    return i === 0 || category === 'No such category' ? [] : [{ line: i + 1, name }]
  })

const readable = (
  n: number,
  unreadable: number[] = [],
): string[] => Array.from({ length: n }, (_, i) => i + 1).flatMap((i) => (unreadable.includes(i) ? [] : `Import ${i}`))
const inOrder = (names: string[]) => [...names].sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)))

it('has no lines to delete from the file they were deleted from, also after that file is refused at once', async () => {
  await importing(csvOf(450), ['ok', 'ok', 'refused'])
  const [note] = await open(csvOf(450))
  expect(note).toContain('delete lines 2 to 201 of the file with 450 rows')

  const rest = advised(note!, csvOf(450))
  const safe =
    'Your last import stopped part way: 200 of 450 rows were saved. The file you chose has none of those rows, so you can import it.'
  expect(await importing(rest, ['refused'])).toEqual([safe])
  expect(await importing(rest)).toEqual([safe])
  expect(ledger).toEqual(readable(450))
  expect(await open(csvOf(450))).toEqual([])
})

it('counts the lines of the file, not its rows, when a note goes on over several', async () => {
  const file = csvOf(450).replace(/(Import (?:1|200),.*),(?=\n)/g, '$1,"with Ana\nand Luis\nand Eva"')
  await importing(file, ['ok', 'ok', 'refused'])
  const [note] = await open(file)
  expect(note).toContain('200 of 450 rows were saved')
  expect(note).toContain('delete lines 2 to 205 of the file with 450 rows')
  expect((await importing(advised(note!, file)))[0]).toContain('none of those rows')
  expect(ledger).toEqual(readable(450))
})

it('is right for the whole file too, once its rest has been imported in part', async () => {
  await importing(csvOf(450), ['ok', 'ok', 'refused'])
  await importing(without(csvOf(450), 201), ['ok', 'refused'])
  expect((await open(csvOf(450)))[0]).toContain('300 of 450 rows were saved')
  expect((await open(csvOf(450)))[0]).toContain('delete lines 2 to 301 of the file with 450 rows')
  expect((await open(without(csvOf(450), 201)))[0]).toContain('delete lines 2 to 101 of the file with 250 rows')
  expect((await open(without(csvOf(450), 301)))[0]).toContain('none of those rows')
})

it('is right for the whole file when no row of its rest is known to be saved, and some may be', async () => {
  await importing(csvOf(450), ['ok', 'ok', 'refused'])
  await importing(without(csvOf(450), 201), ['lost'])
  expect((await open(csvOf(450)))[0]).toContain('200 of 450 rows were saved, and the next 100 may have been saved too')
})

it('knows every version of the file the import was tried from', async () => {
  await importing(csvOf(450), ['ok', 'refused'])
  await importing(without(csvOf(450), 101), ['ok', 'refused'])
  await importing(without(csvOf(450), 201), ['ok', 'refused'])
  for (const [gone, line] of [
    [1, 301],
    [101, 201],
    [201, 101],
  ] as const) {
    expect((await open(without(csvOf(450), gone)))[0]).toContain(`delete lines 2 to ${line} of the file with`)
  }
})

it('does not go back when the whole file is imported again and stops sooner', async () => {
  await importing(csvOf(450), ['ok', 'ok', 'refused'])
  await importing(csvOf(450), ['ok', 'refused'])
  expect((await open(csvOf(450)))[0]).toContain('200 of 450 rows were saved')
})

describe('another file', () => {
  it.each([
    ['smaller', 3],
    ['the size of the rest', 250],
    ['one row more than the rest', 251],
    ['one row less than the file', 449],
  ])('%s, imported to the end leaves the note, which is then of an earlier import', async (_, size) => {
    await importing(csvOf(450), ['ok', 'ok', 'refused'])
    await importing(csvOf(size))
    expect(await open(csvOf(450))).toEqual([expect.stringMatching(/^An earlier import .* 200 of 450 rows were saved/)])
  })

  it.each([450, 250])(
    'of the same size as the file or its rest (%i rows) is another one all the same',
    async (size) => {
      await importing(csvOf(450), ['ok', 'ok', 'refused'])
      await importing(csvOf(size).replaceAll('Import ', 'Other '))
      expect(await open(csvOf(450))).toEqual([
        expect.stringMatching(/^An earlier import .* 200 of 450 rows were saved/),
      ])
    },
  )

  it('that stops too has a note of its own, and each goes by itself', async () => {
    await importing(csvOf(450), ['ok', 'ok', 'refused'])
    await importing(csvOf(330), ['ok', 'lost'])
    const said = await open(csvOf(5))
    expect(said).toEqual([
      expect.stringMatching(/^Your last import .* 100 of 330 rows were saved, and the next 100 may/),
      expect.stringMatching(/^An earlier import .* 200 of 450 rows were saved/),
    ])
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!)
    await settled()
    expect(notes()).toEqual([said[1]])
  })

  it('refused at once leaves everything as it was', async () => {
    await importing(csvOf(450), ['ok', 'ok', 'refused'])
    await importing(csvOf(330), ['refused'])
    expect((await open(csvOf(5)))[0]).toMatch(/^Your last import .* 200 of 450/)
  })
})

it('names no lines once another file has been imported, which may have had the rest', async () => {
  await importing(csvOf(450), ['ok', 'ok', 'refused'])
  await importing(csvOf(3).replaceAll('Import ', 'Other '))
  const earlier =
    'An earlier import stopped part way: 200 of 450 rows were saved. You have imported another file since. Look in Transactions before you import any more of the file with 450 rows, or rows may be there twice.'
  for (const file of [csvOf(5), csvOf(450), without(csvOf(450), 201)]) expect(await open(file)).toEqual([earlier])
  // The rest of it ends the matter all the same.
  await confirm()
  expect(await open(csvOf(450))).toEqual([])
})

describe('a file it cannot be certain of', () => {
  const unclear =
    'Your last import stopped part way: 200 of 450 rows were saved. It is not clear whether the file you chose has any of those rows. Look in Transactions before you import it, or those rows may be there twice.'
  const lines = (
    file: string,
    keep: (line: number) => boolean,
  ): string =>
    file
      .split('\n')
      .filter((_, i) => i === 0 || keep(i + 1))
      .join('\n')

  it.each([
    ['another', csvOf(5).replaceAll('Import ', 'Other ')],
    ['the rest with the right number of lines deleted, one too low', lines(csvOf(450), (n) => n === 2 || n > 202)],
    ['the rest with one line too few deleted', without(csvOf(450), 200)],
    ['a part of the rest', lines(csvOf(450), (n) => n > 201 && n < 300)],
    ['one that starts near its end and goes on after it', lines(csvOf(480), (n) => n > 441)],
  ])('%s: says so, and names no lines', async (_, file) => {
    await importing(csvOf(450), ['ok', 'ok', 'refused'])
    expect(await open(file)).toEqual([unclear])
  })

  it('looks for the first row of every version of the file', async () => {
    await importing(csvOf(450), ['ok', 'refused'])
    await importing(without(csvOf(450), 101), ['ok', 'refused'])
    const tooLow = lines(csvOf(450), (n) => n === 2 || n > 202)
    expect((await open(tooLow))[0]).toContain('It is not clear')
  })

  it('counts nothing from a file that was changed and has more saved rows than the last one tried', async () => {
    await importing(csvOf(450), ['ok', 'refused'])
    await importing(without(csvOf(450), 101), ['ok', 'refused'])
    expect((await open(withoutRow(csvOf(450), 400)))[0]).toContain('It is not clear')
  })

  it.each([
    ['the first', (rest: string) => withoutRow(rest, 201)],
    ['the last', (rest: string) => withoutRow(rest, 300)],
    ['one in the middle', (rest: string) => withoutRow(rest, 250)],
    [
      'the first and the last changed, and none',
      (rest: string) => rest.replace(/(Import (?:201|300),.*expense),\d+/g, '$1,7'),
    ],
  ])('with rows in doubt, %s of them taken out', async (_, change) => {
    await importing(csvOf(450), ['ok', 'ok', 'lost'])
    expect((await open(change(without(csvOf(450), 201))))[0]).toContain('It is not clear')
  })

  it('with rows in doubt, in a file with more rows that can be read', async () => {
    await importing(csvOf(253, [4, 90, 150]), ['ok', 'lost'])
    expect((await open(csvOf(253)))[0]).toContain('It is not clear')
  })

  it('says the same as without a file when the one chosen has no rows', async () => {
    await importing(csvOf(450), ['ok', 'ok', 'refused'])
    expect((await open(csvOf(0)))[0]).toContain('delete lines 2 to 201 of the file with 450 rows')
  })

  it('says it of one row', async () => {
    await importing(csvOf(1), ['lost'])
    expect(await open(csvOf(3).replaceAll('Import ', 'Other '))).toEqual([
      'Your last import stopped part way: its 1 row may have been saved. It is not clear whether the file you chose has that row. Look in Transactions before you import it, or that row may be there twice.',
    ])
  })

  it('says so where one row too few was deleted and the next one is just like it', async () => {
    const twins = csvOf(450).replace('Import 201,', 'Import 200,').replace('expense,300,', 'expense,299,')
    await importing(twins, ['ok', 'ok', 'refused'])
    expect((await open(without(twins, 201)))[0]).toContain('none of those rows')
    expect(await open(without(twins, 200))).toEqual([unclear])
  })
})

describe('the file, when something in it was put right', () => {
  const stopped = () => importing(csvOf(450), ['ok', 'ok', 'refused'])

  it.each([
    ['the first row', 201],
    ['the last row', 450],
  ])('is known when %s was', async (_, row) => {
    await stopped()
    const rest = without(csvOf(450), 201).replace(`Import ${row},`, `Import ${row} again,`)
    expect((await importing(rest))[0]).toContain('none of those rows')
    expect(await open(csvOf(450))).toEqual([])
  })

  it.each([201, 450])('is known whole too, with row %i changed', async (row) => {
    await stopped()
    const changed = csvOf(450).replace(`Import ${row},`, `Import ${row} again,`)
    await importing(changed, ['ok', 'refused'])
    expect(await open(changed)).toEqual([expect.stringContaining('200 of 450 rows were saved')])
  })

  it('is known with rows in doubt at its start, the first of them changed', async () => {
    await importing(csvOf(450), ['ok', 'ok', 'lost'])
    const rest = without(csvOf(450), 201).replace('Import 201,', 'Import 201 again,')
    expect((await open(rest))[0]).toContain('the first 100 of 250 rows may have been saved')
  })

  it('is known with the rows that could not be read, kept and put right', async () => {
    const unreadable = [4, 90, 240]
    await importing(csvOf(253, unreadable), ['ok', 'refused'])
    const lines = csvOf(253).split('\n')
    const kept = [lines[0], lines[4], lines[90], ...lines.slice(103)].join('\n')
    // Row 240 can be read now as well, so there are more rows than were left.
    expect((await importing(kept))[0]).toContain('none of those rows')
    expect(inOrder(ledger)).toEqual(readable(253))
    expect(await open(csvOf(253))).toEqual([])
  })

  it('is known whole when its unreadable rows can be read, with the lines of the others', async () => {
    await importing(csvOf(253, [4, 90, 240]), ['ok', 'refused'])
    expect((await open(csvOf(253)))[0]).toMatch(
      /100 of 253 rows were saved\..* delete lines 2 to 103 of the file with 253 rows first\. 2 of those lines could not be read and were not saved\.$/,
    )
  })

  it.each([
    ['the row that was refused taken out', (rest: string) => withoutRow(rest, 201)],
    ['a later row taken out', (rest: string) => withoutRow(rest, 230)],
    ['a row put at its end', (rest: string) => `${rest}\n${csvOf(451).split('\n').at(-1)}`],
  ])('is known with %s, and the note goes when it has been imported', async (_, change) => {
    await stopped()
    expect((await importing(change(without(csvOf(450), 201))))[0]).toContain('none of those rows')
    expect(await open(csvOf(450))).toEqual([])
  })

  it('is known with its first rows in doubt and a later one taken out', async () => {
    await importing(csvOf(450), ['lost'])
    expect((await open(withoutRow(csvOf(450), 400)))[0]).toContain('They end at line 101 of the file with 449 rows')
  })

  it('is known with rows in doubt and a later one taken out', async () => {
    await importing(csvOf(450), ['ok', 'ok', 'lost'])
    const shorter = withoutRow(csvOf(450), 400)
    expect((await open(without(shorter, 201)))[0]).toContain('They end at line 101 of the file with 249 rows')
    expect((await open(without(shorter, 301)))[0]).toContain('none of those rows')
  })

  it('is not taken for the rest when a line too few was deleted, whose row is saved', async () => {
    await importing(csvOf(253, [4, 90]), ['ok', 'refused'])
    expect((await open(without(csvOf(253, [4, 90]), 102)))[0]).toContain('Look in Transactions')
  })
})

describe('following the note to the end', () => {
  /** The same numbers on every run. */
  const numbers = (seed: number) => {
    let at = seed
    return (below: number): number => {
      at = (Math.imul(at, 1103515245) + 12345) & 0x7fffffff
      return (at >>> 8) % below
    }
  }

  it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))('saves every row once, way %i', async (seed) => {
    const pick = numbers(seed * 7919)
    const size = [5, 99, 100, 101, 199, 200, 201, 250, 333, 420][pick(10)]!
    const unreadable = Array.from({ length: pick(4) }, () => pick(size) + 1)
    const file = csvOf(size, unreadable)
    // The files the person has: the one they started with, and each they made by deleting lines.
    const files = [file]
    let finished = false
    for (let round = 0; round < 30 && !finished; round++) {
      let chosen = files[pick(files.length)]!
      const about = (await open(chosen)).find((note) => note.includes('Look in Transactions'))
      if (about) {
        chosen = advised(about, chosen)
        files.push(chosen)
        expect((await open(chosen)).filter((note) => /delete line/.test(note))).toEqual([])
      }
      const turns = Array.from({ length: round < 8 ? pick(4) : 9 }, (): Turn => 'ok')
      if (round < 8) turns.push((['refused', 'lost', 'lost, saved'] as const)[pick(3)]!)
      const rows = Number(/^(\d+) rows? ready/.exec(screen.getByText(/rows? ready/).textContent ?? '')![1])
      if (rows === 0) break
      await importing(chosen, turns)
      finished = screen.queryAllByText(/^Imported [a-z ]*\d+ transactions?/).length > 0
      if (pick(3) === 0) await importing(csvOf(1 + pick(4)).replaceAll('Import ', 'Other '), ['ok'])
    }
    const ours = ledger.filter((name) => name.startsWith('Import'))
    expect(inOrder(ours)).toEqual(readable(size, unreadable))
  })

  /** What the note says of `file`, held against the ledger: the rows it calls saved are, and no others. */
  const claims = (
    note: string,
    file: string,
  ): void => {
    const names = (from: number): string[] =>
      parsedNames(file)
        .filter(({ line }) => line > from)
        .map(({ name }) => name)
    const known = /delete lines? (?:2 to )?(\d+) of the file/.exec(note)
    if (known) expect(names(Number(known[1])).filter((name) => ledger.includes(name))).toEqual([])
    if (note.includes('none of those rows')) expect(names(1).filter((name) => ledger.includes(name))).toEqual([])
  }

  it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))(
    'is never wrong of a file that was changed in between, way %i',
    async (seed) => {
      const pick = numbers(seed * 104729)
      const size = [5, 101, 200, 250, 333, 420][pick(6)]!
      let unreadable = Array.from({ length: pick(6) }, () => pick(size) + 1)
      const gone = new Set<string>()
      const files = [csvOf(size)]
      const as = (file: string): string =>
        unreadable.reduce((text, i) => text.replace(new RegExp(`(Import ${i}),([^,]*),`), '$1,No such category,'), file)
      for (let round = 0; round < 12; round++) {
        if (round > 0 && pick(3) === 0) unreadable = []
        const chosen = pick(3) === 0 ? files[pick(files.length)]! : files.at(-1)!
        const said = await open(as(chosen))
        const about = said.find((note) => !note.startsWith('An earlier'))
        if (about) claims(about, as(chosen))
        // Whatever was said, this person makes sure, and changes a row now and then.
        let next = withoutSaved(chosen)
        const row = pick(size) + 1
        if (pick(3) === 0) next = next.replace(new RegExp(`(Import ${row},.*expense),\\d+`), '$1,7')
        if (pick(4) === 0 && next.includes(`Import ${row},`)) {
          gone.add(`Import ${row}`)
          next = withoutRow(next, row)
        }
        files.push(next)
        if (parsedNames(as(next)).length === 0) continue
        const turns = Array.from({ length: pick(4) }, (): Turn => 'ok')
        if (round < 9) turns.push((['refused', 'lost', 'lost, saved'] as const)[pick(3)]!)
        for (const note of await open(as(next))) claims(note, as(next))
        await importing(as(next), turns)
      }
      expect(new Set(ledger).size).toBe(ledger.length)
      expect(inOrder([...new Set([...ledger, ...gone])])).toEqual(
        readable(
          size,
          unreadable.filter((i) => !ledger.includes(`Import ${i}`)),
        ),
      )
    },
  )
})
