import { describe, expect, it, vi } from 'vitest'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { ApiError } from '#src/data/apiClient.ts'
import { IMPORT_CHUNK, ImportStopped, importInChunks } from './importInChunks'

const rows = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1)

describe('importInChunks', () => {
  it('sends nothing for no rows, and the rows in order in requests of at most a hundred', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    await importInChunks([], send)
    expect(send).not.toHaveBeenCalled()
    await importInChunks(rows(250), send)
    expect(send.mock.calls.map(([chunk]) => (chunk as number[]).length)).toEqual([100, 100, 50])
    expect(send.mock.calls.flatMap(([chunk]) => chunk as number[])).toEqual(rows(250))
    expect(IMPORT_CHUNK).toBe(100)
  })

  it('is one request for a hundred rows or fewer, as an import always was', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    await importInChunks(rows(100), send)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('waits for each request before the next, and says before and after each how many rows are saved and how many may be', async () => {
    const order: string[] = []
    const send = vi.fn(async (chunk: number[]) => {
      order.push(`start ${chunk[0]}`)
      await Promise.resolve()
      order.push(`end ${chunk[0]}`)
    })
    const reached: string[] = []
    await importInChunks(rows(250), send, { onReach: ({ saved, maybe }) => reached.push(`${saved}-${maybe}`) })
    expect(order).toEqual(['start 1', 'end 1', 'start 101', 'end 101', 'start 201', 'end 201'])
    expect(reached).toEqual(['0-100', '100-100', '100-200', '200-200', '200-250', '250-250'])
  })

  it.each([
    [
      1,
      new TypeError('Failed to fetch'),
      'The transaction may or may not have been saved (Failed to fetch). Confirm again: it will not be added twice.',
    ],
    [
      101,
      new TypeError('Failed to fetch'),
      'Imported 100 of 101 transactions. The last one may or may not have been saved (Failed to fetch). Confirm again: it will not be added twice.',
    ],
    [
      101,
      new ApiError('Row 1: Unknown category', 400),
      'Imported 100 of 101 transactions. The last one was refused and not saved: Row 101: Unknown category. It is still here: fix the cause and confirm again.',
    ],
  ])('speaks of one row as one, of %i', async (n, failure, message) => {
    const send = (chunk: number[]) => (chunk.length === 1 ? Promise.reject(failure) : Promise.resolve())
    await expect(importInChunks(rows(n), send)).rejects.toThrow(message)
  })

  it('lets the first request fail as the error it was, since nothing was saved before it', async () => {
    const failure = new ApiError('Row 7: Unknown category', 400)
    const send = vi.fn().mockRejectedValue(failure)
    await expect(importInChunks(rows(250), send)).rejects.toBe(failure)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('stops a later request with how many rows are saved, and sends nothing after it', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ApiError('Something went wrong on our side', 500))
    const stopped = await importInChunks(rows(250), send).catch((error: unknown) => error)
    expect(stopped).toBeInstanceOf(ImportStopped)
    expect((stopped as ImportStopped).imported).toBe(100)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('says that a request the server answered with an error may have been saved, and that confirming again adds nothing twice', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ApiError('Something went wrong on our side', 500))
    const stopped = (await importInChunks(rows(250), send).catch((error: unknown) => error)) as ImportStopped
    expect(stopped.maybe).toBe(200)
    expect(stopped.message).toContain('Imported 100 of 250 transactions.')
    expect(stopped.message).toContain('may or may not have been saved')
    expect(stopped.message).toContain('Something went wrong on our side')
    expect(stopped.message).toContain('150 left')
    expect(stopped.message).toContain('none will be added twice')
  })

  it('says the same of a request that never got an answer', async () => {
    const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const stopped = (await importInChunks(rows(150), send).catch((error: unknown) => error)) as ImportStopped
    expect(stopped.maybe).toBe(150)
    expect(stopped.message).toContain('Failed to fetch')
    expect(stopped.message).toContain('50 left')
  })

  it('says that a refused request saved nothing, and names its row by its place in the whole import', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ApiError('Row 30: Unknown category', 400))
    const stopped = (await importInChunks(rows(250), send).catch((error: unknown) => error)) as ImportStopped
    expect(stopped.maybe).toBe(100)
    expect(stopped.message).toContain('were refused and not saved: Row 130: Unknown category')
    expect(stopped.message).toContain('The 150 left are still here')
    expect(stopped.message).not.toContain('twice')
  })

  it('renames every row a message names, and no number that is not one', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ApiError('Row 1: bad, and Row 2: worse, 12 in all', 400))
    const stopped = (await importInChunks(rows(250), send).catch((error: unknown) => error)) as ImportStopped
    expect(stopped.message).toContain('Row 201: bad, and Row 202: worse, 12 in all')
  })

  it('keeps the error that stopped it as the cause', async () => {
    const failure = new ApiError('nope', 503)
    const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure)
    const stopped = (await importInChunks(rows(150), send).catch((error: unknown) => error)) as ImportStopped
    expect(stopped.cause).toBe(failure)
  })

  it('stops when the first request gets no answer, since its rows may be saved', async () => {
    const send = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const stopped = (await importInChunks(rows(250), send).catch((error: unknown) => error)) as ImportStopped
    expect(stopped).toMatchObject({ imported: 0, maybe: 100 })
    expect(stopped.message).toBe(
      'The first 100 of 250 transactions may or may not have been saved (Failed to fetch). Confirm again: they will not be added twice.',
    )
  })

  it('goes on from where an import stopped, and counts from the start of the file', async () => {
    const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('Row 3: bad', 400))
    const from = { saved: 130, maybe: 130 }
    const stopped = (await importInChunks(rows(260), send, { from }).catch((e: unknown) => e)) as ImportStopped
    expect(send.mock.calls.map(([chunk]) => (chunk as number[])[0])).toEqual([131, 231])
    expect(stopped).toMatchObject({ imported: 230, maybe: 230 })
    expect(stopped.message).toContain('Imported 230 of 260 transactions. The next 30 were refused')
    expect(stopped.message).toContain('Row 233: bad')
  })

  it('keeps rows in doubt when they are sent again and refused, with or without rows saved before them', async () => {
    const refusal = new ApiError('Row 3: bad', 400)
    const again = (from: { saved: number; maybe: number }) =>
      importInChunks(rows(260), vi.fn().mockRejectedValue(refusal), { from }).catch((e: unknown) => e)
    const later = (await again({ saved: 100, maybe: 200 })) as ImportStopped
    expect(later).toMatchObject({ imported: 100, maybe: 200 })
    expect(later.message).toContain('The next 100 may or may not have been saved (Row 103: bad)')
    expect(await again({ saved: 0, maybe: 100 })).toMatchObject({ name: 'ImportStopped', imported: 0, maybe: 100 })
  })

  it('gives each request a key of its own, and starts again with the one that stopped it', async () => {
    const keys: string[] = []
    let answer = true
    const send = (
      _: number[],
      key: string,
    ) => {
      keys.push(key)
      return answer ? Promise.resolve() : Promise.reject(new TypeError('Failed to fetch'))
    }
    const from = await importInChunks(rows(250), send, {
      onReach: ({ saved }) => (answer = saved === 0),
    }).catch((error: unknown) => error as ImportStopped)
    expect(from).toMatchObject({ imported: 100, maybe: 200, key: keys[1] })
    answer = true
    const { imported: saved, maybe, key } = from as ImportStopped
    await importInChunks(rows(250), send, { from: { saved, maybe, key } })
    expect(keys).toEqual([keys[0], keys[1], keys[1], keys[3]])
    expect(new Set(keys).size).toBe(3)
  })

  it('gives the reason under a request that nothing answered, and says what is left', async () => {
    const lost = new MaybeSavedError(new TypeError('Failed to fetch'))
    const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(lost)
    await expect(importInChunks(rows(250), send)).rejects.toThrow(
      'Imported 100 of 250 transactions. The next 100 may or may not have been saved (Failed to fetch). Confirm again for the 150 left: none will be added twice.',
    )
  })

  it('does not end a reason that is a sentence with two full stops', async () => {
    const send = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('It is full.', 409))
    await expect(importInChunks(rows(150), send)).rejects.toThrow('not saved: It is full. The 50 left')
  })
})
