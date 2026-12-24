import { type FormEvent, useId, useState } from 'react'
import { signInWithCode } from './codeSignIn'
import { REVIEW_CODE_LABEL, REVIEW_LINK, REVIEW_SIGN_IN, codeProblemLine } from './signInWords'
import styles from './SignInScreen.module.css'

/**
 * Apple's reviewer's way in, drawn under the buttons and only while Keel takes a code: a link, and once it is pressed a
 * field for the code. It is below everything else, so opening it, and any line it says, moves no button. Off is said
 * with `aria-disabled`, as on the buttons, so a keyboard keeps its place.
 */
export function ReviewCode({ off }: { off: boolean }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [line, setLine] = useState<string | null>(null)
  const id = useId()

  if (!open) {
    return (
      <button type="button" className={styles.reviewLink} onClick={() => setOpen(true)}>
        {REVIEW_LINK}
      </button>
    )
  }

  const typed = code.trim()
  const sendOff = off || sending || typed === ''
  const send = (event: FormEvent) => {
    event.preventDefault()
    if (sendOff) return
    setSending(true)
    setLine(null)
    void signInWithCode(typed).then((problem) => {
      setSending(false)
      setLine(codeProblemLine(problem))
    })
  }

  return (
    <form className={styles.review} onSubmit={send}>
      <label className={styles.reviewLabel} htmlFor={id}>
        {REVIEW_CODE_LABEL}
      </label>
      <div className={styles.reviewRow}>
        <input
          id={id}
          className={styles.reviewField}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
        />
        <button type="submit" className={styles.reviewSend} aria-disabled={sendOff}>
          {REVIEW_SIGN_IN}
        </button>
      </div>
      <p className={styles.reviewLine} role="status">
        {line}
      </p>
    </form>
  )
}
