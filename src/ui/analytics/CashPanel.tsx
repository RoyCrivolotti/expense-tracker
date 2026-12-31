import type { ExpenseActions } from '../actions'
import type { ExpenseModel } from '../expenseModel'
import { Card } from '../components/primitives'
import { useIsMobile } from '../hooks/useIsMobile'
import { CashView } from './cash/CashView'
import { YearlyOverviewTable } from './YearlyOverviewTable'
import { YearlyOverviewMobile } from './mobile/YearlyOverviewMobile'
import tableStyles from './analytics.module.css'

/** The yearly paid-flow ledger lives with Cash: its running balance is a cash number. */
function YearlySection({ model }: { model: ExpenseModel }) {
  const isMobile = useIsMobile()
  return (
    <Card title="Yearly overview" className={tableStyles.tableCard}>
      <p className={tableStyles.note}>
        What came in and went out each month. Card charges stay in the Forecast column until their statement is paid.
      </p>
      {isMobile ? <YearlyOverviewMobile model={model} /> : <YearlyOverviewTable model={model} />}
    </Card>
  )
}

/** Do my numbers match reality? Cash is paid-basis by nature, so no basis toggle here. */
export function CashPanel({
  model,
  month,
  openMonth,
  actions,
}: {
  model: ExpenseModel
  month: string
  /** The budget month under way (rollover-aware). */
  openMonth: string
  actions?: ExpenseActions | undefined
}) {
  return (
    <>
      <CashView model={model} month={month} openMonth={openMonth} actions={actions} />
      <YearlySection model={model} />
    </>
  )
}
