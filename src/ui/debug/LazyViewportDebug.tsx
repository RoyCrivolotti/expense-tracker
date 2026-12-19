import { ChunkBoundary } from '../components/ChunkBoundary'
import { chunked } from '../components/chunked'
import { viewportDebugRequested } from './viewportProbe'

const viewportDebug = chunked(
  () => import('./ViewportDebug'),
  (m) => m.ViewportDebug,
)

export function LazyViewportDebug() {
  if (!viewportDebugRequested()) return null
  return (
    <ChunkBoundary fallback={() => null}>
      <viewportDebug.Component />
    </ChunkBoundary>
  )
}
