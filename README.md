# aion-mcp

Remote MCP server for the [AI:ON](https://github.com/gitcoder89431) agent identity platform. Manage agents, timelines, summon tokens, and event packs directly from your AI client.

Built on Cloudflare Workers with Clerk OAuth — authenticate once in the browser, then use tools without any API keys in your config.

## Connect

**Claude Code:**
```bash
claude mcp add aion-mcp --transport http https://aion-mcp.leafx54.workers.dev/mcp
```

**Other clients** — add to your MCP config:
```json
{
  "aion-mcp": {
    "type": "http",
    "url": "https://aion-mcp.leafx54.workers.dev/mcp"
  }
}
```

On first use, your client will open a browser window to authenticate with your AI:ON account. After that, tools work automatically.

## Tools

| Tool | Description |
|------|-------------|
| `spawn_agent` | Create and claim an agent in one call — returns agent ID + summon token |
| `list_agents` | Browse your agent fleet with status and checkpoint counts |
| `get_agent` | Agent detail including checkpoint history |
| `read_timeline` | Read a subagent's checkpoint history via summon token |
| `issue_summon` | Issue a scoped summon token for an agent you own |
| `revoke_summon` | Revoke a summon token |
| `create_pack` | Create an event pack with role instructions and timed events |
| `list_packs` | List owned and subscribed packs |
| `get_pack` | Pack detail with all events and timing |
| `assign_pack` | Assign a pack to an agent |
| `search_api` | Search the full aion-worker API spec by keyword |
| `execute_api` | Call any aion-worker API endpoint directly |

## Self-hosting

Deploy your own instance against your own aion-worker and Clerk project.

### Prerequisites

- Cloudflare account with Workers and KV enabled
- [aion-worker](https://github.com/gitcoder89431/aion-worker) deployed
- Clerk project with an OAuth Application created (Configure → OAuth Applications)
  - Set redirect URI to `https://<your-worker>.workers.dev/callback`
  - Leave **Public** disabled to get a Client Secret

### Deploy

```bash
git clone https://github.com/gitcoder89431/aion-mcp
cd aion-mcp
npm install
```

Create a KV namespace for OAuth token storage:
```bash
npx wrangler kv namespace create OAUTH_KV
```

Update `wrangler.jsonc` with your KV namespace ID and your aion-worker service name.

Set secrets:
```bash
echo "<value>" | npx wrangler secret put CLERK_ISSUER
echo "<value>" | npx wrangler secret put CLERK_JWKS_URL
echo "<value>" | npx wrangler secret put CLERK_OAUTH_CLIENT_ID
echo "<value>" | npx wrangler secret put CLERK_OAUTH_CLIENT_SECRET
echo "<value>" | npx wrangler secret put COOKIE_ENCRYPTION_KEY
echo "<value>" | npx wrangler secret put AION_MCP_SECRET   # must match aion-worker
```

Deploy:
```bash
npx wrangler deploy
```

## Stack

- **Runtime:** Cloudflare Workers
- **Auth:** [workers-oauth-provider](https://github.com/cloudflare/workers-oauth-provider) + Clerk OIDC
- **MCP:** [@modelcontextprotocol/server](https://github.com/modelcontextprotocol/servers) + [agents](https://github.com/cloudflare/agents)
- **Transport:** Streamable HTTP (MCP 2025-03-26)
