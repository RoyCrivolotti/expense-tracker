// @vitest-environment node
/** `npm run seed:dev`, from its arguments and configuration to which database is read and which is written. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMPTIED_TABLES } from '#scripts/demo/sql.ts'
import { checkoutWith } from '#scripts/demo/commandLineKit.ts'
import { PRODUCTION_DATABASE } from '#scripts/scaling/guard.ts'
import { seedCommand } from './command'
import { OPERATOR, OTHERS, SOURCE, TARGET, bothEnds, production } from './testKit'

const DEV = { d1DatabaseId: 'dev-id', d1DatabaseName: TARGET }

function command(
  argv: string[],
  over: { productionId?: string; env?: Record<string, string> } = {},
) {
  const ends = { source: production(), target: production() }
  const sent: string[][] = []
  const answer = bothEnds(ends.source, ends.target)
  const checkout = checkoutWith({ owner: OPERATOR, dev: DEV, ...over }, (args) => {
    sent.push(args)
    return answer(args.map((arg) => (arg === PRODUCTION_DATABASE ? SOURCE : arg)))
  })
  const dump = (end: keyof typeof ends) =>
    JSON.stringify(EMPTIED_TABLES.map((t) => ends[end].prepare(`SELECT * FROM ${t}`).all()))
  const before = { source: dump('source'), target: dump('target') }
  return {
    ...checkout,
    sent,
    act: () => seedCommand(argv, checkout.around),
    changed: () => ({ source: dump('source') !== before.source, target: dump('target') !== before.target }),
    owners: () => ends.target.prepare('SELECT owner FROM transactions').all(),
  }
}
const LOCAL = ['--local', '/nowhere', '--config', 'w.toml', '--database', TARGET]

describe('seed:dev', () => {
  it('only previews by itself: both databases are read and neither is changed', () => {
    const { act, changed, sent, lines } = command([])
    act()

    expect(changed()).toEqual({ source: false, target: false })
    expect(sent.filter((args) => args[1] === 'execute').every((args) => /^SELECT/.test(args.at(-1) ?? ''))).toBe(true)
    expect(lines.at(-1)).toMatch(/^Nothing written/)
  })

  it('with --replace-all-data reads production and writes the database of config/dev.json, never the other way', () => {
    const { act, changed, sent, owners, root, made } = command(['--replace-all-data'])
    act()

    expect(changed()).toEqual({ source: false, target: true })
    const writes = sent.filter((args) => args[1] === 'execute' && !/^SELECT/.test(args.at(-1) ?? ''))
    expect([...new Set(writes.map((args) => args[2]))]).toEqual([TARGET])
    expect(sent[0].slice(0, 4)).toEqual(['d1', 'execute', PRODUCTION_DATABASE, '--remote'])
    expect(owners()).toEqual([{ owner: OPERATOR }])
    expect(made).toEqual([{ local: false, secret: OPERATOR }])
    // Staging had receipts of everyone, whose names start with their addresses.
    expect(existsSync(join(root, '.tmp'))).toBe(false)
  })

  it('copies the owner of config/access.json, whoever the environment names', () => {
    const { act, owners } = command(['--replace-all-data'], { env: { DEMO_OWNER: OTHERS[0], OWNER_EMAIL: OTHERS[0] } })
    act()

    expect(owners()).toEqual([{ owner: OPERATOR }])
  })

  it('between two local databases, reads the one named by --from', () => {
    const { act, sent, made, changed } = command([...LOCAL, '--from', SOURCE, '--replace-all-data'])
    act()

    expect(sent.every((args) => args.includes('--local') && !args.includes('--remote'))).toBe(true)
    expect(made[0].local).toBe(true)
    expect(changed()).toEqual({ source: false, target: true })
  })

  it.each([
    ['another source than production on Cloudflare', ['--from', TARGET], {}, /--from is for two local/],
    ['production as the target', ['--database', PRODUCTION_DATABASE], { env: { PROD_D1_NAME: TARGET } }, /production/],
    ['staging as both ends', [], { env: { PROD_D1_NAME: TARGET } }, /Both ends/],
    ['a target with production’s id', [], { productionId: 'dev-id' }, /production/],
    ['two local databases when only one is named', LOCAL, {}, /needs --from/],
    ['a person', ['--owner', OTHERS[0]], {}, /Unknown option/],
    ['people to forget, which is the reset’s', ['--forget-everyone-except', OTHERS[0]], {}, /Unknown option/],
  ])('refuses %s, and changes nothing', (_, argv, over, problem) => {
    const { act, changed } = command(['--replace-all-data', ...argv], over)

    expect(act).toThrow(problem)
    expect(changed()).toEqual({ source: false, target: false })
  })
})
