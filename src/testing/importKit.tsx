import { act, fireEvent, render } from '@testing-library/react'
import { vi } from 'vitest'
import { EXPORT_CSV_HEADER } from '#src/domain/data/exportCsvFormat.ts'
import { parseExportCsv, type ParsedExportRow } from '#src/domain/data/parseExportCsv.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { AccountOwnerContext } from '#src/ui/hooks/accountOwner.ts'
import { ToastProvider } from '#src/ui/hooks/ToastProvider.tsx'
import { ImportDataSection } from '#src/ui/settings/ImportDataSection.tsx'
import { makeActions } from './makeActions'
import { syntheticLedger } from './syntheticLedger'

const dataset = syntheticLedger({ months: 1, perMonth: 1, seed: 1 })
const category = dataset.categories[0]!.name
const account = dataset.accounts[0]!.name

/** A file of `n` rows in the export format, each with a description of its own. Those in `unreadable` are skipped. */
export function csvOf(
  n: number,
  unreadable: number[] = [],
): string {
  const lines = Array.from(
    { length: n },
    (_, i) =>
      `,2026-01-05,2026-01,Import ${i + 1},${unreadable.includes(i + 1) ? 'No such category' : category},${account},expense,${100 + i},posted,0,`,
  )
  return [EXPORT_CSV_HEADER, ...lines].join('\n')
}

/** The rows of `csvOf(n)`. */
export const rowsOf = (n: number): ParsedExportRow[] => parseExportCsv(csvOf(n), dataset).rows

export async function chooseFile(
  container: HTMLElement,
  text: string,
): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  const file = new File([text], 'import.csv', { type: 'text/csv' })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) })
  await act(() => {
    fireEvent.change(input, { target: { files: [file] } })
    return Promise.resolve()
  })
}

/** The section as `owner` has it open. */
export function renderSection(
  createTransactions: (inputs: NewTransaction[]) => Promise<void>,
  owner?: string,
) {
  const actions = makeActions({ createTransactions: vi.fn(createTransactions) })
  const view = render(
    <AccountOwnerContext value={owner}>
      <ToastProvider>
        <ImportDataSection model={buildExpenseModel(dataset)} actions={actions} />
      </ToastProvider>
    </AccountOwnerContext>,
  )
  return { ...view, createTransactions: actions.createTransactions as ReturnType<typeof vi.fn> }
}
