import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiDataSource } from '../data/apiDataSource'
import { withLedgerWrites } from '../data/apiLedgerWrites'
import { type Chosen, chooseLedger } from '../data/chooseLedger'
import type { LedgerSource } from '../data/dataSource'
import { AppLoadingSkeleton } from './components/AppLoadingSkeleton'
import type { ExpensesAppProps, ExpensesAppView } from './ExpensesApp'
import { useBackgroundErrorToast } from './hooks/useBackgroundErrorToast'
import { OversizedMonthScreen } from './OversizedMonthScreen'
import { useLedgerData } from './useLedgerData'

/** What the app is showing: `checking` until the choice is made, and then what `chooseLedger` made of it. */
type Choice = 'checking' | Chosen

function LedgerApp({
  ledger,
  onStartAgain,
  view: View,
  ...props
}: ExpensesAppProps & {
  ledger: LedgerSource
  onStartAgain: () => void
  view: typeof ExpensesAppView
}) {
  const data = useLedgerData(ledger, { owner: props.accountEmail })
  // The lists of a ledger read in pages are longer than a request may name, so its writes to the API are the ones that split them.
  const source = useMemo(
    () => (props.source === apiDataSource ? withLedgerWrites(props.source) : props.source),
    [props.source],
  )
  useBackgroundErrorToast(data.backgroundError, data.reload)
  // Nothing is open after a failure, so Try again starts over from the choice, which checks what it reads.
  const shown = data.status === 'error' ? { ...data, reload: onStartAgain } : data
  return <View {...props} source={source} data={shown} />
}

/**
 * The app over a ledger read in parts. It lives in its own chunk and is handed the app's view rather than importing it:
 * a lazy chunk that imports its entry makes the bundler split shared code into more files loaded at startup.
 */
export default function LedgerExpensesApp({ view, ...props }: ExpensesAppProps & { view: typeof ExpensesAppView }) {
  const [choice, setChoice] = useState<Choice>('checking')
  const [attempt, setAttempt] = useState(0)
  const { source } = props
  useEffect(() => {
    let alive = true
    void chooseLedger(source).then((next) => alive && setChoice(next))
    return () => {
      alive = false
    }
  }, [source, attempt])
  const startAgain = useCallback(() => {
    setChoice('checking')
    setAttempt((n) => n + 1)
  }, [])
  if (choice === 'checking') return <AppLoadingSkeleton label="Loading expenses" />
  if ('oversizedMonth' in choice) return <OversizedMonthScreen month={choice.oversizedMonth} />
  return <LedgerApp {...props} ledger={choice.ledger} onStartAgain={startAgain} view={view} />
}
