import { useMemo, type ReactNode } from 'react'
import { ConnectivityContext } from './connectivityContext'
import { useConnectivity } from './useConnectivity'

export function ConnectivityProvider({
  mayWrite = true,
  fromCache,
  catchingUp = false,
  snapshotAt,
  children,
}: {
  mayWrite?: boolean | undefined
  fromCache: boolean
  catchingUp?: boolean
  snapshotAt?: string
  children: ReactNode
}) {
  const online = useConnectivity()
  const onCopy = !online || fromCache
  const value = useMemo(
    () => ({
      online,
      onCopy,
      readOnly: onCopy || !mayWrite,
      barred: !mayWrite,
      catchingUp: online && fromCache && catchingUp,
      ...(snapshotAt ? { snapshotAt } : {}),
    }),
    [online, onCopy, mayWrite, fromCache, catchingUp, snapshotAt],
  )
  return <ConnectivityContext.Provider value={value}>{children}</ConnectivityContext.Provider>
}
