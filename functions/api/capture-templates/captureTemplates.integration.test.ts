// @vitest-environment node
/**
 * The ignored-templates list and the un-ignore route, through the real middleware and migrations: a person sees and
 * changes only their own templates, the list holds masked words and never a push, and an un-ignored shape is
 * suggested again from its next push.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, createExpenseWorld, type Handler, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { capturePhone } from '#functions/_shared/testing/capturePhone.ts'
import { MAX_IGNORED_LISTED } from '#src/domain/ports/captureTemplates.ts'
import { onRequestPost as createLabel } from '../expenses/labels/index'
import { onRequestGet as list } from './index'
import { onRequestPost as ignore } from './[id]/ignore'
import { onRequestPost as unignore } from './[id]/unignore'

const NOW = new Date('2026-11-03T08:45:00.000Z')
const BASE = 'https://expenses.test/api/capture-templates'
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PUSH = (merchant: string) => `Has pagado 12,50 EUR en ${merchant} con tu tarjeta *4321`

let world: World
let sqlite: ReturnType<typeof migratedDatabase>

beforeEach(() => {
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

function call(
  handler: Handler,
  o: { id?: string; query?: string; email?: string } = {},
) {
  return invokeExpenseApiRoute({
    handler,
    repo: createD1ExpenseRepository(world.env),
    env: world.env,
    url: `${BASE}${o.id === undefined ? '' : `/${o.id}/unignore`}${o.query ?? ''}`,
    method: handler === list ? 'GET' : 'POST',
    email: o.email ?? OWNER,
    ...(o.id === undefined ? {} : { params: { id: o.id } }),
  })
}

function template(
  n: number,
  over: { owner?: string; ignoredAt?: string | null; skeleton?: string } = {},
) {
  sqlite
    .prepare(
      `INSERT INTO capture_templates (owner, template_id, source, title, skeleton, seen, first_seen, last_seen, ignored_at)
       VALUES (?, ?, 'iberia', 'compra realizada', ?, 4, '2026-11-01', '2026-11-02', ?)`,
    )
    .run(
      over.owner ?? OWNER,
      idOf(n),
      over.skeleton ?? `compra realizada <N> <C> en <M> ${n}`,
      over.ignoredAt === undefined ? `2026-11-02T10:00:${String(n % 60).padStart(2, '0')}.000Z` : over.ignoredAt,
    )
}

type Listed = {
  templates: Array<{
    templateId: string
    source: string
    skeleton: string
    seen: number
    ignoredAt: string
  }>
}
const listed = async (email = OWNER) =>
  (await (await call(list, { query: '?ignored=1', email })).json<Listed>()).templates
const ignoredAt = (n: number) =>
  sqlite.prepare('SELECT ignored_at FROM capture_templates WHERE template_id = ?').get(idOf(n)) as {
    ignored_at: string | null
  }

describe('GET /api/capture-templates?ignored=1', () => {
  it('lists the person’s ignored templates, newest ignore first, by their masked words', async () => {
    template(1)
    template(2)
    template(3, { ignoredAt: null })
    template(4, { owner: OTHER })

    expect(await listed()).toEqual([
      {
        templateId: idOf(2),
        source: 'iberia',
        skeleton: 'compra realizada <N> <C> en <M> 2',
        seen: 4,
        ignoredAt: '2026-11-02T10:00:02.000Z',
      },
      {
        templateId: idOf(1),
        source: 'iberia',
        skeleton: 'compra realizada <N> <C> en <M> 1',
        seen: 4,
        ignoredAt: '2026-11-02T10:00:01.000Z',
      },
    ])
    expect((await listed(OTHER)).map((t) => t.templateId)).toEqual([idOf(4)])
  })

  it(`returns at most ${MAX_IGNORED_LISTED}`, async () => {
    for (let n = 1; n <= MAX_IGNORED_LISTED + 1; n++) template(n)
    expect(await listed()).toHaveLength(MAX_IGNORED_LISTED)
  })

  it.each(['', '?ignored=0', '?ignored=true', '?all=1'])(
    'refuses %s with a 400, since only the ignored list exists',
    async (query) => {
      expect((await call(list, { query })).status).toBe(400)
    },
  )
})

describe('POST /api/capture-templates/:id/unignore', () => {
  it('clears the ignore', async () => {
    template(1)
    const response = await call(unignore, { id: idOf(1) })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(ignoredAt(1).ignored_at).toBeNull()
    expect(await listed()).toEqual([])
  })

  it('answers ok for a template that is not ignored', async () => {
    template(1, { ignoredAt: null })
    expect((await call(unignore, { id: idOf(1) })).status).toBe(200)
  })

  it('is a 404 for another person’s template, which it leaves alone, and for an id that is none', async () => {
    template(1, { owner: OTHER })

    expect((await call(unignore, { id: idOf(1) })).status).toBe(404)
    expect(ignoredAt(1).ignored_at).not.toBeNull()
    expect((await call(unignore, { id: idOf(2) })).status).toBe(404)
  })

  it('answers 404 to an id that cannot be a template without reading any', async () => {
    world.clearLog()
    expect((await call(unignore, { id: "x' OR 1=1 --" })).status).toBe(404)
    expect(world.log.filter((sql) => /capture_templates/.test(sql))).toEqual([])
  })

  it('makes the next push of that shape a recommendation again', async () => {
    const phone = await capturePhone(world.env.DB, OWNER, NOW)
    for (const merchant of ['Offer One', 'Offer Two']) await phone.push(PUSH(merchant))
    sqlite.prepare('UPDATE capture_templates SET ignored_at = ?').run(NOW.toISOString())
    const [muted] = await listed()
    expect(await phone.push(PUSH('Offer Four'))).toBeNull()

    expect((await call(unignore, { id: muted!.templateId })).status).toBe(200)
    expect(await phone.push(PUSH('Offer Five'))).toEqual(expect.any(String))
  })

  it('leaves the dataset revision alone, though an ordinary write moves it', async () => {
    template(1)
    const label = (name: string) =>
      world.call(createLabel, { method: 'POST', path: '/labels', body: { name, color: '#336699' } })
    await label('first')
    const before = world.token()

    await call(unignore, { id: idOf(1) })
    await call(list, { query: '?ignored=1' })
    expect(world.token()).toBe(before)

    await label('second')
    expect(world.token()).not.toBe(before)
  })
})

describe('POST /api/capture-templates/:id/ignore', () => {
  type Phone = Awaited<ReturnType<typeof capturePhone>>
  let phone: Phone
  beforeEach(async () => {
    phone = await capturePhone(world.env.DB, OWNER, NOW)
  })

  const mute = (
    id: string,
    body: unknown,
    email = OWNER,
  ) =>
    invokeExpenseApiRoute({
      handler: ignore,
      repo: createD1ExpenseRepository(world.env),
      env: world.env,
      url: `${BASE}/${id}/ignore`,
      method: 'POST',
      body,
      email,
      params: { id },
    })
  const templateOf = (recId: string) =>
    (
      sqlite.prepare('SELECT template_id AS id FROM capture_events WHERE rec_id = ? ORDER BY grouped').get(recId) as {
        id: string
      }
    ).id
  const waiting = () =>
    (sqlite.prepare("SELECT id FROM recommendations WHERE state = 'open' ORDER BY id").all() as { id: string }[]).map(
      (r) => r.id,
    )
  const muted = () =>
    sqlite.prepare('SELECT COUNT(*) AS n FROM capture_templates WHERE ignored_at IS NOT NULL').get() as { n: number }

  it.each([0, 1, 13])('mutes a wording added %i times, until it is suggested again', async (accepts) => {
    await phone.push(PUSH('Alpha Bakery'))
    const id = (await phone.push(PUSH('Corner Shop')))!
    sqlite.prepare('UPDATE capture_templates SET accepts = ?').run(accepts)

    const response = await mute(templateOf(id), { recommendationId: id, confirmed: accepts > 0 })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect((await listed()).map((t) => t.templateId)).toEqual([templateOf(id)])
    expect(await phone.push(PUSH('Delta Kiosk'))).toBeNull()

    await call(unignore, { id: templateOf(id) })
    expect(await phone.push(PUSH('Delta Kiosk'))).toEqual(expect.any(String))
  })

  it('takes the payment it was chosen from off the list and leaves the others of that wording waiting', async () => {
    const other = (await phone.push(PUSH('Alpha Bakery')))!
    const id = (await phone.push(PUSH('Corner Shop')))!
    await mute(templateOf(id), { recommendationId: id })

    expect(templateOf(other)).toBe(templateOf(id))
    expect(waiting()).toEqual([other])
  })

  it('teaches nothing else', async () => {
    await phone.push(PUSH('Alpha Bakery'))
    const id = (await phone.push(PUSH('Corner Shop')))!
    sqlite.prepare("UPDATE capture_templates SET accepts = 2, amount_slot = 4, type = 'expense'").run()
    const stored = () => ({
      templates: sqlite.prepare('SELECT * FROM capture_templates').all(),
      merchants: sqlite.prepare('SELECT * FROM capture_merchants').all(),
      cards: sqlite.prepare('SELECT * FROM capture_cards').all(),
      counters: sqlite.prepare('SELECT * FROM capture_counters').all(),
    })
    const before = stored()
    await mute(templateOf(id), { recommendationId: id, confirmed: true })

    const after = stored()
    expect(after.templates).toEqual(before.templates.map((t) => ({ ...t, ignored_at: expect.any(String) as string })))
    expect({ ...after, templates: [] }).toEqual({ ...before, templates: [] })
  })

  it('answers ok when repeated, and keeps the first time it was muted', async () => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    const template = templateOf(id)
    await mute(template, { recommendationId: id })
    sqlite.prepare("UPDATE capture_templates SET ignored_at = '2026-11-01T00:00:00.000Z'").run()

    expect((await mute(template, { recommendationId: id })).status).toBe(200)
    expect((await listed())[0]?.ignoredAt).toBe('2026-11-01T00:00:00.000Z')
  })

  it('mutes only the wording named when several notices are behind the payment', async () => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    expect(await phone.push('Saldo actualizado: cargo de 12,50 EUR en cuenta')).toBeNull()
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM capture_events WHERE rec_id = ?').get(id)).toEqual({ n: 2 })
    await mute(templateOf(id), { recommendationId: id })

    expect(muted()).toEqual({ n: 1 })
    expect(await phone.push(PUSH('Corner Shop'))).toBeNull()
    expect(await phone.push('Saldo actualizado: cargo de 12,50 EUR en cuenta')).toEqual(expect.any(String))
  })

  it('hides no other merchant when the wording still holds its first one, and gives way once it learns where it sits', async () => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    await mute(templateOf(id), { recommendationId: id })
    expect((await listed())[0]?.skeleton).toContain('corner shop')

    expect(await phone.push(PUSH('Corner Shop'))).toBeNull()
    for (const merchant of ['Alpha Bakery', 'Delta Kiosk', 'Corner Shop'])
      expect(await phone.push(PUSH(merchant))).toEqual(expect.any(String))
    expect(await listed()).toEqual([])
  })

  it('is a 404 that changes nothing for another person’s wording or payment, and for ones that do not exist', async () => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    const template = templateOf(id)
    const theirs = (await (await capturePhone(world.env.DB, OTHER, NOW)).push(PUSH('Corner Shop')))!

    for (const [wording, payment] of [
      [templateOf(theirs), id],
      [template, theirs],
      [idOf(9), id],
      ['not-an-id', id],
      [template, idOf(9)],
    ] as const)
      expect((await mute(wording, { recommendationId: payment })).status).toBe(404)
    expect(muted()).toEqual({ n: 0 })
    expect(waiting()).toEqual([id, theirs].sort())
  })

  it.each([
    [1, undefined],
    [13, undefined],
    [13, false],
    [13, 'yes'],
  ])('refuses a wording added %i times when confirmed is %j, and changes nothing', async (accepts, confirmed) => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    sqlite.prepare('UPDATE capture_templates SET accepts = ?').run(accepts)

    expect((await mute(templateOf(id), { recommendationId: id, confirmed })).status).toBe(409)
    expect(muted()).toEqual({ n: 0 })
    expect(waiting()).toEqual([id])
  })

  it('refuses a wording the payment did not come from, also one that only joined it, and changes nothing', async () => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    await phone.push('Saldo actualizado: cargo de 12,50 EUR en cuenta')
    const other = (await phone.push('Recibo emitido por importe de 80,00 EUR'))!
    const joined = sqlite
      .prepare('SELECT template_id AS id FROM capture_events WHERE rec_id = ? AND grouped = 1')
      .get(id)

    for (const wording of [templateOf(other), (joined as { id: string }).id])
      expect((await mute(wording, { recommendationId: id, confirmed: true })).status).toBe(404)
    expect(muted()).toEqual({ n: 0 })
    expect(waiting()).toEqual([id, other].sort())
  })

  it.each(['submitted', 'dismissed'])('refuses a payment already %s, and mutes nothing', async (state) => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    sqlite.prepare('UPDATE recommendations SET state = ?').run(state)

    expect((await mute(templateOf(id), { recommendationId: id, confirmed: true })).status).toBe(409)
    expect(muted()).toEqual({ n: 0 })
  })

  it('mutes nothing when the payment is decided between the read and the write', async () => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    sqlite.prepare("UPDATE recommendations SET state = 'submitted'").run()
    const at = NOW.toISOString()
    const captures = createD1CaptureRepository(world.env)

    expect(await captures.decideRecommendation(OWNER, id, { state: 'dismissed', at, mute: templateOf(id) })).toBe(false)
    expect(muted()).toEqual({ n: 0 })
  })

  it.each([{}, { recommendationId: 7 }, { recommendationId: 'x' }, null])('refuses the body %j', async (body) => {
    const id = (await phone.push(PUSH('Corner Shop')))!
    expect((await mute(templateOf(id), body)).status).toBe(400)
    expect(muted()).toEqual({ n: 0 })
  })
})
