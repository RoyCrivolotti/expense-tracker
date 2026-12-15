import { useMemo, useState } from 'react'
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
  view: View,
  ...props
}: ExpensesAppProps & {
  ledger: LedgerSource
  view: typeof ExpensesAppView
}) {
  const { standIn, onRefused } = props
  const confirm = standIn?.confirm ?? props.confirm
  const data = useLedgerData(ledger, { owner: props.account, standIn, confirm, onRefused })
  // The lists of a ledger read in pages are longer than a request may name, so its writes to the API are the ones that split them.
  const source = useMemo(
    () => (props.source === apiDataSource ? withLedgerWrites(props.source) : props.source),
    [props.source],
  )
  useBackgroundErrorToast(data.backgroundError, data.reload)
  // With no word from the server on who is signed in, or a word that can have changed, trying again would end where it
  // did: the server is asked too.
  const again = () => {
    void confirm?.()
    data.reload()
  }
  const shown = data.status === 'error' && confirm ? { ...data, reload: again } : data
  return <View {...props} source={source} data={shown} />
}

/**
 * The app over a ledger read in parts. The session's own first read says whether the ledger can be opened
 * (`refusingOversizedMonth`), so nothing is read ahead of it and a saved copy can show while it is on its way; a read
 * that failed is not the first, so the one Try again makes is checked in its turn. It is handed the app's view rather
 * than importing it, since `ExpensesApp.tsx` imports this file.
 */
export function LedgerExpensesApp({ view, ...props }: ExpensesAppProps & { view: typeof ExpensesAppView }) {
  const [oversizedMonth, setOversizedMonth] = useState<string | null>(null)
  const { source } = props
  const ledger = useMemo(() => refusingOversizedMonth(source, setOversizedMonth), [source])
  if (oversizedMonth !== null) return <OversizedMonthScreen month={oversizedMonth} />
  return <LedgerApp {...props} ledger={ledger} view={view} />
}
