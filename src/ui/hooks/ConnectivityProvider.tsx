import { useMemo, type ReactNode } from 'react'
import { ConnectivityContext } from './connectivityContext'
import { useConnectivity } from './useConnectivity'

export function ConnectivityProvider({
  fromCache,
  catchingUp = false,
  snapshotAt,
  children,
}: {
  fromCache: boolean
  catchingUp?: boolean
  snapshotAt?: string
  children: ReactNode
}) {
  const online = useConnectivity()
  const value = useMemo(
    () => ({
      online,
      readOnly: !online || fromCache,
      catchingUp: online && fromCache && catchingUp,
      ...(snapshotAt ? { snapshotAt } : {}),
    }),
    [online, fromCache, catchingUp, snapshotAt],
  )
  return <ConnectivityContext.Provider value={value}>{children}</ConnectivityContext.Provider>
}
