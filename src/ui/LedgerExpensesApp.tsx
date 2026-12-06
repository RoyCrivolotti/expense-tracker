import { useCallback, useMemo, useState } from 'react'
import { apiDataSource } from '../data/apiDataSource'
import { withLedgerWrites } from '../data/apiLedgerWrites'
import type { LedgerSource } from '../data/dataSource'
import { refusingOversizedMonth } from '../data/oversizedMonth'
import type { ExpensesAppProps, ExpensesAppView } from './ExpensesApp'
import { useBackgroundErrorToast } from './hooks/useBackgroundErrorToast'
import { OversizedMonthScreen } from './OversizedMonthScreen'
import { useLedgerData } from './useLedgerData'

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
  // Nothing is open after a failure, so Try again starts over, which checks what it reads.
  const shown = data.status === 'error' ? { ...data, reload: onStartAgain } : data
  return <View {...props} source={source} data={shown} />
}

/**
 * The app over a ledger read in parts. The session's own first read says whether the ledger can be opened
 * (`refusingOversizedMonth`), so nothing is read ahead of it. It is handed the app's view rather than importing it,
 * since `ExpensesApp.tsx` imports this file.
 */
export function LedgerExpensesApp({ view, ...props }: ExpensesAppProps & { view: typeof ExpensesAppView }) {
  const [oversizedMonth, setOversizedMonth] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { source } = props
  // A new source for each attempt, so that Try again opens a new session.
  const ledger = useMemo(() => refusingOversizedMonth(source, setOversizedMonth), [source, attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  const startAgain = useCallback(() => setAttempt((n) => n + 1), [])
  if (oversizedMonth !== null) return <OversizedMonthScreen month={oversizedMonth} />
  return <LedgerApp {...props} ledger={ledger} onStartAgain={startAgain} view={view} />
}
