/**
 * Checks that Cloudflare Access let a request through.
 *
 * Access signs who is asking and adds it as a header. `ctx.access` would be
 * shorter, but a Worker with static assets doesn't get it.
 */
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface AccessSettings {
  /** `<team>.cloudflareaccess.com` */
  teamDomain: string;
  /** The audience tag of the Access application. */
  audience: string;
}

let remote: { teamDomain: string; keys: JWTVerifyGetKey } | undefined;

/** The team's public keys, fetched when needed and kept while the Worker stays in memory. */
function teamKeys(teamDomain: string): JWTVerifyGetKey {
  if (remote?.teamDomain !== teamDomain) {
    remote = { teamDomain, keys: createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`)) };
  }
  return remote.keys;
}

/** False for anything but a valid identity, and for everything while the settings are missing. */
export async function isSignedIn(
  request: Request,
  { teamDomain, audience }: AccessSettings,
  keys?: JWTVerifyGetKey,
): Promise<boolean> {
  const identity = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!teamDomain || !audience || !identity) return false;
  try {
    await jwtVerify(identity, keys ?? teamKeys(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    return true;
  } catch (error) {
    if (error instanceof errors.JOSEError) {
      console.warn(`Access identity refused: ${error.code}`);
      return false;
    }
    throw error;
  }
}
