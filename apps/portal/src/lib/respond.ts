import { ConfigError, GitHubError } from "./github";

const NO_STORE = { "Cache-Control": "private, no-store" };

export function json(data: unknown): Response {
  return Response.json(data, { headers: NO_STORE });
}

export function fail(e: unknown): Response {
  if (e instanceof ConfigError)
    return Response.json({ error: e.message, config: true }, { status: 500, headers: NO_STORE });
  if (e instanceof GitHubError) {
    const status = e.status >= 400 && e.status < 600 ? e.status : 502;
    return Response.json({ error: e.message }, { status, headers: NO_STORE });
  }
  console.error(e);
  return Response.json({ error: "Unexpected server error" }, { status: 500, headers: NO_STORE });
}
