/** What one run of `npm run auth:remove-user` works with. */
import type { Env } from '#functions/_shared/env.ts'
import type { Exec } from '../freeMark/remoteD1'
import type { Request } from './args'
import type { PhotoList } from './photoList'

export interface Options {
  exec?: Exec
  log?: (line: string) => void
  fail?: (line: string) => void
  /** The operator's address, or undefined when it is not set up here. */
  operator?: () => string | undefined
  /**
   * The database's `FREE_MONTH_NOTE_KEY`, from the shell, for removing somebody whose free month began: their note is
   * written under it. Undefined refuses such a removal.
   */
  noteKey?: () => string | undefined
  /** Where the names of the photos are kept while they are being deleted. */
  lists?: string
}

/** Stops a run just before its batch, with every rule of `removeUser` passed. */
export class Stopped extends Error {
  readonly code: 1 | 2
  constructor(
    code: 1 | 2,
    message: string,
  ) {
    super(message)
    this.code = code
  }
}

/** What one run works with. */
export interface Run {
  using: Required<Options>
  request: Request
  env: Env
  list: PhotoList
}
