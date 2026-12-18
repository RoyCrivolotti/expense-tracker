import { useState } from 'react'
import { formatCents } from '#src/engine/money.ts'
import type { SeedBillCard, SeedCardBill, TransactionSeed } from '../actions'
import { Presence } from '../components/Presence'
import { SeedNotice } from '../components/SeedNotice'
import { formatDayLabel, shortDayLabel } from '../format'
import { EXIT_MS, exitVars } from '../hooks/motion'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { useExit } from '../hooks/usePresence'
import { useToast } from '../hooks/useToast'
import { differenceLine, monthName } from './cardBillText'
import styles from './Review.module.css'
import { saveProblem } from '../saveProblem'

/** "Iberia Icon, December": a card as a choice, with the month it would pay. */
function choiceLabel(card: SeedBillCard): string {
  const { statement } = card
  return statement.kind === 'nothing' ? card.name : `${card.name}, ${monthName(statement.yearMonth)}`
}

/** The primary button's words for what the chosen card's statement allows. */
function primaryLabel(card: SeedBillCard): string {
  const { statement } = card
  if (statement.kind === 'to-pay') return `Mark ${monthName(statement.yearMonth)} paid`
  return statement.kind === 'paid' ? 'Remove, already paid' : 'Remove as card bill'
}

/** What the app knows of the chosen card's statement, and how the bank's charge compares with it. */
function StatementLines({ card, amountCents }: { card: SeedBillCard; amountCents: number }) {
  const format = useMoneyFormat()
  const { statement } = card
  if (statement.kind === 'nothing') return <p className={styles.billText}>Nothing logged on {card.name} to pay.</p>
  if (statement.kind === 'paid')
    return <p className={styles.billText}>Already marked paid on {shortDayLabel(statement.paidOn)}.</p>
  return (
    <>
      <p className={styles.billText}>
        {monthName(statement.yearMonth)} statement: <b>{formatCents(statement.totalCents, format)}</b> logged
      </p>
      <p className={styles.billText}>{differenceLine(amountCents, statement.totalCents, format)}</p>
    </>
  )
}

/** One tick per other payment that may be the same bill, all ticked: an unticked one stays waiting. */
function OtherRows({
  others,
  ticked,
  onTick,
}: {
  others: SeedCardBill['others']
  ticked: ReadonlySet<string>
  onTick: (
    id: string,
    on: boolean,
  ) => void
}) {
  return (
    <>
      {others.map((o) => (
        <label key={o.id} className={styles.questionRemember}>
          <input type="checkbox" checked={ticked.has(o.id)} onChange={(e) => onTick(o.id, e.target.checked)} />
          {o.label}
        </label>
      ))}
    </>
  )
}

interface BlockProps {
  bill: SeedCardBill
  onLeave: (following: TransactionSeed | undefined) => void
  /** Called once the server took "Not a card bill": the block leaves and the payment stays. */
  onNotBill: () => void
}

/** The card the list asked about is chosen for the person; with two, or by their own say-so, none is. */
const firstChoice = (bill: SeedCardBill) => (bill.asked && bill.cards.length === 1 ? bill.cards[0]! : null)

/** What the person has chosen in the block, and its two answers. A press while one is on its way does nothing. */
function useAnswers({ bill, onLeave, onNotBill }: BlockProps) {
  const { showToast } = useToast()
  const [card, setCard] = useState<SeedBillCard | null>(() => firstChoice(bill))
  const [paidOn, setPaidOn] = useState(bill.paidOn)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(bill.others.map((o) => o.id)))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const mark = () => {
    if (busy || !card) return
    setBusy(true)
    onLeave(bill.mark(card, paidOn, [...ticked]))
  }
  const notBill = () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    bill.notCardBill().then(
      () => {
        onNotBill()
        if (bill.merchant) showToast(`Won't ask about ${bill.merchant} again`, 'success')
      },
      (e: unknown) => {
        setProblem(saveProblem(e, 'Could not save that'))
        setBusy(false)
      },
    )
  }
  const tick = (
    id: string,
    on: boolean,
  ) => setTicked((was) => new Set([...was].filter((t) => t !== id).concat(on ? [id] : [])))
  return { card, setCard, paidOn, setPaidOn, ticked, tick, busy, problem, mark, notBill }
}

