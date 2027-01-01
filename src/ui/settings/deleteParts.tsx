import { useRef, type ReactNode, type RefObject } from 'react'
import { ProviderButton } from '../access/SignInPanel'
import { opening, type Provider } from '../access/signInWords'
import confirm from '../components/ConfirmSheet.module.css'
import { NoticeRoom } from '../components/Notice'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { BEFORE_TRIP, CANCEL, CONTINUE, confirmWith, problemLine, type DeleteProblem } from './deleteWords'
import { useScrollEdges } from './useScrollEdges'
import styles from './DeleteAccount.module.css'

export type Heading = RefObject<HTMLHeadingElement | null>

export function Title({ heading, children }: { heading: Heading; children: string }) {
  return (
    <h2 id="delete-title" ref={heading} tabIndex={-1} className={`${confirm.title} ${styles.title}`}>
      {children}
    </h2>
  )
}

/** Room over the buttons for every line that can come, so that none moves them (`NoticeRoom`). */
export function Problems({
  problem,
  room,
  provider,
}: {
  problem: DeleteProblem | null
  room: readonly DeleteProblem[]
  provider: Provider
}) {
  return (
    <div className={styles.room}>
      <NoticeRoom
        line={problem && problemLine(problem, provider)}
        room={room.map((each) => problemLine(each, provider))}
        noticeOf={(line) => ({ lines: [line] })}
      />
    </div>
  )
}

/**
 * The part of a sheet that scrolls when the screen is too short, between its title and the part that stays
 * (`ConfirmFrame`'s `split`): nothing goes under the buttons. A line at an edge says something is out of sight there.
 */
export function Scrolling({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const { above, below } = useScrollEdges(box)
  return (
    <div ref={box} className={styles.scrolls} data-above={above || undefined} data-below={below || undefined}>
      <div>{children}</div>
    </div>
  )
}

/** Where `ConfirmSheet.module.css` centres a sheet rather than raising it from the foot of the screen. */
const CENTRED = '(min-width: 560px)'

type First = { provider: Provider; email: string | null } | null

/** The address to confirm with, what went wrong, and the buttons, under what scrolls. */
export function Confirming({
  first,
  reviewer,
  pressed,
  problem,
  onConfirm,
  onCancel,
}: {
  first: First
  /** Apple's reviewer, who has no trip to make: Continue goes on to the last question. */
  reviewer: boolean
  pressed: boolean
  problem: DeleteProblem | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const provider = first?.provider ?? 'google'
  // Where the sheet rises from the foot of the screen, a line that comes grows it upward and the buttons stay where they
  // are; centred, it would push them down, so there the room for it is kept from the start.
  const centred = useMediaQuery(CENTRED)
  return (
    <div className={styles.stays}>
      {reviewer ? null : <p className={styles.confirmWith}>{confirmWith(provider, first?.email ?? null)}</p>}
      <Problems problem={problem} room={centred && !reviewer ? BEFORE_TRIP : []} provider={provider} />
      <div className={styles.trip}>
        {reviewer ? (
          <button type="button" className={confirm.confirm} onClick={onConfirm}>
            {CONTINUE}
          </button>
        ) : (
          <ProviderButton provider={provider} off={pressed || first === null} onPress={onConfirm} />
        )}
        <button type="button" className={confirm.cancel} aria-disabled={pressed} onClick={onCancel}>
          {CANCEL}
        </button>
      </div>
      <p className={styles.opening} role="status">
        {first && pressed ? opening(first.provider) : null}
      </p>
    </div>
  )
}
