import { useContext } from 'react'
import { SessionContext } from '../access/sessionContext'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { chunked } from '../components/chunked'

/** A chunk of its own: the old address, where Cloudflare Access signs people in, never asks for it. */
const notice = chunked(
  () => import('./SubscriptionNotice'),
  (found) => found.SubscriptionNotice,
)

/**
 * The place at the head of every tab where the subscription is spoken of. Empty at the old address, which has no
 * subscription. Its chunk comes as soon as a session is there, which is when it is first drawn.
 */
export function SubscriptionSlot({
  dashboard,
  empty,
  openExport,
}: {
  dashboard: boolean
  empty: boolean
  openExport: () => void
}) {
  const session = useContext(SessionContext)
  if (!session) return null
  return (
    <ChunkBoundary fallback={() => null}>
      <notice.Component session={session} dashboard={dashboard} empty={empty} openExport={openExport} />
    </ChunkBoundary>
  )
}
