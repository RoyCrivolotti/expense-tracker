import type { ExpenseModel } from '../useExpenseData'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { chunked } from '../components/chunked'
import { ScreenUnavailable } from '../components/ChunkFallbacks'

// Their own chunks, fetched when the Capture view opens: nothing else in Settings talks to the capture routes, and the
// budget check measures them apart from the rest of the app.
const captureSetupSetting = chunked(
  () => import('./CaptureSetupSetting'),
  (m) => m.CaptureSetupSetting,
)
const captureKeySetting = chunked(
  () => import('./CaptureKeySetting'),
  (m) => m.CaptureKeySetting,
)
const captureCardsSetting = chunked(
  () => import('./CaptureCardsSetting'),
  (m) => m.CaptureCardsSetting,
)
const captureMutedSetting = chunked(
  () => import('./CaptureMutedSetting'),
  (m) => m.CaptureMutedSetting,
)
const captureCardBillsSetting = chunked(
  () => import('./CaptureCardBillsSetting'),
  (m) => m.CaptureCardBillsSetting,
)
const captureDiagnosticsSetting = chunked(
  () => import('./CaptureDiagnosticsSetting'),
  (m) => m.CaptureDiagnosticsSetting,
)
const pushSetting = chunked(
  () => import('./PushSetting'),
  (m) => m.PushSetting,
)

/**
 * Everything about capturing payments from a bank app's notifications, in the order a person meets it: what to do
 * once (the steps, then the key they ask for), what to choose (notifications), and what is only looked at later.
 */
export function CaptureView({ model }: { model: ExpenseModel }) {
  return (
    <ChunkBoundary fallback={(retry) => <ScreenUnavailable retry={retry} />}>
      <captureSetupSetting.Component />
      <captureKeySetting.Component />
      <pushSetting.Component />
      <captureCardsSetting.Component model={model} />
      <captureMutedSetting.Component />
      <captureCardBillsSetting.Component />
      <captureDiagnosticsSetting.Component />
    </ChunkBoundary>
  )
}
