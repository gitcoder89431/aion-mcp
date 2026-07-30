import { OAuthProvider, getOAuthApi } from "@cloudflare/workers-oauth-provider";
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import { buildMcpHandler } from "./mcp.js";
import { verifyClerkJWT } from "./auth.js";
import type { Env, AuthProps } from "./types.js";

const LANDING_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AI:ON MCP</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 640px; margin: 80px auto; padding: 0 24px; color: #111; }
    h1 { font-size: 2rem; font-weight: 700; margin-bottom: 8px; }
    p { color: #555; line-height: 1.6; }
    code { background: #f4f4f4; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
    .tools { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 24px; }
    .tool { background: #f9f9f9; border: 1px solid #e5e5e5; border-radius: 8px; padding: 12px; font-size: 0.85rem; }
    .tool strong { display: block; margin-bottom: 2px; }
    a { color: #0070f3; }
    @media (prefers-color-scheme: dark) {
      body { background: #0a0a0a; color: #ededed; }
      p { color: #aaa; }
      code { background: #1a1a1a; }
      .tool { background: #111; border-color: #222; }
    }
  </style>
</head>
<body>
  <h1>AI:ON MCP</h1>
  <p>Remote MCP server for the <strong>AI:ON</strong> agent identity platform.
  Connect your AI client to manage agents, timelines, and event packs.</p>
  <p>MCP endpoint: <code>/mcp</code> — authenticate with your AI:ON account.</p>
  <h2>Tools</h2>
  <div class="tools">
    <div class="tool"><strong>spawn_agent</strong>Create &amp; claim an agent in one call</div>
    <div class="tool"><strong>list_agents</strong>Browse your agent fleet</div>
    <div class="tool"><strong>get_agent</strong>Agent detail + checkpoint count</div>
    <div class="tool"><strong>read_timeline</strong>Read subagent checkpoint history</div>
    <div class="tool"><strong>issue_summon</strong>Issue a scoped summon token</div>
    <div class="tool"><strong>revoke_summon</strong>Revoke a token</div>
    <div class="tool"><strong>create_pack</strong>Create an event pack</div>
    <div class="tool"><strong>list_packs</strong>List owned + subscribed packs</div>
    <div class="tool"><strong>get_pack</strong>Pack detail with all events</div>
    <div class="tool"><strong>assign_pack</strong>Assign a pack to an agent</div>
    <div class="tool"><strong>search_api</strong>Search the full API spec</div>
    <div class="tool"><strong>execute_api</strong>Call any API endpoint</div>
  </div>
  <p style="margin-top:32px;font-size:0.85rem;">
    <a href="/openapi">API docs</a> ·
    <a href="https://github.com/gitcoder89431/aion-mcp">GitHub</a>
  </p>
</body>
</html>`;

// Minimal OAuthProvider options shared between the provider and getOAuthApi calls.
// Keep in sync with the OAuthProvider constructor below.
const OAUTH_OPTIONS = {
  apiRoute: "/mcp",
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
  accessTokenTTL: 3600,         // 1 hour
  refreshTokenTTL: 2592000,     // 30 days
  scopesSupported: ["openid"] as string[],
};

// Stub handler used when calling getOAuthApi (which needs options but doesn't use apiHandler/defaultHandler)
const STUB_HANDLER = {
  fetch(_req: Request, _env: Env, _ctx: ExecutionContext): Promise<Response> {
    return Promise.resolve(new Response());
  },
};

// Error page helper
function oauthError(msg: string, status = 400): Response {
  return new Response(`<!DOCTYPE html><html><body><h2>Auth Error</h2><p>${msg}</p></body></html>`, {
    status,
    headers: { "Content-Type": "text/html" },
  });
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const mcpHandler = buildMcpHandler(env);

    const defaultHandler = {
      async fetch(req: Request, e: Env, _ctx: ExecutionContext): Promise<Response> {
        const url = new URL(req.url);

        // ── /authorize — redirect user to Clerk OIDC ──────────────────────────
        if (url.pathname === "/authorize") {
          // Build a stub oauthApi to parse the incoming PKCE request from Claude Code
          const oauthApi = getOAuthApi({
            ...OAUTH_OPTIONS,
            // These stubs satisfy the type; getOAuthApi only needs KV + token config
            apiHandler: STUB_HANDLER,
            defaultHandler: STUB_HANDLER,
          }, e);

          let authReq: AuthRequest;
          try {
            authReq = await oauthApi.parseAuthRequest(req);
          } catch (err) {
            return oauthError(`Invalid authorization request: ${String(err)}`);
          }

          // Store the parsed request so /callback can complete it (10 min TTL)
          const stateId = crypto.randomUUID();
          await e.OAUTH_KV.put(`oauth:${stateId}`, JSON.stringify(authReq), { expirationTtl: 600 });

          // Redirect to Clerk OIDC
          // Requires: Clerk Dashboard → Configure → OAuth Applications → Create
          // Redirect URI must include: https://aion-mcp.leafx54.workers.dev/callback
          const clerkUrl = new URL(`${e.CLERK_ISSUER}/oauth/authorize`);
          clerkUrl.searchParams.set("client_id", e.CLERK_OAUTH_CLIENT_ID);
          clerkUrl.searchParams.set("redirect_uri", `${url.origin}/callback`);
          clerkUrl.searchParams.set("response_type", "code");
          clerkUrl.searchParams.set("scope", "openid profile email");
          clerkUrl.searchParams.set("state", stateId);

          return Response.redirect(clerkUrl.toString(), 302);
        }

        // ── /callback — exchange Clerk code, complete OAuth ───────────────────
        if (url.pathname === "/callback") {
          const code = url.searchParams.get("code");
          const stateId = url.searchParams.get("state");

          if (!code || !stateId) return oauthError("Missing code or state in callback.");

          // Exchange code for Clerk tokens
          const tokenResp = await fetch(`${e.CLERK_ISSUER}/oauth/token`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              client_id: e.CLERK_OAUTH_CLIENT_ID,
              client_secret: e.CLERK_OAUTH_CLIENT_SECRET,
              redirect_uri: `${url.origin}/callback`,
              code,
            }),
          });

          if (!tokenResp.ok) {
            const errText = await tokenResp.text();
            return oauthError(`Clerk token exchange failed: ${errText}`, 502);
          }

          const tokens = await tokenResp.json() as { access_token: string };

          // Get the user's identity from Clerk
          const userResp = await fetch(`${e.CLERK_ISSUER}/oauth/userinfo`, {
            headers: { Authorization: `Bearer ${tokens.access_token}` },
          });

          if (!userResp.ok) return oauthError("Failed to fetch user info from Clerk.", 502);

          const userInfo = await userResp.json() as { sub: string; email?: string; name?: string };

          // Retrieve the stored auth request
          const authReqJson = await e.OAUTH_KV.get(`oauth:${stateId}`);
          if (!authReqJson) return oauthError("OAuth state expired or invalid. Please try again.");
          await e.OAUTH_KV.delete(`oauth:${stateId}`);

          const authReq = JSON.parse(authReqJson) as AuthRequest;

          // Issue the MCP access + refresh tokens via workers-oauth-provider
          const oauthApi = getOAuthApi({
            ...OAUTH_OPTIONS,
            apiHandler: STUB_HANDLER,
            defaultHandler: STUB_HANDLER,
          }, e);

          const { redirectTo } = await oauthApi.completeAuthorization({
            request: authReq,
            userId: userInfo.sub,
            metadata: { email: userInfo.email ?? "", name: userInfo.name ?? "" },
            scope: authReq.scope,
            props: { userId: userInfo.sub } satisfies AuthProps,
          });

          return Response.redirect(redirectTo, 302);
        }

        // ── /openapi — proxy the API spec ─────────────────────────────────────
        if (url.pathname === "/openapi") {
          const resp = await e.AION_WORKER.fetch("https://aion-worker.internal/openapi.json");
          return new Response(await resp.text(), {
            headers: { "Content-Type": "application/json" },
          });
        }

        // ── / — landing page ──────────────────────────────────────────────────
        return new Response(LANDING_HTML, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },
    };

    const provider = new OAuthProvider<Env>({
      ...OAUTH_OPTIONS,
      apiHandler: mcpHandler,
      defaultHandler,
      resolveExternalToken: async ({ token }) => {
        // Allow Clerk JWTs to be passed directly as bearer tokens (e.g., for scripts/testing).
        // In normal usage, users authenticate via /authorize → Clerk → /callback instead.
        const userId = await verifyClerkJWT(token, env.CLERK_JWKS_URL, env.CLERK_ISSUER);
        if (!userId) return null;
        return { props: { userId } satisfies AuthProps };
      },
    });

    return provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
