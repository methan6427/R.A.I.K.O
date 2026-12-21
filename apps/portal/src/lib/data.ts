"use client";

import useSWR, { mutate } from "swr";
import type { Sprints } from "./types";

export class FetchError extends Error {
  constructor(
    message: string,
    public config = false,
  ) {
    super(message);
  }
}

// Until this time, requests ask the server to skip its short shared cache (the Refresh button).
let freshUntil = 0;

async function fetcher<T>(url: string): Promise<T> {
  const fresh = Date.now() < freshUntil;
  const res = await fetch(fresh ? `${url}${url.includes("?") ? "&" : "?"}fresh=1` : url, { cache: "no-store" });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new FetchError(body.error ?? `HTTP ${res.status}`, !!body.config);
  return body as T;
}

/** Reloads every piece of data on screen straight from GitHub. */
export async function refreshAll(): Promise<void> {
  freshUntil = Date.now() + 5000;
  try {
    await mutate(() => true);
  } finally {
    freshUntil = 0;
  }
}

/** The sprint plan matched to commits, tests and releases. Polls every 30 s. */
export function useSprints() {
  return useSWR<Sprints, FetchError>("/api/sprints", fetcher, {
    refreshInterval: 30000,
    revalidateOnFocus: true,
    keepPreviousData: true,
  });
}
