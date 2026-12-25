import { useEffect, useRef } from 'react'
import { DOUBLE_TAP_MS } from '../capture/doubleTap'
import { ConfirmFrame } from '../components/ConfirmSheet'
import confirm from '../components/ConfirmSheet.module.css'
import { Notice } from '../components/Notice'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { giveFocusBack } from './focusBack'
import {
  CANT_CHECK_LINE,
  CANT_CHECK_SHEET,
  NOT_NOW,
  SHEET_TITLE,
  UNREACHABLE,
  nothingFound,
  sheetText,
} from './sheetWords'
import { BUTTON, type Place } from './subscriptionWords'
import type { Looked, SheetKind } from './useSubscriptionActs'
import styles from './SubscriptionNotice.module.css'

/** What [I've subscribed] found, said under it until it is pressed again. */
export function LookedLine({ looked, first }: { looked: Looked; first: Place['first'] }) {
  return (
    <div role="status" className={looked ? styles.looked : undefined}>
      <PresenceValue value={looked} exitMs={EXIT_MS.fold}>
        {(found) => (
          <Notice
            lines={found === 'nothing' ? nothingFound(first) : [found === 'unanswered' ? CANT_CHECK_LINE : UNREACHABLE]}
          />
        )}
      </PresenceValue>
    </div>
  )
}

/**
 * In a browser, where nothing is sold: where to buy, and the way to say it is done. While Keel can't check the
 * subscription there is, anywhere: that it can't, and the way to ask again, never a purchase.
 */
export function WhereToBuy({
  kind,
  first,
  looked,
  onSubscribed,
  onClose,
  returnTo = null,
}: {
  kind: SheetKind
  first: Place['first']
  looked: Looked
  onSubscribed: () => void
  onClose: () => void
  /** The button pressed for the sheet, which has focus back once the sheet has gone and it can take it. */
  returnTo?: HTMLElement | null
}) {
  const checking = kind === 'cant-check'
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [])
  useEffect(() => () => giveFocusBack(returnTo), [returnTo])
  // The second tap of a double tap on what opened the sheet lands on the shade around it while it slides in: that is
  // no answer, and closing on it would say "Not saved" before the person had read the sheet. Escape and Not now still
  // close it at once.
  const onShade = (tap?: unknown) => {
    const tapped = typeof tap === 'object' && tap !== null && 'detail' in tap && Number(tap.detail) > 0
    if (tapped && performance.now() - shownAt.current < DOUBLE_TAP_MS) return
    onClose()
  }
  return (
    // Over whatever form a change was pressed in, which does not know of it: Escape and Tab are this sheet's alone.
    <ConfirmFrame onCancel={onShade} labelledBy="buy-title" describedBy="buy-text" long overAll>
      <h2 id="buy-title" className={confirm.title}>
        {checking ? CANT_CHECK_SHEET.title : SHEET_TITLE}
      </h2>
      <p id="buy-text" className={confirm.message}>
        {checking ? CANT_CHECK_SHEET.text : sheetText(first)}
      </p>
      <LookedLine looked={looked} first={first} />
      <div className={confirm.actions}>
        <button type="button" className={confirm.cancel} onClick={onClose}>
          {NOT_NOW}
        </button>
        <button type="button" className={confirm.confirm} onClick={onSubscribed}>
          {checking ? BUTTON['try-again'] : BUTTON.subscribed}
        </button>
      </div>
    </ConfirmFrame>
  )
}
