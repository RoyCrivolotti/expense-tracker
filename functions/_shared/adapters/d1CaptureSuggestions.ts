import {
  MAX_CAPTURE_MERCHANTS,
  comparedKey,
  merchantKeyOf,
  shopKeyOf,
  storedSlots,
  suggestFor,
} from '#src/domain/capture/index.ts'
import type { JoinedPush, MerchantMemory, MerchantRow } from '#src/domain/capture/index.ts'
import type { PaymentWording, Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import { JOINED_EVENTS_SQL, MERCHANT_ROWS_SQL, SUGGESTION_EVENTS_SQL } from '../capture/captureSuggestionsSql'
import { toFacts, type FactsRow } from '../capture/captureLearningSql'
import { rows } from './d1CaptureSupport'

type JoinedRow = { rec_id: string; slots: string | null; known: string | null } & {
  [K in keyof FactsRow]: FactsRow[K] | null
}

type EventRow = JoinedRow & { body: string | null; skeleton: string | null }

/** The wording of the push that made a payment, for muting it. None once it is muted, or when the push has no template. */
function wordingOf(e: EventRow): PaymentWording | null {
  if (e.known === null || e.skeleton === null || e.ignored_at !== null) return null
  return { templateId: e.known, skeleton: e.skeleton, accepts: e.accepts ?? 0 }
}

interface StoredMerchantRow {
  key: string
  amount_cents: number
  description: string
  category_id: number | null
  votes: number
  last_seen: string
}

const NOTHING_REMEMBERED: MerchantMemory = { exact: [], otherSpellings: [] }

/**
 * What the person remembers for each of these merchant keys: the rows saved under the key itself, whatever mark of the
 * bank's sentence was stored with it (`comparedKey`), and the rows saved under other keys of the same shop (`shopKeyOf`). One read of the person's rows, none when there are no keys.
 */
export async function merchantRows(
  db: D1Database,
  owner: string,
  keys: readonly string[],
): Promise<Map<string, MerchantMemory>> {
  const byKey = new Map<string, MerchantMemory>()
  if (keys.length === 0) return byKey
  const byShop = new Map<string, Array<{ key: string; row: MerchantRow }>>()
  for (const r of await rows<StoredMerchantRow>(db, MERCHANT_ROWS_SQL, owner, MAX_CAPTURE_MERCHANTS)) {
    const row = {
      amountCents: r.amount_cents,
      description: r.description,
      categoryId: r.category_id,
      votes: r.votes,
      lastSeen: r.last_seen,
    }
    const key = comparedKey(r.key)
    const shop = shopKeyOf(key)
    byShop.set(shop, [...(byShop.get(shop) ?? []), { key, row }])
  }
  for (const key of new Set(keys)) {
    const own = comparedKey(key)
    const shop = byShop.get(shopKeyOf(own)) ?? []
    byKey.set(key, {
      exact: shop.filter((r) => r.key === own).map((r) => r.row),
      otherSpellings: shop.filter((r) => r.key !== own).map((r) => r.row),
    })
  }
  return byKey
}

/** The pushes joined to each of these recommendations after the push that made it, in one read. */
export async function joinedPushes(
  db: D1Database,
  owner: string,
  recIds: readonly string[],
): Promise<Map<string, JoinedPush[]>> {
  const byRec = new Map<string, JoinedPush[]>()
  for (const r of await rows<JoinedRow>(db, JOINED_EVENTS_SQL, owner, JSON.stringify(recIds))) {
    const joined = { slots: storedSlots(r.slots), template: r.known === null ? null : toFacts(r as FactsRow) }
    byRec.set(r.rec_id, [...(byRec.get(r.rec_id) ?? []), joined])
  }
  return byRec
}

/**
 * Adds what each recommendation of a page should become (`suggestFor`) and the text of the push that made it, in three
 * reads for the whole page, run together: the pushes that made them and their templates, the pushes joined to them,
 * and the merchants. A recommendation no push
 * made gets null for both. Each is also told whether its text is a merchant (`merchantKeyOf`) or a whole message.
 */
export async function withSuggestions(
  db: D1Database,
  owner: string,
  page: Recommendation[],
): Promise<Recommendation[]> {
  if (page.length === 0) return page
  const keyOf = new Map(page.map((r) => [r.id, merchantKeyOf(r.merchantRaw)]))
  const keys = [...keyOf.values()].filter((k): k is string => k !== null)
  const ids = page.map((r) => r.id)
  const [events, joined, merchants] = await Promise.all([
    rows<EventRow>(db, SUGGESTION_EVENTS_SQL, owner, JSON.stringify(ids)),
    joinedPushes(db, owner, ids),
    merchantRows(db, owner, keys),
  ])
  const byRec = new Map(events.map((e) => [e.rec_id, e]))
  return page.map((r) => {
    const event = byRec.get(r.id)
    const key = keyOf.get(r.id) ?? null
    const named = key !== null
    if (!event) return { ...r, suggestion: null, message: null, wording: null, named }
    const template = event.known === null ? null : toFacts(event as FactsRow)
    const input = {
      amountCents: r.amountCents,
      accountId: r.accountId,
      suggestedType: r.suggestedType,
      slots: storedSlots(event.slots),
      joined: joined.get(r.id) ?? [],
    }
    const remembered = (key === null ? undefined : merchants.get(key)) ?? NOTHING_REMEMBERED
    return {
      ...r,
      suggestion: suggestFor(input, template, remembered.exact, remembered.otherSpellings),
      message: event.body,
      wording: wordingOf(event),
      named,
    }
  })
}
