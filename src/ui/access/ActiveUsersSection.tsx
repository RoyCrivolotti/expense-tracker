import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { fetchAccessGroups, type AccessGroupMeta, type ActiveAccessUser } from '#src/data/accessApi.ts'
import { ActiveUserItem, type Asked } from './ActiveUserItem'
import { RemoveAccessQuestion } from './RemoveAccessQuestion'
import styles from './AccessScreen.module.css'

/** The access groups the server knows, or the three it ships with when it cannot be asked. */
function useAccessGroupMeta() {
  const [groupMeta, setGroupMeta] = useState<AccessGroupMeta[]>([])

  useEffect(() => {
    fetchAccessGroups()
      .then((result) => setGroupMeta(result.groups))
      .catch(() => {
        setGroupMeta([
          { id: 'expenses', label: 'Expense Tracker' },
          { id: 'finance', label: 'Financial documents' },
          { id: 'legacy', label: 'Legacy site (2019)' },
        ])
      })
  }, [])

  return groupMeta
}

/**
 * Where keyboard focus goes once a removed person's card has gone, taking its Revoke all with it: the next card's Revoke
 * all, or the one before when it was the last, or the list (or its empty line) when nobody else can be removed. Only when focus was lost with the card, so a removal
 * that answers late does not pull focus from wherever the owner has moved on to.
 */
/**
 * Nowhere a keyboard can act from: the page itself, or the leaving question's button, which WebKit (unlike Chromium)
 * keeps focused while the sheet is inert and on its way out.
 */
function focusLost(): boolean {
  const active = document.activeElement
  return active === null || active === document.body || !active.isConnected || active.closest('[inert]') !== null
}

function useFocusAfterRemoval(
  users: ActiveAccessUser[],
  box: RefObject<HTMLDivElement | null>,
) {
  // Read when a removal answers, which may be long after the render that asked; by then the list may have changed.
  const latest = useRef(users)
  useLayoutEffect(() => {
    latest.current = users
  }, [users])
  const pending = useRef<{ removed: string; next: string | null } | null>(null)

  function noteRemoval(email: string) {
    const list = latest.current
    const at = list.findIndex((row) => row.email === email)
    // The owner's card has no Revoke all, so it is never where focus goes.
    const after = list.slice(at + 1).find((row) => !row.isOwner)
    const before = list.slice(0, Math.max(at, 0)).findLast((row) => !row.isOwner)
    pending.current = { removed: email, next: (after ?? before)?.email ?? null }
  }

  useLayoutEffect(() => {
    const move = pending.current
    if (!move || users.some((row) => row.email === move.removed)) return
    pending.current = null
    if (!focusLost()) return
    const selector = move.next === null ? '[data-empty]' : `[data-revoke="${CSS.escape(move.next)}"]`
    box.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [users, box])

  return noteRemoval
}

export function ActiveUsersSection({
  users,
  onChange,
}: {
  users: ActiveAccessUser[]
  // Takes an update, not a list: two writes can be in flight, and each must apply to the list as it is when it answers.
  onChange: Dispatch<SetStateAction<ActiveAccessUser[]>>
}) {
  const groupMeta = useAccessGroupMeta()
  const box = useRef<HTMLDivElement>(null)
  const noteRemoval = useFocusAfterRemoval(users, box)
  const [asked, setAsked] = useState<Asked | null>(null)

  // Asked here rather than on the card, so the question can leave over the card that Revoke all takes away. Each
  // question runs once: it leaves inert, and an answer that still reaches it while it goes finds it cleared.
  function onConfirm() {
    if (!asked) return
    setAsked(null)
    void asked.run()
  }

  function updateUserGroups(
    email: string,
    groups: ActiveAccessUser['groups'],
  ) {
    onChange((current) => current.map((row) => (row.email === email ? { ...row, groups } : row)))
  }

  function removed(email: string) {
    noteRemoval(email)
    onChange((current) => current.filter((other) => other.email !== email))
  }

  return (
    <div ref={box}>
      {users.length === 0 ? (
        <p className={styles.emptyHint} tabIndex={-1} data-empty>
          No active users yet.
        </p>
      ) : (
        <ul className={styles.requestList} tabIndex={-1} data-empty>
          {users.map((row) => (
            <ActiveUserItem
              key={row.email}
              row={row}
              groupMeta={groupMeta}
              onGroupsChange={updateUserGroups}
              onRevoked={removed}
              onAsk={setAsked}
            />
          ))}
        </ul>
      )}
      <RemoveAccessQuestion removal={asked?.removal ?? null} onConfirm={onConfirm} onCancel={() => setAsked(null)} />
    </div>
  )
}
