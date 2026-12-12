import type { User } from '../users'

/** Reads of the people table. Nothing reads it on a request yet; sign-in is built on top of it. */
export interface UserRepository {
  findUser(id: number): Promise<User | null>
  /** The person whose data is keyed by `owner`, in either of its forms (`userKeyOf`). */
  findByOwner(owner: string): Promise<User | null>
}
