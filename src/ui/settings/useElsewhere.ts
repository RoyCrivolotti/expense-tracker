import { useRef, type RefObject } from 'react'
import { devicePlatform } from '#src/config/device.ts'
import type { CaptureKeyInfo } from '#src/data/captureKeysApi.ts'
import type { NothingYet } from './CaptureSetupCheck'
import { connectedElsewhere, type PhoneState } from './captureConnect'
import type { Setup } from './SetupStep'

interface Elsewhere {
  /** The one phone that may be this one, to ask about. */
  ask?: CaptureKeyInfo
  /** More than one is connected and this may be one of them, which the steps say without asking. */
  several: boolean
  /** What the check says meanwhile, in place of "Not connected yet", which may be untrue. */
  nothingYet?: NothingYet
}

const SEVERAL: NothingYet = {
  title: 'Waiting for your first payment',
  body: 'Pay with your card; a small amount will do.',
}
const ASKING: NothingYet = { title: 'Not connected from here', body: 'Answer the question above first.' }

function read(
  { keys, notThis }: Setup,
  state: PhoneState,
): Elsewhere {
  const found = state === 'none' ? connectedElsewhere(devicePlatform(), keys) : undefined
  if (found === 'several') return { several: true, nothingYet: SEVERAL }
  if (!found || found.keyId === notThis) return { several: false }
  return { ask: found, several: false, nothingYet: ASKING }
}

/** What to say of phones another browser connected, while this one knows of none, and the answer when it asks. */
export function useElsewhere(
  setup: Setup,
  state: PhoneState,
): Elsewhere & {
  box: RefObject<HTMLDivElement | null>
  answer: (
    keyId: string,
    isThis: boolean,
  ) => void
} {
  const box = useRef<HTMLDivElement>(null)
  return {
    ...read(setup, state),
    box,
    answer: (
      keyId,
      isThis,
    ) => {
      setup.answer(keyId, isThis)
      // The button goes with its question, so the focus goes to what the answer changed. Without the scroll: the person is
      // at the top of the card, and that is where the question was.
      box.current?.focus({ preventScroll: true })
    },
  }
}
