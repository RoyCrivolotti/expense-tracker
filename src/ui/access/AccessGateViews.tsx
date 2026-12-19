import type { LedgerSource } from '#src/data/dataSource.ts'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { ExpensesApp } from '../ExpensesApp'
import type { StandIn } from '../useLedgerOpen'
import { NoExpenseAccessScreen } from './NoExpenseAccessScreen'
import { RequestAccessScreen } from './RequestAccessScreen'
import { ToastsOf } from './ToastsOf'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'
import { allGroupsGranted } from '#src/domain/accessGroups.ts'

interface AllowedProps {
  access: AccessStatusResponse
  source: LedgerSource
  /** Set while `access` is what a saved copy says and not the server (`ExpensesAppProps.standIn`). */
  standIn?: StandIn
  /** Set where a refresh asks who is signed in first (`ExpensesAppProps.confirm`). */
  confirm?: (() => Promise<boolean>) | undefined
  onRefused?: () => void
}

export function AllowedAccessView({ access, source, standIn, confirm, onRefused }: AllowedProps) {
  if (lacksExpenseAccess(access)) return <NoExpenseAccessScreen email={access.account} />
  const ownerAccess =
    access.isOwner && access.pendingCount !== undefined ? { pendingCount: access.pendingCount } : undefined
  return (
    <ToastsOf apart={access.via === 'session'}>
      <ExpensesApp
        source={source}
        account={access.account}
        accountEmail={access.email}
        mayWrite={access.mayWrite}
        hubGrants={access.via === 'access' ? (access.groups ?? allGroupsGranted()) : null}
        standIn={standIn}
        confirm={confirm}
        onRefused={onRefused}
        {...(ownerAccess ? { ownerAccess } : {})}
      />
    </ToastsOf>
  )
}

/** Only the old address turns a person away or asks them to request access, and there the account is their address. */
export function DeniedAccessView({ access }: { access: AccessStatusResponse }) {
  return (
    <RequestAccessScreen
      email={access.account}
      initialAccess={{
        status: access.status,
        ...(access.requestedAt ? { requestedAt: access.requestedAt } : {}),
      }}
    />
  )
}
