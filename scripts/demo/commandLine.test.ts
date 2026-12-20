// @vitest-environment node
/** `npm run reset:staging-demo`, from its arguments and configuration to what it sends and what it leaves on disk. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OPERATOR, OTHERS, production } from '#scripts/seedDev/testKit.ts'
import { resetCommand } from './commandLine'
import { checkoutWith } from './commandLineKit'
import { DEV, fakeWrangler } from './testKit'

const KEYS = '.tmp/staging-receipt-keys.txt'

function command(
  argv: string[],
  over: { productionId?: string; env?: Record<string, string> } = {},
) {
  const db = production()
  db.prepare("INSERT INTO user_group_grants (email, group_id) VALUES (?, 'expenses')").run(OPERATOR)
  const sent: string[][] = []
  const checkout = checkoutWith({ owner: OPERATOR, dev: DEV, ...over }, fakeWrangler(db, sent))
  const act = () => resetCommand(argv, checkout.around)
  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
  const wrote = () => sent.some((args) => args[1] === 'execute' && !/^SELECT/.test(args.at(-1) ?? ''))
  return { ...checkout, db, sent, act, count, wrote }
}

describe('reset:staging-demo', () => {
  it('only reads, of the database of config/dev.json, until it is told to replace', () => {
    const { act, wrote, sent, made } = command([])
    act()

    expect(wrote()).toBe(false)
    expect(sent.filter((args) => args[1] === 'execute').every((args) => args[2] === DEV.d1DatabaseName)).toBe(true)
    expect(made).toEqual([{ local: false, secret: OPERATOR }])
  })

  it('replaces, and then keeps the receipt keys of a plain reset where it says', () => {
    const { act, root, lines, count } = command(['--replace-all-data'])
    act()

    expect(count('transaction_attachments')).toBe(0)
    expect(readFileSync(join(root, KEYS), 'utf8')).toContain(OPERATOR)
    expect(lines.join('\n')).toContain(`Receipt keys saved to ${join(root, KEYS)}`)
  })

  it('told to forget people, writes no list of addresses on this computer, and says so', () => {
    const { act, root, lines, count } = command(['--replace-all-data', '--forget-everyone-except', OTHERS[0]])
    act()

    expect(existsSync(join(root, '.tmp'))).toBe(false)
    expect(lines.join('\n')).toContain('No list of them is written here')
    expect([count('transaction_attachments'), count('allowed_users')]).toEqual([0, 3])
  })

  it('told to forget people and failing halfway, still leaves nothing on this computer', () => {
    const { act, root, db } = command(['--replace-all-data', '--forget-everyone-except', OTHERS[0]])
    db.exec("CREATE TRIGGER stop BEFORE DELETE ON transactions BEGIN SELECT RAISE(ABORT, 'cut'); END")

    expect(act).toThrow('cut')
    expect(existsSync(join(root, '.tmp'))).toBe(false)
  })

  it('refuses production’s id, whatever config/dev.json calls the database', () => {
    const { act, wrote } = command(['--replace-all-data'], { productionId: DEV.d1DatabaseId })

    expect(act).toThrow(/production/)
    expect(wrote()).toBe(false)
  })

  it('needs a database and a config for a local run', () => {
    expect(command(['--local', '/nowhere']).act).toThrow(/--database and --config/)
  })
})