/** One button per card, none pressed until the person picks. */
function CardChoices({
  cards,
  card,
  onPick,
}: {
  cards: readonly SeedBillCard[]
  card: SeedBillCard | null
  onPick: (card: SeedBillCard) => void
}) {
  return (
    <div className={styles.seriesChoices}>
      {cards.map((c) => (
        <button
          key={c.accountId}
          type="button"
          className={`${styles.billCard} ${card?.accountId === c.accountId ? styles.billPicked : ''}`}
          aria-pressed={card?.accountId === c.accountId}
          onClick={() => onPick(c)}
        >
          {choiceLabel(c)}
        </button>
      ))}
    </div>
  )
}

/** The chosen card's statement, the day it is marked paid on when one is, and the other payments that go with it. */
function Chosen({ bill, answers }: { bill: SeedCardBill; answers: ReturnType<typeof useAnswers> }) {
  const { card, paidOn, setPaidOn } = answers
  if (!card) return null
  return (
    <>
      <StatementLines card={card} amountCents={bill.amountCents} />
      {card.statement.kind === 'to-pay' ? (
        <>
          <p className={styles.billText}>
            Paid on <b>{formatDayLabel(paidOn)}</b>
          </p>
          {bill.notice ? <SeedNotice notice={bill.notice} date={paidOn} onDate={setPaidOn} /> : null}
        </>
      ) : null}
      <OtherRows others={bill.others} ticked={answers.ticked} onTick={answers.tick} />
    </>
  )
}

/**
 * The block itself: which card, what is logged on its statement, the day it is marked paid, the other payments that
 * go with it, and the two answers. Nothing is sent until a button is pressed, and a second press does nothing.
 */
function Block(props: BlockProps) {
  const { bill } = props
  const { leaving, exitMs } = useExit()
  const answers = useAnswers(props)
  const { card, busy, problem } = answers
  const chosen = firstChoice(bill)
  return (
    <section
      className={`${styles.bill} ${leaving ? styles.billLeaving : ''}`}
      style={exitVars(leaving, exitMs)}
      inert={leaving}
      aria-label="Card bill"
    >
      <p className={styles.billHead}>
        <b>{chosen ? `Is this your ${chosen.name} bill?` : 'Which card is this bill for?'}</b>
      </p>
      {chosen ? null : <CardChoices cards={bill.cards} card={card} onPick={answers.setCard} />}
      <Chosen bill={bill} answers={answers} />
      {problem ? (
        <p role="alert" className={styles.error}>
          {problem}
        </p>
      ) : null}
      <div className={styles.duplicateActions}>
        <button type="button" className={styles.link} disabled={busy} onClick={answers.notBill}>
          Not a card bill
        </button>
        {card ? (
          <button type="button" className={styles.duplicateLink} disabled={busy} onClick={answers.mark}>
            {primaryLabel(card)}
          </button>
        ) : null}
      </div>
    </section>
  )
}

/**
 * Above the review view's fields, for a payment that is money out and a person with a deferred card: the block that
 * says it is a card's monthly bill and marks that statement paid instead of adding an expense. Open from the start
 * when the list asked about it; otherwise "This is a card bill" opens it with every card. "Not a card bill" sends the
 * answer, and the block leaves.
 */
export default function CardBillBlock({
  bill,
  onLeave,
}: {
  bill: SeedCardBill
  onLeave: (following: TransactionSeed | undefined) => void
}) {
  const [open, setOpen] = useState(bill.asked)
  const [answered, setAnswered] = useState(false)
  return (
    <>
      {open || answered ? null : (
        <button type="button" className={styles.link} onClick={() => setOpen(true)}>
          This is a card bill
        </button>
      )}
      <Presence show={open && !answered} exitMs={EXIT_MS.fold}>
        <Block bill={bill} onLeave={onLeave} onNotBill={() => setAnswered(true)} />
      </Presence>
    </>
  )
}
