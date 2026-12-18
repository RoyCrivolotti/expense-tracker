import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { chunked } from '../components/chunked'
import { RetryButton } from '../components/ChunkFallbacks'
import { Modal } from '../components/Modal'
import { Presence } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import type { Retry } from '../hooks/useReload'
import { GUIDE_TITLE } from '#src/guide/guideTitle.ts'
import { GuideContext, type GuideOpener } from './guideContext'

// Its own chunk, fetched when the guide is first opened: most sessions never open it.
const guideSheet = chunked(
  () => import('./GuideSheet'),
  (m) => m.default,
)

/** What stands in when the sheet's file cannot be fetched (a dropped connection, or a deploy that replaced it under an open page). */
function GuideUnavailable({ retry, onClose }: { retry: Retry; onClose: () => void }) {
  return (
    <Modal title={GUIDE_TITLE} onClose={onClose} holdsReload={false}>
      <p>The guide could not be loaded. Check your connection, then reload the app and try again.</p>
      <RetryButton retry={retry}>Reload</RetryButton>
    </Modal>
  )
}

/**
 * Holds whether the guide is open, and offers `useGuide()` to the screens that link to it. The sheet is kept by
 * `Presence`, so closing it plays its exit however it was closed.
 */
export function GuideHost({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const openGuide = useCallback(() => setOpen(true), [])
  const value = useMemo<GuideOpener>(() => ({ open: openGuide }), [openGuide])
  return (
    <GuideContext value={value}>
      {children}
      <Presence show={open} exitMs={EXIT_MS.sheet}>
        <ChunkBoundary fallback={(retry) => <GuideUnavailable retry={retry} onClose={() => setOpen(false)} />}>
          <guideSheet.Component onClose={() => setOpen(false)} />
        </ChunkBoundary>
      </Presence>
    </GuideContext>
  )
}
