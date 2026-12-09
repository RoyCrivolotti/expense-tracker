import type { MouseEvent } from 'react'
import type { SeedNameOption, SeedNames } from '../actions'
import styles from './Review.module.css'

/** The form's description field, from a button inside the same form. */
function descriptionOf(button: HTMLElement): HTMLInputElement | null {
  const labels = [...(button.closest('form')?.querySelectorAll('label') ?? [])]
  return labels.find((label) => label.textContent?.startsWith('Description'))?.querySelector('input') ?? null
}

/**
 * The names a captured payment could go under, offered in the add form: the monthly charge it fits, and what its shop
 * was saved as before. Picking one fills the description and its category and nothing else, and saves nothing: the
 * person still presses Add. "and N more" only moves to the description field, where typing finds the rest.
 */
export default function NameChoice({ names, onPick }: { names: SeedNames; onPick: (option: SeedNameOption) => void }) {
  const toDescription = (e: MouseEvent<HTMLButtonElement>) => descriptionOf(e.currentTarget)?.focus()
  return (
    <div className={styles.series} role="group" aria-label="Names this could go under">
      <p className={styles.seriesText}>Names this could go under. A tap fills in the name and category.</p>
      <div className={styles.seriesChoices}>
        {names.options.map((o) => (
          <button
            key={o.description}
            type="button"
            className={styles.link}
            aria-label={`Fill in as ${o.description}${o.detail ? `, ${o.detail}` : ''}`}
            onClick={() => onPick(o)}
          >
            {o.detail ? `${o.description} · ${o.detail}` : o.description}
          </button>
        ))}
        {names.more > 0 && (
          <button
            type="button"
            className={styles.link}
            aria-label={`${names.more} more, go to the description to type one`}
            onClick={toDescription}
          >
            and {names.more} more
          </button>
        )}
      </div>
    </div>
  )
}
