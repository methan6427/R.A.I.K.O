import type { ReactNode } from "react";
import type { CheckState, Person } from "@/lib/types";

export type Tone = "ok" | "bad" | "warn" | "run" | "off";

export function checkTone(state: CheckState): { tone: Tone; label: string } {
  switch (state) {
    case "SUCCESS":
      return { tone: "ok", label: "checks passed" };
    case "FAILURE":
    case "ERROR":
      return { tone: "bad", label: "checks failed" };
    case "PENDING":
    case "EXPECTED":
      return { tone: "run", label: "checks running" };
    default:
      return { tone: "off", label: "no checks" };
  }
}

const dot: Record<Tone, string> = {
  ok: "bg-ok",
  bad: "bg-bad",
  warn: "bg-warn",
  run: "bg-run live",
  off: "bg-off",
};

const badge: Record<Tone, string> = {
  ok: "text-ok border-ok/40 bg-ok/10",
  bad: "text-bad border-bad/40 bg-bad/10",
  warn: "text-warn border-warn/40 bg-warn/10",
  run: "text-run border-run/40 bg-run/10",
  off: "text-muted border-line bg-panel-2",
};

export const toneText: Record<Tone, string> = {
  ok: "text-ok",
  bad: "text-bad",
  warn: "text-warn",
  run: "text-run",
  off: "text-muted",
};

export function Dot({ tone, title }: { tone: Tone; title?: string }) {
  return <span title={title} className={`inline-block size-2.5 shrink-0 rounded-full ${dot[tone]}`} />;
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${badge[tone]}`}
    >
      {children}
    </span>
  );
}

export function Avatar({ person, size = 20 }: { person: Person; size?: number }) {
  const initials = person.name
    .replace(/\[bot\]$/i, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join("");
  if (person.avatar)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`${person.avatar}${person.avatar.includes("?") ? "&" : "?"}s=${size * 2}`}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full bg-panel-2"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-panel-2 font-semibold text-muted"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {initials || "?"}
    </span>
  );
}

export function Card({
  title,
  right,
  children,
  className = "",
  pad = true,
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: boolean;
}) {
  return (
    <section className={`rounded-xl border border-line bg-panel ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {right && <div className="text-xs text-muted">{right}</div>}
        </header>
      )}
      <div className={pad ? "p-4" : ""}>{children}</div>
    </section>
  );
}

export function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${tone ? toneText[tone] : ""}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-8 text-center text-sm text-muted">{children}</div>;
}

export function BranchChip({ name }: { name: string }) {
  const stage =
    name === "main" || name === "master"
      ? "text-ok"
      : name === "review"
        ? "text-accent"
        : name === "test"
          ? "text-warn"
          : "text-run";
  return (
    <span className={`rounded-md border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] ${stage}`}>
      {name}
    </span>
  );
}
