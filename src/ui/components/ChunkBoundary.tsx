import { Component, Suspense, useEffect, useState, type ReactNode } from 'react'
import { type Retry, leftByPress, reloadForPerson } from '../hooks/useReload'
import { LeaveGuardContext } from '../nav/leaveGuardContext'
import { forgetFailedParts } from './chunked'

/** How long a part may take before the person is told, and given the way on. It goes on loading meanwhile. */
export const PART_WAIT_MS = 15_000

/** A failure this soon after a press on the button is the answer to it. */
const ANSWERS_PRESS_MS = 30_000

interface ChunkBoundaryProps {
  /** What stands in the part of the page while its file is on its way. */
  loading?: ReactNode
  /** What stands there when the file does not come, or takes too long. */
  fallback: (retry: Retry) => ReactNode
  children: ReactNode
}

function Waiting({ loading, late }: { loading: ReactNode; late: ReactNode }) {
  const [isLate, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), PART_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])
  return isLate ? late : loading
}

/**
 * Keeps a failure in one lazily loaded part of the page to that part. A part that does not load (a dropped connection, or
 * a deploy that replaced the hashed file under a page that was already open) throws while it renders, and with nothing to
 * catch it React unmounts the whole app and leaves a blank page.
 *
 * Trying again first asks for the part in this page, which loses nothing. When that fails too only a reload can get it.
 */
export class ChunkBoundary extends Component<ChunkBoundaryProps, { failed: boolean; busy: boolean }> {
  static contextType = LeaveGuardContext
  declare context: React.ContextType<typeof LeaveGuardContext>
  state = { failed: false, busy: false }
  private askedAt = -Infinity
  private left: ReadonlySet<object> = new Set()
  private here = false

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidMount() {
    this.here = true
  }

  componentWillUnmount() {
    this.here = false
  }

  componentDidCatch() {
    if (Date.now() - this.askedAt < ANSWERS_PRESS_MS) void this.reload()
    this.askedAt = -Infinity
  }

  private askAgain: Retry['press'] = (event) => {
    if (this.state.busy) return
    this.left = leftByPress(event)
    if (!this.state.failed) {
      void this.reload()
      return
    }
    this.askedAt = Date.now()
    forgetFailedParts()
    this.setState({ failed: false })
  }

  private async reload() {
    this.setState({ busy: true })
    await reloadForPerson(this.context.guardLeave, this.left, () => this.here)
    this.setState({ busy: false })
  }

  render() {
    const { loading = null, fallback, children } = this.props
    const instead = fallback({ press: this.askAgain, busy: this.state.busy })
    if (this.state.failed) return instead
    return <Suspense fallback={<Waiting loading={loading} late={instead} />}>{children}</Suspense>
  }
}
