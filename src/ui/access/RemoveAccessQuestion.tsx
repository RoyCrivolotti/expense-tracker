import { ConfirmSheet } from '../components/ConfirmSheet'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'

/** `all` is Revoke all; `expenses` is unticking Expense Tracker. Both delete the person's expense data on the server. */
export type RemovalKind = 'all' | 'expenses'

export interface Removal {
  email: string
  kind: RemovalKind
}

/**
 * What the server does: the person's expense data is deleted (see ownerDataPurge), their device drops its saved copy the
 * next time the app is refused by the server, and the nightly backups are not deleted but age out with the rest.
 */
const AFTERWARDS = 'Their device’s saved copy is wiped when it next connects. Backups age out on their own.'

function RemoveAccessConfirm({
  removal,
  onConfirm,
  onCancel,
}: {
  removal: Removal
  onConfirm: () => void
  onCancel: () => void
}) {
  const all = removal.kind === 'all'
  return (
    <ConfirmSheet
      title={all ? 'Remove all access?' : 'Remove Expense Tracker access?'}
      message={
        all
          ? `${removal.email} loses every group. Everything they keep in Expense Tracker (expenses, receipts, goals, net worth) will be deleted permanently.`
          : `Everything ${removal.email} keeps in Expense Tracker (expenses, receipts, goals, net worth) will be deleted permanently. Their other groups stay.`
      }
      footnote={AFTERWARDS}
      confirmLabel={all ? 'Remove access' : 'Remove'}
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}

/** The question before someone loses access and their data, shown while `removal` is set. */
export function RemoveAccessQuestion({
  removal,
  onConfirm,
  onCancel,
}: {
  removal: Removal | null
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <PresenceValue value={removal} exitMs={EXIT_MS.sheet}>
      {(held) => <RemoveAccessConfirm removal={held} onConfirm={onConfirm} onCancel={onCancel} />}
    </PresenceValue>
  )
}
