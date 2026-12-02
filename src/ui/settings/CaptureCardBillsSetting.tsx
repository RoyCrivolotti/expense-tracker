import { useCallback, useEffect, useState } from 'react'
import { fetchCardBillAnswers, forgetCardBillAnswer, type RememberedCardBill } from '#src/data/captureCardBillsApi.ts'
import { Card, SectionTitle } from '../components/primitives'
import tabStyles from '../tabs/tabs.module.css'
import keyStyles from './CaptureKeySetting.module.css'
import styles from './CaptureCardBillsSetting.module.css'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong'
}

/** The list, read again after each Forget so it shows what the server now holds. */
function useCardBillAnswers() {
  const [found, setFound] = useState<RememberedCardBill[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let current = true
    fetchCardBillAnswers().then(
      (list) => current && setFound(list),
      (e: unknown) => current && setError(messageOf(e)),
    )
    return () => {
      current = false
    }
  }, [version])

  const forget = useCallback(async (key: string) => {
    setBusy(true)
    setError(null)
    try {
      await forgetCardBillAnswer(key)
      setVersion((v) => v + 1)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }, [])
  return { found, error, busy, forget }
}

/**
 * The sender as the app keys it: folded to lower case, with words holding a digit dropped. Shown in capitals, as banks
 * write a merchant.
 */
const senderOf = (key: string) => key.toUpperCase()

/** What the answer says after the sender: the card a yes pays, or that it is not a card bill. */
function Answer({ remembered }: { remembered: RememberedCardBill }) {
  const sender = <span className={styles.sender}>{senderOf(remembered.key)}</span>
  if (remembered.answer === 'no') {
    return (
      <p className={styles.answer}>
        {sender}
        <span className={styles.aside}>: not a card bill</span>
      </p>
    )
  }
  const { card } = remembered
  return (
    <p className={styles.answer}>
      {sender} → {card === null ? <span className={styles.aside}>a deleted card</span> : card.name}
      {card !== null && !card.active ? <span className={styles.aside}> (archived)</span> : null}
    </p>
  )
}

/**
 * The senders the person said are, or are not, a card's bill (docs/CAPTURE-REVIEW.md, "A card's bill"), each with a
 * way to forget the answer. Hidden while there is none, as a list of nothing to undo says nothing.
 */
export function CaptureCardBillsSetting() {
  const { found, error, busy, forget } = useCardBillAnswers()
  if ((found === null || found.length === 0) && error === null) return null
  return (
    <>
      <SectionTitle>Card bills</SectionTitle>
      <Card>
        <div className={tabStyles.settingGroup}>
          <p className={tabStyles.settingHint}>
            Senders you told the app are, or are not, a card&rsquo;s bill. Forget makes it ask again next time.
          </p>
          {error ? (
            <p className={tabStyles.settingError} role="alert">
              {error}
            </p>
          ) : null}
          {found && found.length > 0 ? (
            <ul className={keyStyles.list}>
              {found.map((remembered) => (
                <li key={remembered.key} className={keyStyles.row}>
                  <Answer remembered={remembered} />
                  <button
                    type="button"
                    className={`${keyStyles.quiet} ${styles.forget}`}
                    disabled={busy}
                    aria-label={`Forget ${senderOf(remembered.key)}`}
                    onClick={() => void forget(remembered.key)}
                  >
                    Forget
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Card>
    </>
  )
}
