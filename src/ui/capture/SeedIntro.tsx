import type { SeedIntro as Intro } from '../actions'
import styles from './Review.module.css'

/** Why the payment needs a look. One asked about under this says nothing when that is the only doubt. */
function Why({ reasons, asked }: Pick<Intro, 'reasons' | 'asked'>) {
  if (reasons.length === 0 && asked) return null
  return (
    <p className={styles.why}>
      {reasons.length > 0 ? (
        <>
          <b>Needs a look</b> because {reasons.join(', and ')}.
        </>
      ) : (
        'Nothing in doubt. Filled in the way you added it before.'
      )}
    </p>
  )
}

/**
 * What the review view opens with, above the fields: the bank's message as it arrived, one sentence on why the
 * payment needs a look.
 *
 * While a phone keyboard is up the box folds to its first line with the amount beside the day, leaving the room to
 * the field being typed in (see Review.module.css). The fold is all CSS: the text stays where a screen reader finds
 * it, which is why the amount, already in the message, is hidden from one.
 */
export default function SeedIntro({ intro }: { intro: Intro }) {
  return (
    <>
      <section className={styles.from} aria-label="From your bank" data-reveal-cover>
        <div className={styles.fromHead}>
          <small className={styles.fromWhen}>From your bank · {intro.arrived}</small>
          <b className={styles.fromAmount} aria-hidden>
            {intro.amount}
          </b>
        </div>
        <div className={styles.fromFold}>
          <div>
            {intro.message ? <p className={styles.fromMessage}>{intro.message}</p> : null}
            <Why reasons={intro.reasons} asked={intro.asked} />
          </div>
        </div>
      </section>
    </>
  )
}

/** The lines right above the fields: the monthly payment it looks like, a foreign amount. */
export function SeedNotes({ intro }: { intro: Intro }) {
  return (
    <>
      {intro.notes.map((note) => (
        <p key={note.text} className={note.warn ? styles.pairNote : styles.series}>
          {note.text}
        </p>
      ))}
    </>
  )
}
