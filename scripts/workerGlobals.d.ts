/**
 * The global names the server's code uses for D1, for the scripts that import it. Naming them one by one keeps the rest of
 * Cloudflare's globals (`Request`, `URL`) from replacing Node's in every script.
 */
import type { D1Database as Database, D1PreparedStatement as PreparedStatement } from '@cloudflare/workers-types'

declare global {
  type D1Database = Database
  type D1PreparedStatement = PreparedStatement
}
