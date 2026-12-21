// @vitest-environment node
// The operator's command that removes a person, against a database built from the real migrations. Wrangler is played by
// a function that runs the statements it is handed and keeps a bucket, so no test needs Cloudflare. Everyone is made up.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { everything, rowsNamed, seedPerson, seedSubscription } from '#functions/_shared/testing/peopleKit.ts'
import { photoBucket, seedLedgerOf, type PhotoBucket } from '#functions/_shared/testing/peopleLedger.ts'
import { migratedDatabase } from '#src/testing/sqliteD1.ts'
import { main } from './remove-user'

const DB = 'some-db'
const PHOTOS = '--receipts some-photos'
const OPERATOR = { id: 2, legacyOwner: 'owner@example.com', free: 'founding' }
const ANA = { id: 3, legacyOwner: 'ana@example.com', email: 'ana@example.com', free: 'founding' }

let sqlite: DatabaseSync
let photos: PhotoBucket
/** The commands wrangler was asked for that change something, and everything printed. */
let writes: string[]
let said: string
/** Runs just before a write reaches the database: something else getting there first. */
let beforeWrite: () => void
/** Whether deleting this photo fails. */
let failPhoto: (key: string) => boolean
/** Whether nothing can be read from the bucket. */
let bucketDown: boolean
/** Whether the next write is committed and its reply lost. */
let loseReply: boolean
let operator: string | undefined
let noteKey: string | undefined
let lists: string
/** `copy-photos`, a bucket that holds copies of some of the photos. */
let copies: Set<string>

beforeEach(() => {
  sqlite = migratedDatabase()
  sqlite.exec('DELETE FROM settings; DELETE FROM users')
  photos = photoBucket()
  seedPerson(sqlite, photos, OPERATOR, 2)
  seedPerson(sqlite, photos, ANA, 3)
  seedPerson(sqlite, photos, { id: 7 }, 4)
  seedPerson(sqlite, photos, { id: 70, free: 'family' }, 5)
  beforeWrite = () => undefined
  failPhoto = () => false
  bucketDown = false
  loseReply = false
  operator = OPERATOR.legacyOwner
  noteKey = undefined
  lists = mkdtempSync(join(tmpdir(), 'removed-photos-'))
  copies = new Set()
})

afterEach(() => rmSync(lists, { recursive: true }))

/** What a failed command throws: the command, with the file's name in it, and what wrangler wrote. */
const wrangler = (
  path: string,
  stderr: string,
) => Object.assign(new Error(`Command failed: npx wrangler r2 object ${path}\n${stderr}`), { stderr })

/** As R2 and wrangler do: reading a file that is not there fails, and deleting one does not. */
function photo(
  verb: string | undefined,
  path = '',
): string {
  const [bucket, ...rest] = path.split('/')
  const key = rest.join('/')
  const keys = { 'some-photos': photos.keys, 'copy-photos': copies }[bucket] ?? new Set<string>()
  if (verb === 'get') {
    if (bucketDown) throw wrangler(path, '✘ [ERROR] Failed to fetch /r2/buckets - 500: Internal Server Error;')
    if (!keys.has(key)) throw wrangler(path, '✘ [ERROR] The specified key does not exist.')
    return ''
  }
  expect(verb).toBe('delete')
  writes.push(path)
  if (failPhoto(key)) throw wrangler(path, 'R2 is down')
  keys.delete(key)
  return ''
}

function exec(
  command: string,
  args: string[],
): string {
  const what = args.slice(0, -1).join(' ')
  if (what.startsWith('wrangler r2 object ')) {
    expect(args).toContain('--remote')
    return photo(args[3], args[4])
  }
  expect(`${command} ${what}`).toBe('npx wrangler d1 execute some-db --remote --json --command')
  const sql = args[args.length - 1]
  if (!sql.includes(';')) return JSON.stringify([{ results: sqlite.prepare(sql).all() }])
  beforeWrite()
  writes.push(sql)
  sqlite.exec('BEGIN')
  try {
    sqlite.exec(sql)
    sqlite.exec('COMMIT')
  } catch (error) {
    sqlite.exec('ROLLBACK')
    const text = `${(error as Error).message}: SQLITE_ERROR`
    throw Object.assign(new Error(`Command failed: ${sql}`), { stdout: JSON.stringify({ error: { text } }) })
  }
  if (loseReply) throw Object.assign(new Error('Command failed'), { stderr: 'connection lost' })
  return JSON.stringify([{ results: [] }])
}

