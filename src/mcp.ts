import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp";
import { z } from "zod";
import { registerAgentTools } from "./tools/agents.js";
import { registerPackTools } from "./tools/packs.js";
import { workerFetch, type WorkerAuth } from "./client.js";
import type { AuthProps, Env } from "./types.js";

// Module-level cache persists across requests within the same Worker instance
let cachedSpec: unknown = null;

export function buildMcpHandler(env: Env) {
  const handler = createMcpHandler((_ctx) => {
    const server = new McpServer({ name: "aion-mcp", version: "1.0.0" });
    registerAgentTools(server, env.AION_WORKER, env.AION_MCP_SECRET);
    registerPackTools(server, env.AION_WORKER, env.AION_MCP_SECRET);
    registerOpenApiTools(server, env.AION_WORKER, env.AION_MCP_SECRET);
    return server;
  });

  return {
    fetch(request: Request, _env: Env, ctx: ExecutionContext): Promise<Response> {
      return handler(request, _env, ctx);
    },
  };
}

// OpenAPI tool pair — search the spec then execute any endpoint.
// Complements the curated tools for any endpoint not covered by named tools.
function registerOpenApiTools(server: McpServer, worker: Fetcher, serviceSecret: string) {
  async function getSpec(): Promise<unknown> {
    if (cachedSpec) return cachedSpec;
    const resp = await worker.fetch("https://aion-worker.internal/openapi.json");
    cachedSpec = await resp.json();
    return cachedSpec;
  }

  server.registerTool("search_api", {
    description: "Search the aion-worker OpenAPI spec. Use before execute_api to understand available endpoints, schemas, and response shapes. Pass a keyword to filter (e.g. 'checkpoint', 'pack', 'summon').",
    inputSchema: {
      query: z.string().optional().describe("Keyword to filter paths. Omit to list all paths."),
    },
  }, async (args) => {
    const spec = await getSpec() as { paths?: Record<string, unknown> };
    if (!spec?.paths) return text("Could not load spec.");

    const q = args.query?.toLowerCase();
    const filtered = Object.entries(spec.paths)
      .filter(([path, ops]) => !q || path.includes(q) || JSON.stringify(ops).toLowerCase().includes(q))
      .reduce<Record<string, unknown>>((acc, [k, v]) => { acc[k] = v; return acc; }, {});

    return text(JSON.stringify({ paths: filtered }, null, 2));
  });

  server.registerTool("execute_api", {
    description: "Execute any aion-worker API endpoint. Use search_api first to find the path and schema. Auth is automatic from your session.",
    inputSchema: {
      method: z.enum(["GET", "POST", "PATCH", "DELETE"]),
      path: z.string().describe("API path, e.g. /v1/agents/agt_abc/checkpoints"),
      body: z.record(z.string(), z.unknown()).optional().describe("Request body for POST/PATCH."),
      summon_token: z.string().optional().describe("Pass an st_ token to call agent-scoped endpoints instead of owner JWT."),
    },
  }, async (args) => {
    const ctx = getMcpAuthContext();
    const props = ctx?.props as AuthProps | undefined;
    if (!props && !args.summon_token) return text("Error: Not authenticated", true);

    const auth: WorkerAuth = args.summon_token
      ? { type: "bearer", token: args.summon_token }
      : { type: "service", userId: props!.userId, secret: serviceSecret };
    const { data, status } = await workerFetch(worker, auth, args.method, args.path, args.body);

    const body = JSON.stringify(data, null, 2);
    const out = body.length > 6000 ? body.slice(0, 6000) + "\n\n[truncated — use pagination]" : body;
    return text(`HTTP ${status}\n\n${out}`);
  });
}

function text(t: string, isError = false) {
  return { content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true as const } : {}) };
}
