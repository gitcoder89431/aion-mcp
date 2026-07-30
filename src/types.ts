export interface Env {
  OAUTH_KV: KVNamespace;
  AION_WORKER: Fetcher;
  CLERK_JWKS_URL: string;
  CLERK_ISSUER: string;
  CLERK_OAUTH_CLIENT_ID: string;      // Clerk Dashboard → OAuth Applications
  CLERK_OAUTH_CLIENT_SECRET: string;  // Clerk Dashboard → OAuth Applications
  COOKIE_ENCRYPTION_KEY: string;
  AION_MCP_SECRET: string;            // shared secret for service-to-aion-worker calls
}

// Props injected into tool handlers via getMcpAuthContext().props.
// Set by both the Clerk OIDC callback and resolveExternalToken.
export interface AuthProps {
  userId: string;
}
