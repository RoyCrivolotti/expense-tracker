import type { Account, Category, ExpenseSettings } from '#src/types.ts'
import { resolveDefaultAccountId } from '#src/data/defaultAccount.ts'
import { resolveInvestmentCategoryId } from '#src/data/investmentCategory.ts'
import { SelectRow, SettingGroup } from './SettingRows'

interface DefaultAccountSettingProps {
  accounts: Account[]
  categories: Category[]
  settings: ExpenseSettings
  onChange: (patch: Partial<ExpenseSettings>) => void
}

/**
 * What the new-transaction form starts from: the account it pre-selects, and the category
 * every investment is filed under, in both directions, which the form then locks.
 */
export function DefaultAccountSetting({ accounts, categories, settings, onChange }: DefaultAccountSettingProps) {
  const active = accounts.filter((a) => a.active)
  const value = resolveDefaultAccountId(accounts, settings)
  const activeCategories = categories.filter((c) => c.active)
  const investmentCategory = resolveInvestmentCategoryId(categories, settings)

  return (
    <SettingGroup
      title="New transactions"
      footer={
        <p>
          Every Invest and Withdraw transaction is filed under this category; the form locks it so investments never
          land in a spending category.
        </p>
      }
    >
      <SelectRow
        label="Default account"
        value={String(value)}
        options={active.map((a) => ({ value: String(a.id), label: a.name }))}
        onChange={(id) => onChange({ defaultAccountId: Number(id) })}
      />
      <SelectRow
        label="Category for investments"
        value={investmentCategory === null ? '' : String(investmentCategory)}
        options={[
          { value: '', label: 'Not set' },
          ...activeCategories.map((c) => ({ value: String(c.id), label: c.name })),
        ]}
        onChange={(id) => onChange({ investmentCategoryId: id === '' ? null : Number(id) })}
      />
    </SettingGroup>
  )
}
