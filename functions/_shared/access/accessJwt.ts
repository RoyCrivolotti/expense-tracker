import { refuseToken, verifyRs256Token } from '../jwt/rs256Token'

/** What the Access application is configured as: the team's hostname and the application's audience tag. */
export interface AccessJwtConfig {
  /** `<team>.cloudflareaccess.com`, no scheme. */
  teamDomain: string
  /** The Access application's AUD tag. */
  audience: string
}

/** The key a token names, or null when the team publishes none by that id. */
export type KeyForId = (
  teamDomain: string,
  keyId: string,
) => Promise<CryptoKey | null>

const REFUSAL_LOG = 'access: refused a request identity'

/**
 * Verifies the `Cf-Access-Jwt-Assertion` token Cloudflare Access adds to a request: RS256 only, signed by a key the
 * team publishes, for this application, from this team, not expired. Returns the lowercased email it carries. The
 * header that carries the same address unsigned is only believed when the two agree.
 */
export async function verifyAccessJwt(
  token: string,
  config: AccessJwtConfig,
  keyFor: KeyForId,
  nowSeconds: number = Date.now() / 1000,
): Promise<string> {
  const claims = await verifyRs256Token(
    token,
    (keyId) => keyFor(config.teamDomain, keyId),
    {
      issuers: [`https://${config.teamDomain}`],
      audiences: [config.audience],
      checkIssuedAt: false,
      logAs: REFUSAL_LOG,
    },
    nowSeconds,
  )
  if (typeof claims.email !== 'string' || claims.email.trim() === '') refuseToken(REFUSAL_LOG, 'token carries no email')
  return claims.email.trim().toLowerCase()
}
