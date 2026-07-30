// Clerk JWT verification for resolveExternalToken.
// aion-worker already does this (same logic) — we replicate it here so the
// MCP server can validate bearer tokens without a round-trip to the worker.

interface JWKKey {
  kty: string; n: string; e: string; kid: string; alg: string; use: string;
}
interface JWKS { keys: JWKKey[] }

let jwksCache: JWKS | null = null;
let jwksCachedAt = 0;

export async function verifyClerkJWT(token: string, jwksUrl: string, issuer: string): Promise<string | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const header = JSON.parse(atob(parts[0])) as { kid?: string; alg?: string };
    if (!header.kid) return null;

    // Refresh JWKS at most once per 5 minutes
    const now = Date.now();
    if (!jwksCache || now - jwksCachedAt > 300_000) {
      const resp = await fetch(jwksUrl);
      if (!resp.ok) return null;
      jwksCache = await resp.json() as JWKS;
      jwksCachedAt = now;
    }

    const jwk = jwksCache.keys.find(k => k.kid === header.kid);
    if (!jwk) return null;

    const key = await crypto.subtle.importKey(
      "jwk", jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false, ["verify"]
    );

    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const sig = Uint8Array.from(atob(parts[2].replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, data);
    if (!valid) return null;

    const payload = JSON.parse(atob(parts[1])) as { sub?: string; iss?: string; exp?: number };
    if (payload.iss !== issuer) return null;
    if (payload.exp && payload.exp * 1000 < now) return null;
    return payload.sub ?? null;
  } catch {
    return null;
  }
}
