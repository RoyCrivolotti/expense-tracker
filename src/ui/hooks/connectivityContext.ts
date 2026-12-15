import { createContext } from 'react'

export interface ConnectivityState {
  online: boolean
  /**
   * What is shown is not the server's: there is no network, or a saved copy is on screen. Nothing more can be read, so a
   * screen that reads as it is used shows what is held. It is not the same as `readOnly`: an account that may not write
   * is read-only with the server there to read from.
   */
  onCopy: boolean
  /** Nothing can be changed, on a copy or for an account that may not write. */
  readOnly: boolean
  /** The account may not write, whatever the network does. */
  barred: boolean
  /**
   * True while a saved copy is shown and the server's first answer is still on its way. Nothing can be changed yet
   * (`readOnly`), and nothing says the server could not be reached, which is not known.
   */
  catchingUp?: boolean
  snapshotAt?: string
}

export const ConnectivityContext = createContext<ConnectivityState>({
  online: true,
  onCopy: false,
  readOnly: false,
  barred: false,
})
