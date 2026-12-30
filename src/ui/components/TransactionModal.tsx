import type { Transaction } from '#src/types.ts'
import type { ExpenseActions, TransactionSeed } from '../actions'
import type { ExpenseModel } from '../expenseModel'
import { BatchTransactionForm } from './BatchTransactionForm'
import { Modal } from './Modal'
import { useReviewSheet } from './reviewPages'
import { ModalForms, SheetPager, type FormShared } from './TransactionModalForms'
import { AddMultipleButton, ModalGuards } from './transactionModalParts'
import { installmentNote, titleFor, useDraftGuards, useModalModes } from './transactionModalState'
import { usePopoverTrapPause } from '../hooks/usePopoverTrapPause'

interface Props {
  model: ExpenseModel
  actions: ExpenseActions
  editing: Transaction | null
  seed?: TransactionSeed | undefined
  hint?: string | undefined
  onClose: () => void
}

export function TransactionModal({ model, actions, editing, seed, hint, onClose }: Props) {
  // The flag, date and month pickers portal out of this Modal and run their own
  // focus traps, so this Modal's trap must stand down while any of them is open.
  const [popoverOpen, setPopoverOpen] = usePopoverTrapPause()
  const { mode, setMode, formView, setFormView, canBatch } = useModalModes(editing, seed)
  const guards = useDraftGuards(onClose)
  // Set while working through captured payments: each one shown keeps its form until the sheet closes.
  const sheet = useReviewSheet(seed, actions.onAdd, guards.setSingleDirty)
  const form: FormShared = {
    model,
    actions,
    editing,
    onClose,
    view: formView,
    onViewChange: setFormView,
    onTrapPausedChange: setPopoverOpen,
    onPartialSaveChange: guards.setStranded,
    onUnsureChange: guards.setUnsure,
    onLeaveUnanswered: guards.modalOnClose,
  }
  return (
    <Modal
      title={titleFor(editing, mode, formView, seed?.recommendationId !== undefined)}
      subtitle={hint ?? installmentNote(editing, model)}
      onClose={guards.modalOnClose}
      onBack={backFor(formView, mode, setFormView, guards.unsure === null ? setMode : undefined)}
      trapPaused={guards.confirming || guards.discardingOther || popoverOpen}
      headerExtra={<SheetPager sheet={sheet} seed={seed} view={formView} pickerOpen={popoverOpen} />}
    >
      {canBatch && <BatchPart form={form} guards={guards} shown={mode === 'batch'} onOpen={() => setMode('batch')} />}
      <ModalForms
        sheet={sheet}
        seed={seed}
        hidden={canBatch && mode === 'batch'}
        onDirtyChange={guards.setSingleDirty}
        form={form}
      />
      <ModalGuards
        guards={guards}
        onClose={onClose}
        onKeepOtherDraft={() => {
          guards.setDiscardingOther(false)
          setMode('single')
        }}
      />
    </Modal>
  )
}

/** Adding several at once: the way in, and its form, which keeps what is typed while the single form is on screen. */
function BatchPart({
  form,
  guards,
  shown,
  onOpen,
}: {
  form: FormShared
  guards: ReturnType<typeof useDraftGuards>
  shown: boolean
  onOpen: () => void
}) {
  return (
    <>
      {/*
       * Not shown on the installment step: that is a sub-page of the single
       * form, whose header carries its own title and Back arrow, and leaving
       * it from there used to throw the sub-navigation away without saying so.
       * BatchTransactionForm below stays mounted regardless, so hiding the
       * button costs no draft.
       */}
      {form.view === 'fields' && !shown && guards.unsure === null && <AddMultipleButton onClick={onOpen} />}
      <BatchTransactionForm
        model={form.model}
        actions={form.actions}
        onClose={guards.closeFromBatch}
        hidden={!shown}
        onDirtyChange={guards.setBatchDirty}
        onUnsureChange={(what) => guards.setUnsure('batch', what)}
        onLeaveUnanswered={guards.modalOnClose}
        onTrapPausedChange={form.onTrapPausedChange}
      />
    </>
  )
}

/** The header's Back arrow: from the installment step to its form, and from the batch form to adding one. */
function backFor(
  formView: 'fields' | 'installment',
  mode: 'single' | 'batch',
  setFormView: (view: 'fields' | 'installment') => void,
  /** Absent while what the batch form sent may be saved: the single form beside it could send the same again. */
  setMode: ((mode: 'single' | 'batch') => void) | undefined,
): (() => void) | undefined {
  if (mode === 'batch') return setMode && (() => setMode('single'))
  if (formView === 'installment') return () => setFormView('fields')
  return undefined
}
