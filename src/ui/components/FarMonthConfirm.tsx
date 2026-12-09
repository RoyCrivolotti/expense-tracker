import { EXIT_MS } from '../hooks/motion'
import { ConfirmSheet } from './ConfirmSheet'
import { PresenceValue } from './Presence'
import type { FarMonthAsk } from './useFarMonthAsk'

/** The question itself, in the shared sheet: Save goes ahead, Go back returns to the form as it was. */
export function FarMonthConfirm({ far, onSave }: { far: FarMonthAsk; onSave: () => void }) {
  return (
    <PresenceValue value={far.question} exitMs={EXIT_MS.sheet}>
      {(held) => (
        <ConfirmSheet
          title={held.title}
          message={held.message}
          confirmLabel="Save"
          cancelLabel="Go back"
          onConfirm={() => {
            far.close()
            onSave()
          }}
          onCancel={far.close}
        />
      )}
    </PresenceValue>
  )
}
