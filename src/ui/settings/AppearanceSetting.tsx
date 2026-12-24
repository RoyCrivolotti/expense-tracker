import type { ExpenseTheme } from '../hooks/useExpenseTheme'
import { SelectRow, SettingGroup } from './SettingRows'

const OPTIONS: { value: ExpenseTheme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export function AppearanceSetting({
  theme,
  onChange,
}: {
  theme: ExpenseTheme
  onChange: (next: ExpenseTheme) => void
}) {
  return (
    <SettingGroup>
      <SelectRow
        label="Appearance"
        value={theme}
        options={OPTIONS}
        onChange={(next) => onChange(OPTIONS.find((o) => o.value === next)?.value ?? theme)}
      />
    </SettingGroup>
  )
}
