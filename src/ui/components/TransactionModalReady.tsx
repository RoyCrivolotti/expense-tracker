import type { ComponentProps } from 'react'
import { useSeedParts } from './seedParts'
import { TransactionModal } from './TransactionModal'

/** The add and edit form as the app opens it: with everything it can come to need already here. */
export function TransactionModalReady(props: ComponentProps<typeof TransactionModal>) {
  useSeedParts(props.seed)
  return <TransactionModal {...props} />
}
