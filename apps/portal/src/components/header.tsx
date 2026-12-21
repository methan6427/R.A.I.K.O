"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { refreshAll, useSprints } from "@/lib/data";
import { ago } from "@/lib/format";

export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** The RAIKO orb: the voice orb of the apps, as a ring around a core. */
export function Mark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" strokeWidth="2.6" className="text-accent" />
      <circle cx="16" cy="16" r="5" fill="currentColor" className="text-run" />
    </svg>
  );
}

/** Reloads everything on the page from GitHub now, skipping the server's few-second cache. */
function RefreshButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        refreshAll().finally(() => setBusy(false));
      }}
      title="Reload everything from GitHub now"
      className="flex items-center gap-1.5 rounded-md border border-line bg-panel-2 px-2.5 py-1 text-xs text-text hover:border-run disabled:cursor-wait disabled:opacity-60"
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className={`size-3.5 ${busy ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
        <path d="M13.5 2.5v3h-3" />
      </svg>
      {busy ? "Refreshing" : "Refresh"}
    </button>
  );
}

export function Header() {
  const { data, error, isValidating } = useSprints();
  const now = useNow();
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-3 py-2.5 sm:px-4 sm:py-3">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <Mark className="size-6" />
          RAIKO <span className="font-normal text-muted">Sprints</span>
        </Link>
        <div className="ml-auto flex items-center gap-3 text-xs text-muted">
          {error ? (
            <span className="text-bad">offline</span>
          ) : data ? (
            <span title={new Date(data.generated).toLocaleString()} className="hidden sm:inline">
              {isValidating ? "refreshing…" : `updated ${ago(data.generated, now)}`}
            </span>
          ) : (
            <span>loading…</span>
          )}
          <RefreshButton />
        </div>
      </div>
    </header>
  );
}
