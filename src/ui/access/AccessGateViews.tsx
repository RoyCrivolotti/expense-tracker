import type { ExpenseDataSource } from '#src/data/dataSource.ts'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { ExpensesApp } from '../ExpensesApp'
import { NoExpenseAccessScreen } from './NoExpenseAccessScreen'
import { RequestAccessScreen } from './RequestAccessScreen'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'
import { allGroupsGranted } from '#src/domain/accessGroups.ts'

export function AllowedAccessView({ access, source }: { access: AccessStatusResponse; source: ExpenseDataSource }) {
  if (lacksExpenseAccess(access)) return <NoExpenseAccessScreen email={access.email} />
  const ownerAccess =
    access.isOwner && access.pendingCount !== undefined ? { pendingCount: access.pendingCount } : undefined
  return (
    <ExpensesApp
      source={source}
      accountEmail={access.email}
      hubGrants={access.groups ?? allGroupsGranted()}
      {...(ownerAccess ? { ownerAccess } : {})}
    />
  )
}

export function DeniedAccessView({ access }: { access: AccessStatusResponse }) {
  return (
    <RequestAccessScreen
      email={access.email}
      initialAccess={{
        status: access.status,
        ...(access.requestedAt ? { requestedAt: access.requestedAt } : {}),
      }}
    />
  )
}
