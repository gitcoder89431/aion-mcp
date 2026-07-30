import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { workerFetch, workerError } from "../client.js";
import { getMcpAuthContext } from "agents/mcp";
import type { AuthProps } from "../types.js";

export function registerPackTools(server: McpServer, worker: Fetcher, serviceSecret: string) {
  function svcAuth(props: AuthProps) {
    return { type: "service" as const, userId: props.userId, secret: serviceSecret };
  }

  function authProps(): AuthProps | undefined {
    return getMcpAuthContext()?.props as AuthProps | undefined;
  }

  // create_pack — POST /v1/packs
  server.registerTool("create_pack", {
    description: "Create an event pack with agent_context (role instructions), note_guidance (checkpoint format), and timed events. Assign to agents so they know their schedule and output format.",
    inputSchema: {
      name: z.string().max(64).describe("Pack name."),
      description: z.string().max(500).optional(),
      agent_context: z.string().max(2000).optional().describe("Role instructions injected into agent context."),
      note_guidance: z.string().max(1000).optional().describe("Checkpoint format hint. Recommended: STATUS: working|blocked|complete\\nDONE: ...\\nNEXT: ...\\nBLOCKER: ..."),
      visibility: z.enum(["private", "shared", "public"]).default("private").optional(),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "POST", "/v1/packs", args);
    if (status !== 201) return err(workerError(status, data));
    return ok(data);
  });

  // list_packs — GET /v1/me/packs
  server.registerTool("list_packs", {
    description: "List packs you own and packs you are subscribed to.",
    inputSchema: {
      limit: z.number().int().min(1).max(200).default(50).optional(),
      offset: z.number().int().min(0).default(0).optional(),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "GET",
      `/v1/me/packs?limit=${args.limit ?? 50}&offset=${args.offset ?? 0}`);
    if (status !== 200) return err(workerError(status, data));
    return ok(data);
  });

  // get_pack — GET /v1/packs/:id
  server.registerTool("get_pack", {
    description: "Get a pack by ID including all its events with starts_at/ends_at for countdown math.",
    inputSchema: { pack_id: z.string().describe("Pack ID (pk_...).") },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "GET", `/v1/packs/${args.pack_id}`);
    if (status !== 200) return err(workerError(status, data));
    return ok(data);
  });

  // assign_pack — POST /v1/agents/:id/packs
  server.registerTool("assign_pack", {
    description: "Assign a pack to an agent. Do this right after spawn_agent so the agent can read its context and events from GET /v1/agents/:id/packs.",
    inputSchema: {
      agent_id: z.string().describe("Agent ID (agt_...)."),
      pack_id: z.string().describe("Pack ID (pk_...)."),
    },
  }, async (args) => {
    const props = authProps();
    if (!props) return err("Not authenticated");
    const { data, status } = await workerFetch(worker, svcAuth(props), "POST",
      `/v1/agents/${args.agent_id}/packs`, { pack_id: args.pack_id });
    if (status !== 201) return err(workerError(status, data));
    return ok(data);
  });
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function err(msg: string) {
  return { content: [{ type: "text" as const, text: `Error: ${msg}` }], isError: true as const };
}
