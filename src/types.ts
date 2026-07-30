export interface Env {
  OAUTH_KV: KVNamespace;
  AION_WORKER: Fetcher;  // Service Binding — avoids same-zone workers.dev restriction
  CLERK_JWKS_URL: string;
  CLERK_ISSUER: string;
  COOKIE_ENCRYPTION_KEY: string;
}

// Props injected into tool handlers via getMcpAuthContext().props
// after successful Clerk JWT validation
export interface AuthProps {
  userId: string;
  clerkJwt: string;
}
