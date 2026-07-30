// aion-worker API client — two auth modes:
//   service: uses shared AION_MCP_SECRET + user ID (for OAuth-authenticated MCP sessions)
//   bearer:  uses raw token directly (for summon token calls like read_timeline)

export type WorkerAuth =
  | { type: "service"; userId: string; secret: string }
  | { type: "bearer"; token: string };

export async function workerFetch(
  worker: Fetcher,
  auth: WorkerAuth,
  method: string,
  path: string,
  body?: unknown
): Promise<{ data: unknown; status: number }> {
  const headers: Record<string, string> = {};

  if (auth.type === "service") {
    headers["Authorization"] = `Aion-Service ${auth.secret}`;
    headers["X-Aion-User"] = auth.userId;
  } else {
    headers["Authorization"] = `Bearer ${auth.token}`;
  }

  if (body) headers["Content-Type"] = "application/json";

  const resp = await worker.fetch(`https://aion-worker.internal${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json();
  return { data, status: resp.status };
}

export function workerError(status: number, data: unknown): string {
  const d = data as Record<string, string>;
  return `HTTP ${status}: ${d?.error ?? JSON.stringify(data)}`;
}
