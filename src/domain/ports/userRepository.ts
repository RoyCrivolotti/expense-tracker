import type { User } from '../users'

/** What became of starting a ledger: this call did it, it had been done, or the person is not there any more. */
export type StartOutcome = 'started' | 'already' | 'gone'

/**
 * The free month a start gives: when it began, and the clock (`not_entitled_since`) it leaves, null while it runs. A
 * start that gives no month, the review person's, has no begin and its clock set to the start.
 */
export interface MonthAtStart {
  beganAt: string | null
  notEntitledSince: string | null
}

/** The people table: who somebody is, and the one thing they say of themselves in it, that they start a ledger. */
export interface UserRepository {
  findUser(id: number): Promise<User | null>
  /** The person whose data is keyed by `owner`, in either of its forms (`userKeyOf`). */
  findByOwner(owner: string): Promise<User | null>
  /**
   * Notes once that the person started their ledger, when, which version of the terms they accepted by it, and their
   * free month, all in one write.
   */
  startLedger(
    id: number,
    at: Date,
    termsVersion: string,
    month: MonthAtStart,
  ): Promise<StartOutcome>
}
