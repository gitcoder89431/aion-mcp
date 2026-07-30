import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { buildMcpHandler } from "./mcp.js";
import { verifyClerkJWT } from "./auth.js";
import type { Env, AuthProps } from "./types.js";

// Landing page served at / for humans visiting the MCP server URL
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
    <div class="tool"><strong>spawn_agent</strong>Create & claim an agent in one call</div>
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

// Default handler: landing page + /openapi proxy
const defaultHandler: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/openapi") {
      const resp = await env.AION_WORKER.fetch("https://aion-worker.internal/openapi.json");
      return new Response(await resp.text(), {
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(LANDING_HTML, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
};

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const mcpHandler = buildMcpHandler(env);

    const provider = new OAuthProvider<Env>({
      // /mcp requires a valid token; all other routes go to defaultHandler
      apiRoute: "/mcp",
      apiHandler: mcpHandler,
      defaultHandler,

      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",

      accessTokenTTL: 3600,        // 1 hour
      refreshTokenTTL: 2592000,    // 30 days
      scopesSupported: ["openid"],

      // resolveExternalToken: validates a Clerk JWT passed directly as bearer.
      // This is the bridge from Clerk (used by aion-worker) to our MCP tokens.
      // When an MCP client connects and the bearer token is a Clerk JWT (not one
      // of our own issued tokens), we verify it here and inject userId + jwt into
      // the tool context via props.
      resolveExternalToken: async ({ token }) => {
        const userId = await verifyClerkJWT(token, env.CLERK_JWKS_URL, env.CLERK_ISSUER);
        if (!userId) return null;
        return {
          props: {
            userId,
            clerkJwt: token,  // passed through to tool handlers via getMcpAuthContext()
          } satisfies AuthProps,
        };
      },
    });

    return provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
