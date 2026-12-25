import { Disclosure } from '../Disclosure'
import styles from '../goals.module.css'

/** The line above a chart: what its euros are, then what to know to read it. */
export interface HintText {
  lead: string
  rest: string
}

/**
 * The line above a small chart. The hero has none: what its euros are is said with its title, and the rest is under the
 * chart behind "How to read this chart" (ChartHowToRead), so the plan's result is what is read first.
 */
export function ChartHint({ hint, isHero }: { hint: HintText | null; isHero: boolean }) {
  if (hint === null || isHero) return null
  return <p className={styles.chartHint}>{`${hint.lead} ${hint.rest}`}</p>
}

/**
 * Under the hero chart: what its marks mean and what the band is, word for word as it was above the chart, one tap
 * away. Nothing on a chart without a hint (a wide screen has its note under the legend instead).
 */
export function ChartHowToRead({ hint, isHero }: { hint: HintText | null; isHero: boolean }) {
  if (hint === null || !isHero) return null
  return (
    <div className={styles.howToRead}>
      <Disclosure title="How to read this chart">
        <p>{hint.rest}</p>
      </Disclosure>
    </div>
  )
}
