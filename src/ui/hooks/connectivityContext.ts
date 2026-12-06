import { createContext } from 'react'

export interface ConnectivityState {
  online: boolean
  readOnly: boolean
  /**
   * True while a saved copy is shown and the server's first answer is still on its way. Nothing can be changed yet
   * (`readOnly`), and nothing says the server could not be reached, which is not known.
   */
  catchingUp?: boolean
  snapshotAt?: string
}

export const ConnectivityContext = createContext<ConnectivityState>({
  online: true,
  readOnly: false,
})
