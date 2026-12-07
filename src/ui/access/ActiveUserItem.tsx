import { useState } from 'react'
import {
  revokeAccessUser,
  updateUserGroupGrants,
  type AccessGroupMeta,
  type ActiveAccessUser,
  type AccessGroupId,
} from '#src/data/accessApi.ts'
import { Card, Pill } from '../components/primitives'
import { formatDateTime, formatRelativeTime } from './formatRelativeTime'
import type { Removal } from './RemoveAccessQuestion'
import styles from './AccessScreen.module.css'

/** What a card asks before it deletes someone's data, and what it runs on a yes. */
export interface Asked {
  removal: Removal
  run: () => Promise<void>
}

type GroupsChange = (
  email: string,
  groups: ActiveAccessUser['groups'],
) => void

function lastSeenLabel(lastSeenAt: string | null): string {
  if (!lastSeenAt) return 'No app activity yet'
  return `Last active ${formatRelativeTime(lastSeenAt)}`
}

const failure = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The writes one card makes. A failure is kept for the card to show, so it says why rather than going quiet. */
function useUserAccessWrites(
  email: string,
  onGroupsChange: GroupsChange,
  onRevoked: (email: string) => void,
) {
  const [busyId, setBusyId] = useState<AccessGroupId | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function setGroup(
    groupId: AccessGroupId,
    enabled: boolean,
  ) {
    setBusyId(groupId)
    setError(null)
    try {
      const result = await updateUserGroupGrants(email, { [groupId]: enabled })
      onGroupsChange(email, result.groups)
    } catch (err) {
      setError(failure(err))
    } finally {
      setBusyId(null)
    }
  }

  async function revokeAll() {
    setRevoking(true)
    setError(null)
    try {
      await revokeAccessUser(email)
      onRevoked(email)
    } catch (err) {
      setError(failure(err))
      setRevoking(false)
    }
  }

  return { busyId, revoking, error, setGroup, revokeAll }
}

function UserGroupToggles({
  user,
  groupMeta,
  disabled,
  busyId,
  onToggle,
}: {
  user: ActiveAccessUser
  groupMeta: AccessGroupMeta[]
  disabled: boolean
  busyId: AccessGroupId | null
  onToggle: (
    groupId: AccessGroupId,
    enabled: boolean,
  ) => void
}) {
  return (
    <div className={styles.groupToggles}>
      {groupMeta.map((group) => (
        <label key={group.id} className={styles.groupToggle}>
          <input
            type="checkbox"
            checked={user.groups[group.id]}
            disabled={disabled || busyId === group.id}
            onChange={(event) => onToggle(group.id, event.target.checked)}
          />
          <span>{group.label}</span>
        </label>
      ))}
    </div>
  )
}

function UserMeta({ row }: { row: ActiveAccessUser }) {
  return (
    <div className={styles.requestMeta}>
      <span className={styles.email}>{row.email}</span>
      <span className={styles.requestedAt} title={formatDateTime(row.grantedAt)}>
        Granted {formatRelativeTime(row.grantedAt)}
      </span>
      <span className={styles.requestedAt} title={row.lastSeenAt ? formatDateTime(row.lastSeenAt) : undefined}>
        {lastSeenLabel(row.lastSeenAt)}
      </span>
      {row.isOwner ? <Pill tone="success">Owner</Pill> : <Pill tone="neutral">Active</Pill>}
    </div>
  )
}

/** One person's card. Taking away Expense Tracker, alone or with Revoke all, deletes their data, so both ask first. */
export function ActiveUserItem({
  row,
  groupMeta,
  onGroupsChange,
  onRevoked,
  onAsk,
}: {
  row: ActiveAccessUser
  groupMeta: AccessGroupMeta[]
  onGroupsChange: GroupsChange
  onRevoked: (email: string) => void
  onAsk: (asked: Asked) => void
}) {
  const writes = useUserAccessWrites(row.email, onGroupsChange, onRevoked)

  function onToggle(
    groupId: AccessGroupId,
    enabled: boolean,
  ) {
    if (groupId === 'expenses' && !enabled) {
      onAsk({ removal: { email: row.email, kind: 'expenses' }, run: () => writes.setGroup('expenses', false) })
    } else void writes.setGroup(groupId, enabled)
  }

  return (
    <li>
      <Card className={styles.requestCard}>
        <UserMeta row={row} />
        {!row.isOwner ? (
          <>
            <UserGroupToggles
              user={row}
              groupMeta={groupMeta}
              disabled={writes.revoking}
              busyId={writes.busyId}
              onToggle={onToggle}
            />
            <div className={styles.requestActions}>
              <button
                type="button"
                className={styles.rejectBtn}
                data-revoke={row.email}
                disabled={writes.revoking}
                onClick={() => onAsk({ removal: { email: row.email, kind: 'all' }, run: writes.revokeAll })}
              >
                {writes.revoking ? 'Revoking…' : 'Revoke all'}
              </button>
            </div>
            {writes.error ? (
              <p role="alert" className={styles.error}>
                {writes.error}
              </p>
            ) : null}
          </>
        ) : null}
      </Card>
    </li>
  )
}
