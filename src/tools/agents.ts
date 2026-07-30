import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { workerFetch, workerError } from "../client.js";
import { getMcpAuthContext } from "agents/mcp";
import type { AuthProps } from "../types.js";

const ALL_SCOPES = [
  "agent:read", "checkpoint:read", "checkpoint:write",
  "note:write", "pack:read", "context:read",
] as const;

export function registerAgentTools(server: McpServer, worker: Fetcher, serviceSecret: string) {
  function svcAuth(props: AuthProps) {
    return { type: "service" as const, userId: props.userId, secret: serviceSecret };
  }

  function authProps(): AuthProps | undefined {
    return getMcpAuthContext()?.props as AuthProps | undefined;
  }

  // spawn_subagent — POST /v1/me/agents
  server.registerTool("spawn_subagent", {
    description: "Spawn a subordinate agent on behalf of the authorized user. Creates a claimed_active agent and returns a scoped TTL summon token. Store the summon_token — it is the subagent's operating credential and is shown once.",
    inputSchema: {
      display_name: z.string().max(64).optional().describe("Short label for this agent."),
      description: z.string().max(280).optional().describe("Role or purpose of this subagent."),
      session_label: z.string().max(64).optional().describe("Label for the auto-issued summon token."),
      scopes: z.array(z.enum(ALL_SCOPES)).optional().describe("Scopes for the summon token. Defaults to all scopes."),
      ttl_seconds: z.number().int().min(60).max(2592000).optional().describe("Summon token TTL in seconds. Default 86400."),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "POST", "/v1/me/agents", {
      display_name: args.display_name,
      description: args.description,
      session_label: args.session_label,
      scopes: args.scopes,
      ttl_seconds: args.ttl_seconds ?? 86400,
    });
    if (status !== 201) return err(workerError(status, data));
    return ok(data);
  });

  // list_agents — GET /v1/me/agents
  server.registerTool("list_agents", {
    description: "List all agents you own. Shows status, checkpoint_count, claimed_at.",
    inputSchema: {
      limit: z.number().int().min(1).max(200).default(50).optional(),
      offset: z.number().int().min(0).default(0).optional(),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "GET",
      `/v1/me/agents?limit=${args.limit ?? 50}&offset=${args.offset ?? 0}`);
    if (status !== 200) return err(workerError(status, data));
    return ok(data);
  });

  // get_agent — GET /v1/me/agents/:id
  server.registerTool("get_agent", {
    description: "Get a single owned agent by ID. Includes checkpoint_count.",
    inputSchema: { agent_id: z.string().describe("Agent ID (agt_...).") },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "GET", `/v1/me/agents/${args.agent_id}`);
    if (status !== 200) return err(workerError(status, data));
    return ok(data);
  });

  // read_timeline — GET /v1/agents/:id/checkpoints via summon token
  // Uses bearer auth (not service auth) because summon tokens are agent-scoped
  server.registerTool("read_timeline", {
    description: "Read a subagent's checkpoint history via its summon token. Parse STATUS: from the last checkpoint to know current state (working|blocked|complete).",
    inputSchema: {
      agent_id: z.string().describe("Agent ID (agt_...)."),
      summon_token: z.string().describe("The st_ summon token issued at spawn."),
      limit: z.number().int().min(1).max(200).default(20).optional(),
      before: z.number().int().optional().describe("Cursor: checkpoint ID to page before."),
    },
  }, async (args) => {
    const path = `/v1/agents/${args.agent_id}/checkpoints?limit=${args.limit ?? 20}${args.before ? `&before=${args.before}` : ""}`;
    const { data, status } = await workerFetch(worker, { type: "bearer", token: args.summon_token }, "GET", path);
    if (status !== 200) return err(workerError(status, data));

    const d = data as { checkpoints?: Array<{ id: number; note: string; created_at: string }> };
    let summary = "";
    if (d.checkpoints?.length) {
      const last = d.checkpoints[0];
      const statusLine = last.note?.split("\n").find(l => l.startsWith("STATUS:"));
      if (statusLine) summary = `\n\n[Latest ckpt ${last.id} @ ${last.created_at}]\n${statusLine}`;
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) + summary }] };
  });

  // issue_summon — POST /v1/agents/:id/summons
  server.registerTool("issue_summon", {
    description: "Issue a new summon token for an agent you own. Returns token once — store immediately.",
    inputSchema: {
      agent_id: z.string(),
      scopes: z.array(z.enum(ALL_SCOPES)).describe("Scopes to grant."),
      ttl_seconds: z.number().int().min(60).max(2592000).default(86400).optional(),
      session_label: z.string().max(64).optional(),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "POST",
      `/v1/agents/${args.agent_id}/summons`, {
        scopes: args.scopes,
        ttl_seconds: args.ttl_seconds ?? 86400,
        session_label: args.session_label,
      });
    if (status !== 201) return err(workerError(status, data));
    return ok(data);
  });

  // revoke_summon — DELETE /v1/agents/:id/summons/:token_id
  server.registerTool("revoke_summon", {
    description: "Revoke a summon token by token_id. Use when a subagent session ends or token is compromised.",
    inputSchema: {
      agent_id: z.string(),
      token_id: z.number().int().describe("Token ID returned by spawn_agent or issue_summon."),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "DELETE",
      `/v1/agents/${args.agent_id}/summons/${args.token_id}`);
    if (status !== 200) return err(workerError(status, data));
    return ok(data);
  });
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function err(msg: string) {
  return { content: [{ type: "text" as const, text: `Error: ${msg}` }], isError: true as const };
}
