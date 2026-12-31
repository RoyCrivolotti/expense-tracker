import { useCallback, useRef, useState } from 'react'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions } from '../actions'
import { buildImportCsvTemplate, describeExportCsvColumns, EXPORT_CSV_TYPES } from '#src/domain/data/exportCsvFormat.ts'
import { parseExportCsv, type ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import importStyles from './ImportDataSection.module.css'
import { ImportProgress } from './ImportProgress'
import { useImportRows } from './useImportRows'
import { ActionRow, SettingFooter, SettingGroup } from './SettingRows'

interface ImportDataSectionProps {
  model: ExpenseModel
  actions: ExpenseActions
}

function downloadTemplateCsv(): void {
  const blob = new Blob([buildImportCsvTemplate()], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'expenses-import-template.csv'
  a.click()
  URL.revokeObjectURL(url)
}
/** What the file must hold, under the Import rows. */
function ImportGuide() {
  const types = EXPORT_CSV_TYPES.join(', ')
  return (
    <p className={importStyles.guide}>
      Set up your categories and accounts first: the file must use their names. The easiest way is to export from
      Settings, edit that file and import it. Its columns must stay exactly these: {describeExportCsvColumns()}.{' '}
      <code>type</code> is one of {types}. <code>amount_cents</code> is a whole number of cents, above zero except on an{' '}
      <code>investment</code> row, where a negative amount is a withdrawal.
    </p>
  )
}
export function ImportDataSection({ model, actions }: ImportDataSectionProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<ParseExportResult | null>(null)
  const { progress, done, stopped, notes, dismiss, confirm, clear } = useImportRows(actions, result, setResult)

  const onFile = useCallback(
    async (file: File) => {
      clear()
      const text = await file.text()
      setResult(parseExportCsv(text, model.dataset))
    },
    [clear, model.dataset],
  )

  const working = notes.length > 0 || (!result && progress !== null) || result !== null || done !== null

  return (
    <>
      <SettingGroup title="Import">
        <ActionRow opens disabled={progress !== null} onClick={() => inputRef.current?.click()}>
          Choose CSV file
        </ActionRow>
        <ActionRow onClick={downloadTemplateCsv}>Download template</ActionRow>
      </SettingGroup>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        className={importStyles.fileInput}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void onFile(file)
          e.target.value = ''
        }}
      />
      {working && (
        <ImportProgress
          notes={notes}
          result={result}
          progress={progress}
          stopped={stopped}
          done={done}
          onDismiss={dismiss}
          onConfirm={() => void confirm()}
        />
      )}
      {/* Under the result, so what a chosen file did shows straight under the rows and not past the guide. */}
      <SettingFooter>
        <ImportGuide />
      </SettingFooter>
    </>
  )
}
