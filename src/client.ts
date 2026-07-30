// aion-worker API client — uses Fetcher service binding to avoid same-zone restriction.

export async function workerFetch(
  worker: Fetcher,
  jwt: string,
  method: string,
  path: string,
  body?: unknown
): Promise<{ data: unknown; status: number }> {
  const resp = await worker.fetch(`https://aion-worker.internal${path}`, {
    method,
    headers: {
      "Authorization": `Bearer ${jwt}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json();
  return { data, status: resp.status };
}

export function workerError(status: number, data: unknown): string {
  const d = data as Record<string, string>;
  return `HTTP ${status}: ${d?.error ?? JSON.stringify(data)}`;
}
