/**
 * The key of a request, stored with each row it saved as `<key>:<content>:<n>`: the page's key, a hash of what the
 * request asked to save, and the row's place in it. The rows of a key are found by range within one owner, so nobody
 * learns of or touches another person's, and the hash tells another sending of the request from another request.
 */
import { SAVED_DIFFERENTLY, REQUEST_KEY_HEADER, readRequestKey } from '#src/domain/data/requestKey.ts'
import { SavedDifferentlyError } from '#src/domain/data/savedRequest.ts'
import type { InstallmentPlan, Transaction } from '#src/domain/types.ts'
import { guardSql } from './batchGuard'
import { HttpError, json } from './http'
import { mapAppError } from './mapAppError'

type KeyedTable = 'transactions' | 'installment_plans'

/** The rows a key saved, in the order they were sent, and whether by a request with the same content. */
export interface SavedRows {
  ids: number[]
  same: boolean
}

/** `;` is the character after `:`, so the range is every text that starts with `<key>:`. A key holds neither. */
export const OF_KEY = 'owner = ? AND request_key >= ? AND request_key < ?'
export const ofKey = (
  owner: string,
  key: string,
): string[] => [owner, `${key}:`, `${key};`]

/** The first 128 bits of the SHA-256 of `asked`, in hex. */
async function contentHash(asked: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(asked))
  return Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What the rows of one request are stored under, without the row's place. */
export async function storedKeyOf(
  key: string,
  asked: string,
): Promise<string> {
  return `${key}:${await contentHash(asked)}`
}

const lacksColumn = (error: unknown) => error instanceof Error && /no such column: request_key/i.test(error.message)

/** Null when the key has saved nothing, and `unsupported` on a database without migration 0056. */
export async function findSaved(
  db: D1Database,
  table: KeyedTable,
  owner: string,
  key: string,
  stored: string,
): Promise<SavedRows | null | 'unsupported'> {
  try {
    const { results } = await db
      .prepare(`SELECT id, request_key FROM ${table} WHERE ${OF_KEY} ORDER BY id`)
      .bind(...ofKey(owner, key))
      .all<{ id: number; request_key: string }>()
    if (results.length === 0) return null
    return { ids: results.map((row) => row.id), same: results[0]!.request_key.startsWith(`${stored}:`) }
  } catch (error) {
    if (!lacksColumn(error)) throw error
    console.warn('request keys are ignored: migration 0056_request_key is not applied to this database')
    return 'unsupported'
  }
}

/** First in the batch that saves: undoes it when the key has saved anything, so two sendings at once save one of them. */
export function keyUnusedGuard(
  db: D1Database,
  table: KeyedTable,
  owner: string,
  key: string,
): D1PreparedStatement {
  return db.prepare(guardSql(`NOT EXISTS (SELECT 1 FROM ${table} WHERE ${OF_KEY})`)).bind(...ofKey(owner, key))
}

/**
 * Answers with what the key saved, or saves it. Whatever stops the save, the key is looked up again before that is
 * passed on: another sending of it may have been saved in between, and its own rows can be the reason for the refusal
 * (a month they filled), which would tell the page that nothing was saved. It is also the answer when the save was made
 * and the database's own answer was lost.
 */
export async function saveOnce<T extends Transaction[] | InstallmentPlan>(steps: {
  find: () => Promise<SavedRows | null | 'unsupported'>
  read: (ids: number[]) => Promise<T>
  save: () => Promise<T>
  saveWithoutKey: () => Promise<T>
}): Promise<T> {
  const before = await steps.find()
  if (before === 'unsupported') return steps.saveWithoutKey()
  if (before) return answerSaved(before, steps.read)
  try {
    return await steps.save()
  } catch (error) {
    const meanwhile = await steps.find()
    if (meanwhile === null || meanwhile === 'unsupported') throw error
    return answerSaved(meanwhile, steps.read)
  }
}

/** What the key saved, or a refusal that carries it when this request asked for something else. */
export async function answerSaved<T extends Transaction[] | InstallmentPlan>(
  found: SavedRows,
  read: (ids: number[]) => Promise<T>,
): Promise<T> {
  const saved = await read(found.ids)
  if (!found.same) throw new SavedDifferentlyError(saved)
  return saved
}

/** The key a request carries, or a 400 for one that is not a key. */
export function requestKeyOf(request: Request): string | undefined {
  const key = readRequestKey(request.headers)
  if (key === null) throw new HttpError(400, `Invalid ${REQUEST_KEY_HEADER}`)
  return key
}

/** What a route answers when creating failed: a 409 with what the key saved, or the error's own response. */
export function refusedCreate(error: unknown): Response {
  if (error instanceof SavedDifferentlyError)
    return json({ error: error.message, code: SAVED_DIFFERENTLY, saved: error.saved }, 409)
  return mapAppError(error)
}