async function run(
  args: string,
  using: typeof exec = exec,
): Promise<number> {
  writes = []
  const lines: string[] = []
  const add = (line: string) => lines.push(line)
  const code = await main(args.split(' ').filter(Boolean), {
    ...{ exec: using, log: add, fail: add },
    ...{ operator: () => operator, lists, noteKey: () => noteKey },
  })
  said = lines.join('\n')
  return code
}

const state = () => ({ rows: everything(sqlite), photos: [...photos.keys].sort() })
const isGone = (userId: number) => rowsNamed(sqlite, { userId, owner: `u${userId}` }).users === 0

/** Exit 2, nothing sent to be written, and everything as it was. */
/** The check value the site records for `key`, worked out here as the site does. */
async function keyCheck(key: string): Promise<string> {
  const secret = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode('keel-free-month-key-check'))
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function refused(args: string): Promise<void> {
  const before = state()
  expect(await run(args)).toBe(2)
  expect(writes).toEqual([])
  expect(state()).toEqual(before)
}

describe('npm run auth:remove-user', () => {
  it('without --apply says what would go and writes nothing', async () => {
    const before = state()
    expect(await run(`${DB} 7 ${PHOTOS}`)).toBe(1)
    expect(said).toContain('Person 7 in some-db')
    expect(said).toContain('4 transactions, 1 accounts, 1 categories, 6 photo file(s)')
    expect(said).toContain('Nothing removed')
    expect(writes).toEqual([])
    expect(state()).toEqual(before)
  })

  it('with --apply removes that person alone, in one command, and then their photos', async () => {
    const others = [...photos.keys].filter((key) => !key.startsWith('u7/'))
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect(said).toContain('Removed person 7')
    expect(writes[0]).toContain('DELETE FROM users WHERE id = 7')
    expect(writes.slice(1).every((path) => path.startsWith('some-photos/u7/'))).toBe(true)
    expect(writes).toHaveLength(1 + 6)
    expect([isGone(7), isGone(70), isGone(3)]).toEqual([true, false, false])
    expect([...photos.keys]).toEqual(others)
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('there is no person 7')
  })

  it('refuses somebody Apple still charges, lists what for, and with the flag prints what to tell them', async () => {
    seedSubscription(sqlite, 7, '9000000000000001', { expires: '2027-07-08T09:10:11.000Z' })
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('test_monthly, next charge 2027-07-08T09:10:11.000Z')
    expect(await run(`${DB} 7 ${PHOTOS} --even-if-renewing --apply`)).toBe(0)
    expect(said).toContain('Apple will keep charging your subscription until you cancel it')
    expect(isGone(7)).toBe(true)
  })

  it('refuses a ledger from the old address without its own flag, and never prints the address', async () => {
    await refused(`${DB} 3 ${PHOTOS} --apply`)
    expect(said).not.toContain('@')
    failPhoto = () => true
    expect(await run(`${DB} 3 ${PHOTOS} --even-if-carried-over --apply`)).toBe(2)
    expect(said).toContain('5 photo(s) were not deleted')
    expect(said).not.toContain('@')
  })

  it('refuses somebody whose free month began until the key is in the shell, then notes the month', async () => {
    sqlite.exec("UPDATE users SET free_month_began_at = '2027-04-01T00:00:00.000Z' WHERE id = 7")
    const before = state()
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('FREE_MONTH_NOTE_KEY set in this shell')
    expect(state()).toEqual(before)
    noteKey = 'test-only-free-month-note-key-not-a-secret'
    // Nothing is recorded in the database yet, and the command never records a key itself.
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('or some-db has none recorded yet')
    const check = 'test-check-value-of-the-key'
    sqlite.prepare("INSERT INTO free_month_key (check_value, recorded_at) VALUES (?, '2027-04-01')").run(check)
    // Recorded under another key.
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('is not the key some-db keeps its free-month notes under')
    sqlite.prepare('UPDATE free_month_key SET check_value = ?').run(await keyCheck(noteKey))
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect(isGone(7)).toBe(true)
    expect(sqlite.prepare('SELECT began_at FROM free_month_notes').all()).toEqual([
      { began_at: '2027-04-01T23:59:59.999Z' },
      { began_at: '2027-04-01T23:59:59.999Z' },
    ])
  })

  it('refuses somebody with photos until the bucket is named', async () => {
    await refused(`${DB} 7 --apply`)
    expect(said).toContain('--receipts <bucket>')
  })

  it.each(['', '--apply'])('refuses a bucket that has none of their photos, and names it (%s)', async (apply) => {
    await refused(`${DB} 7 --receipts other-photos --even-if-renewing ${apply}`)
    expect(said).toContain('none of their photos that were looked for is in other-photos')
    expect(said).toContain('If some-db is a copy of another database, do not name that one’s bucket')
    expect(said).not.toContain('Removed')
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
  })

  it.each([
    ['7', 'u7/'],
    ['3 --even-if-carried-over', 'ana@example.com/'],
  ])('a bucket that cannot be read is said to be just that, before and after the removal (%s)', async (who, owner) => {
    const theirs = () => [...photos.keys].filter((key) => key.startsWith(owner))
    const all = theirs()
    bucketDown = true
    for (const apply of ['', '--apply']) {
      await refused(`${DB} ${who} ${PHOTOS} ${apply}`)
      expect(said).toContain('Could not read some-photos: ✘ [ERROR] Failed to fetch')
      expect(said).toContain('Nobody was removed')
      expect(said).not.toContain('Name the one')
    }

    // Down when the photos are to be deleted, and still down when the command is run again.
    bucketDown = false
    failPhoto = () => true
    expect(await run(`${DB} ${who} ${PHOTOS} --apply`)).toBe(2)
    bucketDown = true
    for (const apply of ['', '--apply']) {
      await refused(`${DB} ${who} ${PHOTOS} ${apply}`)
      expect(said).toContain('Nothing was deleted, and their names are still in')
      expect(said).not.toContain('gone already')
      expect(said).not.toContain('@')
    }
    expect(theirs()).toEqual(all)

    bucketDown = false
    failPhoto = () => false
    expect(await run(`${DB} ${who} ${PHOTOS} --apply`)).toBe(0)
    expect(theirs()).toEqual([])
  })

  const kept = () =>
    JSON.parse(readFileSync(join(lists, readdirSync(lists)[0]), 'utf8')) as { bucket: string; names: string[] }
  const listed = () => kept().names
  /** A list as the command writes it, naming `names` in `bucket`. */
  const listOf = (
    names: unknown,
    bucket = 'some-photos',
  ) => JSON.stringify({ bucket, names })

  it('a run cut off half way through the photos is finished, and the one already gone is said', async () => {
    failPhoto = () => true
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    // Cut off before the list was written again: it still names the one that is gone, and the last of them.
    const names = listed()
    photos.keys.delete(names[0])
    photos.keys.delete(names[names.length - 1])
    failPhoto = () => false
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    expect(said).toContain('2 of the photo(s) in')
    expect(said).toContain('are not in some-photos, and stay on it')
    expect([...photos.keys].filter((key) => key.startsWith('u7/'))).toEqual([])
    expect(listed()).toEqual([names[0], names[names.length - 1]])
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('If it is the right bucket they are gone already')
  })

  it.each([
    ['some of', 1],
    ['all of', 2],
  ])('another bucket that holds copies of %s the photos left is refused, and the list stays', async (_what, n) => {
    failPhoto = (key) => key.includes('/4002/')
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    const left = listed()
    expect(kept().bucket).toBe('some-photos')
    for (const name of left.slice(0, n)) copies.add(name)
    failPhoto = () => false
    await refused(`${DB} 7 --receipts copy-photos --apply`)
    expect(said).toContain('their photos were left in some-photos, not copy-photos')
    expect([listed(), copies.size]).toEqual([left, n])
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect(readdirSync(lists)).toEqual([])
  })

  it('a list that names a ledger at the old address, which has no person, deletes none of it', async () => {
    seedLedgerOf(sqlite, photos, 'eve@example.com', 6)
    const eves = [...photos.keys].filter((key) => key.startsWith('eve@example.com/'))
    expect(eves.length).toBeGreaterThan(0)
    writeFileSync(join(lists, `photos-of-removed-${DB}-9.json`), listOf(eves))
    await refused(`${DB} 9 ${PHOTOS} --apply`)
    expect(said).toContain('names photos that are not person 9’s')
    expect(said).not.toContain('@')
    sqlite.exec("DELETE FROM transaction_attachments WHERE owner = 'eve@example.com'")
    await refused(`${DB} 9 ${PHOTOS} --apply`)
    expect(said).toContain('names photos that are not person 9’s')
  })

  it.each([
    ['cut short', '["u7/4000/pho'],
    ['empty', ''],
    ['with no names', '{"bucket":"some-photos","names":[]}'],
    ['of something else', '{"a":1}'],
    ['of numbers', '{"bucket":"some-photos","names":[7]}'],
    ['with no bucket', '{"names":["u7/4000/photo.jpg"]}'],
    ['of names alone', '["u7/4000/photo.jpg"]'],
    ['null', 'null'],
  ])('a list of the photos that is %s is said to be damaged, and stays', async (_what, text) => {
    failPhoto = () => true
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    const path = join(lists, readdirSync(lists)[0])
    writeFileSync(path, text)
    failPhoto = () => false
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('is damaged')
    expect(said).toContain('under u7/')
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  it('with the list deleted it says where photos that were left can still be found', async () => {
    failPhoto = () => true
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    rmSync(join(lists, readdirSync(lists)[0]))
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('there is no person 7')
    expect(said).toContain('from the checkout it ran in')
    expect(said).toContain('under u7/')
  })

  it.each([
    ['7', ['u70/5000/photo.jpg']],
    ['7', ['u7/4000/photo.jpg', 'u70/5000/photo.jpg']],
    ['7', ['ana@example.com/3000/photo.jpg']],
    ['7', ['u7/ana@example.com/3000/photo.jpg', 'u7/4000/photo.jpg']],
    ['7', ['some-file.jpg']],
  ])('a list of person %s that names somebody else’s photos deletes none (%j)', async (who, names) => {
    failPhoto = () => true
    expect(await run(`${DB} ${who} ${PHOTOS} --apply`)).toBe(2)
    writeFileSync(join(lists, readdirSync(lists)[0]), listOf(names))
    for (const name of names) photos.keys.add(name)
    failPhoto = () => false
    await refused(`${DB} ${who} ${PHOTOS} --apply`)
    expect(said).toContain('names photos that are not person 7’s')
    expect(said).not.toContain('@')
  })

  it('photos that were not deleted are said, and the same command again finishes them, in the right bucket', async () => {
    failPhoto = (key) => key.includes('/4002/')
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    expect(said).toContain('Removed person 7')
    expect(said).toContain('2 photo(s) were not deleted. Run the same command again')
    const left = [...photos.keys].filter((key) => key.startsWith('u7/'))
    expect(left).toHaveLength(2)

    failPhoto = () => false
    await refused(`${DB} 7 --receipts other-photos --apply`)
    await refused(`${DB} 7 --apply`)
    expect(said).toContain('--receipts <bucket>')
    expect(await run(`${DB} 7 ${PHOTOS}`)).toBe(1)
    expect([writes, said]).toEqual([[], expect.stringContaining('2 of their photo file(s) may still be')])
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect(writes).toEqual(left.map((key) => `some-photos/${key}`))
    expect(said).toContain('Their photos are deleted')
    expect([[...photos.keys].filter((key) => key.startsWith('u7/')), readdirSync(lists)]).toEqual([[], []])
    await refused(`${DB} 7 ${PHOTOS} --apply`)
    expect(said).toContain('there is no person 7')
  })

  it('a run stopped between the batch and the photos can be finished by the next', async () => {
    const stopped = (
      command: string,
      args: string[],
    ) => {
      if (!isGone(7)) return exec(command, args)
      throw new Error('stopped')
    }
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await run(`${DB} 7 ${PHOTOS} --apply`, stopped)).toBe(2)
    expect(isGone(7)).toBe(true)
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect([...photos.keys].filter((key) => key.startsWith('u7/'))).toEqual([])
    vi.restoreAllMocks()
  })

  it('a reply that is lost after the write is no failure: they are gone, and so are their photos', async () => {
    loseReply = true
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect(said).toContain('They are gone, though this came back: the write failed: connection lost')
    expect([isGone(7), readdirSync(lists)]).toEqual([true, []])
    expect([...photos.keys].filter((key) => key.startsWith('u7/'))).toEqual([])
  })

  it.each([
    [
      'saved',
      "INSERT INTO transaction_attachments (owner, transaction_id, object_key, content_type, byte_size) VALUES ('u7', 4000, 'u7/4000/new.jpg', 'image/jpeg', 9)",
    ],
    ['replaced', 'UPDATE transaction_attachments SET id = 99999 WHERE id = 4000'],
    [
      'deleted, with the sum of the others’ numbers as it was,',
      'DELETE FROM transaction_attachments WHERE id = 4000; UPDATE transaction_attachments SET id = 8003 WHERE id = 4003',
    ],
  ])('a photo %s after the names were read stops it, and the next run has its name', async (_what, sql) => {
    beforeWrite = () => {
      sqlite.exec(sql)
      photos.keys.add('u7/4000/new.jpg')
      beforeWrite = () => undefined
    }
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    expect(said).toContain('a photo of theirs was saved or deleted while this ran')
    expect([isGone(7), readdirSync(lists)]).toEqual([false, []])
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
    expect(isGone(7)).toBe(true)
  })

  it('never removes the operator, whatever flags are given, and says that it is them', async () => {
    for (const flags of ['', '--even-if-carried-over', '--even-if-carried-over --even-if-renewing --apply']) {
      await refused(`${DB} 2 ${PHOTOS} ${flags}`)
      expect(said).toContain('person 2 is the operator')
      expect(said).not.toContain('@')
    }
    // Not set up, or set up with the example's address, which is nobody's: then it could be anybody's ledger.
    for (const address of [undefined, 'you@example.com']) {
      operator = address
      for (const person of [2, 3]) {
        await refused(`${DB} ${person} ${PHOTOS} --even-if-carried-over --apply`)
        expect(said).toContain('config/access.json')
      }
    }
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(0)
  })

  it('a purchase claimed after the read stops it, and nothing is removed', async () => {
    beforeWrite = () => seedSubscription(sqlite, 7, '9000000000000001')
    const kept = [...photos.keys]
    expect(await run(`${DB} 7 ${PHOTOS} --apply`)).toBe(2)
    expect(said).toContain('Apple still charges person 7')
    expect([isGone(7), [...photos.keys]]).toEqual([false, kept])
  })

  it('a write that fails says what wrangler said, without the statements, and leaves the photos', async () => {
    beforeWrite = () => {
      throw Object.assign(new Error("DELETE ... 'ana@example.com'"), { stderr: 'connection lost' })
    }
    const before = state()
    expect(await run(`${DB} 3 ${PHOTOS} --even-if-carried-over --apply`)).toBe(2)
    expect(said).toContain('connection lost')
    expect(said).toContain('Run this again without --apply')
    expect(said).not.toContain('@')
    expect(state()).toEqual(before)
  })

  it('says when the database cannot be read', async () => {
    const down = () => {
      throw Object.assign(new Error('Command failed'), { stderr: 'no such database' })
    }
    expect(await run(`${DB} 7 --apply`, down)).toBe(2)
    expect(said).toBe('Could not read some-db: no such database')
  })

  it.each([
    ['nobody', `${DB} --apply`],
    ['a third name', `${DB} 7 8 --apply`],
    ['the key of a ledger', `${DB} u7 --apply`],
    ['an address', `${DB} ana@example.com --apply`],
    ['a number with a zero in front', `${DB} 07 --apply`],
    ['zero', `${DB} 0 --apply`],
    ['a misspelt flag', `${DB} 7 --aply`],
    ['a flag where the bucket goes', `${DB} 7 --receipts --apply`],
    ['two buckets', `${DB} 7 --receipts one-b --receipts two-b --apply`],
  ])('refuses %s before reading anything', async (_what, args) => {
    const never = () => expect.unreachable()
    expect(await run(args, never)).toBe(2)
    expect(said).toContain('Usage: npm run auth:remove-user')
  })
})
