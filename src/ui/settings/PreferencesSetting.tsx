import { useState } from 'react'
import type { ExpenseSettings } from '#src/types.ts'
import { formatCents, resolveMoneyFormat } from '#src/engine/index.ts'
import { DayOfMonthInput } from '../components/DayOfMonthInput'
import { CURRENCIES, CURRENCY_DISPLAY_ONLY_HINT, NUMBER_STYLES } from './moneyOptions'
import { PickerRow, SelectRow, SettingGroup, ValueRow } from './SettingRows'

interface Props {
  settings: ExpenseSettings
  onChange: (patch: Partial<ExpenseSettings>) => void | Promise<void>
}

/** The sample a number style shows, without the words that explain it, for the row's value. */
function sample(label: string): string {
  return label.split(' (')[0] ?? label
}

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c.code, label: c.label }))
const NUMBER_OPTIONS = NUMBER_STYLES.map((n) => ({ value: n.locale, label: n.label, short: sample(n.label) }))

/** Owner-wide currency, number format, and budget-month start day. */
export function PreferencesSetting({ settings, onChange }: Props) {
  const format = resolveMoneyFormat(settings.currencyCode, settings.numberLocale)
  const preview = formatCents(1234567, format)

  return (
    <>
      <SettingGroup title="Money & months" footer={<p>{CURRENCY_DISPLAY_ONLY_HINT}</p>}>
        <SelectRow
          label="Currency"
          value={settings.currencyCode}
          options={CURRENCY_OPTIONS}
          onChange={(code) => void onChange({ currencyCode: code })}
        />
        <SelectRow
          label="Number format"
          value={settings.numberLocale}
          options={NUMBER_OPTIONS}
          onChange={(locale) => void onChange({ numberLocale: locale })}
        />
        <ValueRow label="Preview">{preview}</ValueRow>
      </SettingGroup>
      <SettingGroup
        footer={
          <p>
            From this day of the month, new spending counts in the next month&apos;s budget. Choose 1 for calendar
            months. Transactions you already have stay as they are.
          </p>
        }
      >
        <RolloverDayRow settings={settings} onChange={onChange} />
      </SettingGroup>
    </>
  )
}

function RolloverDayRow({ settings, onChange }: Props) {
  // The day just picked, shown until the save comes back. Bound straight to
  // `settings` the field kept the old day on screen for the whole round trip,
  // which read as the tap not having registered.
  const [pendingDay, setPendingDay] = useState<number | null>(null)
  const rolloverDay = pendingDay ?? settings.budgetRolloverDay
  const chooseRolloverDay = (day: number) => {
    if (day === rolloverDay) return
    setPendingDay(day)
    // Cleared whether the save worked or not: on failure the field falls back to the saved day.
    // A later pick keeps its own pending value when an earlier save finishes after it.
    void Promise.resolve(onChange({ budgetRolloverDay: day })).finally(() =>
      setPendingDay((current) => (current === day ? null : current)),
    )
  }

  return (
    <PickerRow
      label="Budget month starts on day"
      control={(className) => (
        <DayOfMonthInput
          value={rolloverDay}
          ariaLabel="Budget month starts on day"
          onChange={chooseRolloverDay}
          className={className}
        />
      )}
    />
  )
}
