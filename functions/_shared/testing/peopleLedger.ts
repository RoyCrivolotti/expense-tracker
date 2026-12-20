/** A made-up ledger with a row in every table that has an owner, for `peopleKit.ts`. */
type SqlValue = string | number | null
type Row = Record<string, SqlValue>

/** What the kit uses of `node:sqlite`'s `DatabaseSync`. */
export interface PeopleSqlite {
  prepare(sql: string): {
    run(...args: SqlValue[]): unknown
    get(...args: SqlValue[]): unknown
    all(...args: SqlValue[]): unknown[]
  }
  exec(sql: string): void
}

/** A bucket whose keys a test can read, and that can be made to fail. */
export interface PhotoBucket {
  bucket: R2Bucket
  keys: Set<string>
  /** Each call that deletes, with its keys, in order. */
  deletes: string[][]
  fail: Error | null
  /** The same for listing alone. */
  failList: Error | null
}

/** Few enough a page that every listing here takes several. */
const PAGE = 2

export function photoBucket(): PhotoBucket {
  const keys = new Set<string>()
  const self: PhotoBucket = {
    keys,
    deletes: [],
    fail: null,
    failList: null,
    bucket: {
      delete: (asked: string | string[]) => {
        const all = Array.isArray(asked) ? asked : [asked]
        self.deletes.push(all)
        if (self.fail) return Promise.reject(self.fail)
        for (const key of all) keys.delete(key)
        return Promise.resolve()
      },
      list: ({
        prefix = '',
        cursor = '',
        delimiter,
      }: { prefix?: string; cursor?: string; delimiter?: string } = {}) => {
        const failed = self.fail ?? self.failList
        if (failed) return Promise.reject(failed)
        // With a delimiter, as R2 does: every key that has it after the prefix is given as the part up to it, once.
        const folderOf = (key: string) => {
          const at = delimiter === undefined ? -1 : key.indexOf(delimiter, prefix.length)
          return at < 0 ? null : key.slice(0, at + 1)
        }
        const names = new Set([...keys].filter((key) => key.startsWith(prefix)).map((key) => folderOf(key) ?? key))
        const rest = [...names].sort().filter((name) => name > cursor)
        const page = rest.slice(0, PAGE)
        const truncated = rest.length > PAGE
        const objects = page.filter((name) => keys.has(name)).map((key) => ({ key }))
        const found = { objects, delimitedPrefixes: page.filter((name) => !keys.has(name)), truncated }
        return Promise.resolve(truncated ? { ...found, cursor: page[PAGE - 1] } : found)
      },
    } as unknown as R2Bucket,
  }
  return self
}

export const put = (
  db: PeopleSqlite,
  table: string,
  row: Row,
): void => {
  const columns = Object.keys(row)
  db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(
    ...Object.values(row),
  )
}

/**
 * A ledger under `owner` with `n` transactions and a row in every table that has an `owner`. `n` also varies the rest,
 * and numbers the rows, so each ledger takes another.
 */
export function seedLedgerOf(
  db: PeopleSqlite,
  photos: PhotoBucket,
  owner: string,
  n: number,
): void {
  const id = n * 1000
  const day = `2027-0${1 + (n % 9)}-1${n % 10}`
  const month = day.slice(0, 7)
  const at = `${day}T0${n % 10}:30:00.000Z`
  const own = (
    table: string,
    row: Row,
  ) => put(db, table, { owner, ...row })
  own('accounts', { id, name: `Card ${n}`, kind: 'credit', settlement: 'deferred' })
  own('categories', { id, name: `Food ${n}` })
  own('flags', { id, name: 'Work', color: '#336699' })
  own('labels', { id, name: 'Trip', color: '#336699' })
  for (let i = 0; i < n; i += 1) {
    const transaction = { id: id + i, date: day, budget_month: month, account_id: id, category_id: id, type: 'expense' }
    own('transactions', { ...transaction, amount_cents: 100 * n + i, description: `Shop ${n}-${i}`, flag_id: id })
    put(db, 'transaction_labels', { id: id + i, transaction_id: id + i, label_id: id })
    const key = `${owner}/${id + i}/photo.jpg`
    const thumb = i % 2 === 0 ? `${owner}/${id + i}/photo_thumb.jpg` : null
    own('transaction_attachments', {
      id: id + i,
      transaction_id: id + i,
      object_key: key,
      thumb_key: thumb,
      content_type: 'image/jpeg',
      byte_size: 1000 + n,
    })
    photos.keys.add(key)
    if (thumb !== null) photos.keys.add(thumb)
  }
  own('account_statements', { account_id: id, year_month: month, paid: n % 2 })
  own('cash_actuals', { year_month: month, actual_cash_cents: 5000 * n })
  own('settings', { opening_cash_cents: 10 * n, default_account_id: id })
  own('goal_scenarios', { id, name: `Plan ${n}` })
  const plan = { description: 'Sofa', total_count: 3, amount_cents: 300 * n, account_id: id, category_id: id }
  own('installment_plans', { id, ...plan, anchor_budget_month: month })
  own('wealth_accounts', { id, name: 'Broker', kind: 'investment' })
  own('wealth_checkins', { id, checkin_date: day })
  put(db, 'wealth_checkin_entries', { id, checkin_id: id, account_id: id, value_cents: 7 * n })
  own('owner_revision', { token: `revision-${n}` })
  put(db, 'access_requests', { id: `request-${n}`, email: owner, token_hash: `t-${n}`, expires_at: at })
  seedCapture(own, n, day, at)
}

/** What capture and notifications keep of an owner. */
function seedCapture(
  own: (
    table: string,
    row: Row,
  ) => void,
  n: number,
  day: string,
  at: string,
): void {
  own('capture_keys', { key_id: `key-${n}`, label: `Phone ${n}`, secret_hash: `hash-${n}`, created_at: at })
  own('capture_cards', { source: 'bank', digits_kind: 'card', digits: `000${n}`, account_id: n * 1000 })
  own('capture_counters', { source: 'bank', day, received: n })
  own('capture_events', {
    id: `event-${n}`,
    key_id: `key-${n}`,
    source: 'bank',
    replay_key: `replay-${n}`,
    kind: 'card-purchase',
    occurred_at: at,
    local_date: day,
    offset_minutes: 0,
    received_at: at,
  })
  own('recommendations', { id: `waiting-${n}`, occurred_at: at, local_date: day, created_at: at })
  const template = { template_id: 't', source: 'bank', title: 'Purchase', skeleton: 's', first_seen: at, last_seen: at }
  own('capture_templates', template)
  own('capture_merchants', { key: 'cafe', amount_cents: 100 * n, description: 'Cafe', last_seen: at })
  own('capture_card_bills', { key: 'cafe', answer: 'no', updated_at: at })
  own('capture_same_answers', { item_a: 'a', item_b: 'b', same: n % 2, answered_at: at })
  const push = { endpoint: `https://push.example/${n}`, p256dh: 'k', auth: 'a', label: `Phone ${n}`, created_at: at }
  own('push_subscriptions', { id: `device-${n}`, ...push, session_hash: `live-${n}` })
  own('push_settings', { mode: 'daily', time_zone: 'UTC' })
}
