/**
 * The global names the server's code uses for D1, R2, mail and keys, for the scripts that import it. Naming them one by
 * one keeps the rest of Cloudflare's globals (`Request`, `URL`) from replacing Node's in every script.
 */
import type { webcrypto } from 'node:crypto'
import type {
  D1Database as Database,
  D1PreparedStatement as PreparedStatement,
  R2Bucket as Bucket,
  R2ObjectBody as ObjectBody,
  SendEmail as Mail,
} from '@cloudflare/workers-types'

declare global {
  type D1Database = Database
  type D1PreparedStatement = PreparedStatement
  /** A file's bytes come as Node's stream here, since the server's code hands them on as the global `ReadableStream`. */
  type R2Bucket = Omit<Bucket, 'get'> & {
    get: (key: string) => Promise<(Omit<ObjectBody, 'body'> & { body: ReadableStream }) | null>
  }
  type SendEmail = Mail
  type CryptoKey = webcrypto.CryptoKey
}
