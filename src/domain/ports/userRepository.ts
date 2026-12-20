import type { User } from '../users'

/** What became of starting a ledger: this call did it, it had been done, or the person is not there any more. */
export type StartOutcome = 'started' | 'already' | 'gone'

/** The people table: who somebody is, and the one thing they say of themselves in it, that they start a ledger. */
export interface UserRepository {
  findUser(id: number): Promise<User | null>
  /** The person whose data is keyed by `owner`, in either of its forms (`userKeyOf`). */
  findByOwner(owner: string): Promise<User | null>
  /** Notes once that the person started their ledger, when, and which version of the terms they accepted by it. */
  startLedger(
    id: number,
    at: Date,
    termsVersion: string,
  ): Promise<StartOutcome>
}
