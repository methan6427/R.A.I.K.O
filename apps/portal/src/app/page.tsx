"use client";

import { useSyncExternalStore } from "react";
import { useNow } from "@/components/header";
import { Avatar, Badge, BranchChip, Card, Dot, Empty, Kpi, type Tone, checkTone } from "@/components/ui";
import { useSprints } from "@/lib/data";
import { ago, plural, repoShort, sha } from "@/lib/format";
import { mismatch } from "@/lib/match";
import type { PlannedCommit, Release, Sprint, SprintCommit, Sprints } from "@/lib/types";

export default function SprintsPage() {
  const { data, error } = useSprints();
  return (
    <>
      <div className="mb-6">
        <h1 className="text-xl font-semibold">Sprints</h1>
        <p className="mt-1 text-sm text-muted">
          {data ? (
            <>
              The plan in{" "}
              <a href={data.source.url} target="_blank" rel="noreferrer" className="text-text hover:underline">
                {repoShort(data.source.repo)}/{data.source.path}
              </a>{" "}
              ({data.source.branch}), matched to the commits whose subject starts with their ID and to the tests
              tagged with it.
            </>
          ) : (
            "The sprint plan, matched to the commits whose subject starts with their ID and to the tests tagged with it."
          )}
        </p>
      </div>
      {!data && error ? (
        <div className="mx-auto max-w-xl rounded-xl border border-bad/40 bg-bad/10 p-6 text-sm">
          <h2 className="mb-2 font-semibold text-bad">Could not load the sprint plan</h2>
          <p>{error.message}</p>
          {error.config && <p className="mt-2 text-muted">Set it in the portal&apos;s environment, see .env.example.</p>}
        </div>
      ) : !data ? (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="h-20 animate-pulse rounded-xl border border-line bg-panel" />
            ))}
          </div>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-40 animate-pulse rounded-xl border border-line bg-panel" />
          ))}
        </div>
      ) : (
        <>
          {error && (
            <div className="mb-4 rounded-lg border border-bad/40 bg-bad/10 px-4 py-2 text-sm text-bad">
              Refresh failed, showing the last data: {error.message}
            </div>
          )}
          {data.errors.map((e) => (
            <div key={e} className="mb-4 rounded-lg border border-warn/40 bg-warn/10 px-4 py-2 text-sm text-warn">
              {e}
            </div>
          ))}
          <Body data={data} />
        </>
      )}
    </>
  );
}

// ---------- helpers ----------

const STAGES = ["test", "review", "main"] as const;

function reached(c: SprintCommit, stage: (typeof STAGES)[number]): boolean {
  return stage === "main" ? c.branches.includes("main") || c.branches.includes("master") : c.branches.includes(stage);
}

const onMain = (p: PlannedCommit) => p.found.some((c) => reached(c, "main"));

/**
 * The pipeline checks a push as a whole, so only the newest commit of a push has checks. An
 * older commit of the push that reached test still passed: nothing reaches test otherwise.
 * SP01 and SP02 predate the pipeline, so their commits have no checks at all.
 */
function pipeline(c: SprintCommit): { tone: Tone; label: string; title?: string } {
  if (c.status === null && c.legacy)
    return { tone: "off", label: "before CI", title: "Committed before the pipeline existed." };
  if (c.status === null && reached(c, "test"))
    return {
      tone: "ok",
      label: "passed with its push",
      title: "Pushed together with later commits; the pipeline checked the push and moved it to test.",
    };
  return checkTone(c.status);
}

function planTone(status: string): Tone {
  if (status === "done") return "ok";
  if (status === "in-progress") return "run";
  return "off";
}

/** The sprint being worked on: the first one in progress, else the first one not done. */
function current(sprints: Sprint[]): Sprint | undefined {
  return sprints.find((s) => s.status === "in-progress") ?? sprints.find((s) => s.status !== "done");
}

/** A done commit that should have a test (SP03 on) but has neither a tagged test nor a reason. */
const untested = (s: Sprint, p: PlannedCommit) =>
  Number(s.id.slice(2)) >= 3 && p.status === "done" && p.tested.length === 0 && !p.noTest;

// ---------- page body ----------

// The URL hash names a sprint to open, e.g. /#SP03.
function onHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

function Body({ data }: { data: Sprints }) {
  const now = useNow(30_000);
  const hash = useSyncExternalStore(
    onHash,
    () => decodeURIComponent(window.location.hash.slice(1)),
    () => "",
  );
  const all = data.sprints.flatMap((s) => s.commits);
  const doneSprints = data.sprints.filter((s) => s.status === "done").length;
  const doneCommits = all.filter((c) => c.status === "done").length;
  const withTests = all.filter((c) => c.tested.length > 0).length;
  const missing = data.sprints.flatMap((s) => s.commits.filter((p) => untested(s, p))).length;
  const active = current(data.sprints);
  const latest = data.releases.find((r) => !r.draft);

  if (data.sprints.length === 0) return <Empty>The plan has no sprints.</Empty>;

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <Kpi
          label="Sprints done"
          value={`${doneSprints}/${data.sprints.length}`}
          sub={`${data.sprints.length - doneSprints} to go`}
          tone={doneSprints === data.sprints.length ? "ok" : undefined}
        />
        <Kpi label="Commits done" value={`${doneCommits}/${all.length}`} sub={`${all.filter(onMain).length} on main`} />
        <Kpi
          label={active?.status === "in-progress" ? "In progress" : "Next sprint"}
          value={active ? active.id : "–"}
          sub={active ? `v${active.version} · ${active.title}` : "every sprint is done"}
          tone={active?.status === "in-progress" ? "run" : undefined}
        />
        <Kpi
          label="Tagged tests"
          value={data.tests}
          sub={missing > 0 ? `${plural(missing, "done commit")} without one` : `across ${plural(withTests, "commit")}`}
          tone={missing > 0 ? "warn" : data.tests > 0 ? "ok" : undefined}
        />
        <Kpi
          label="Latest release"
          value={
            latest ? (
              <a href={latest.url} target="_blank" rel="noreferrer" className="hover:underline">
                {latest.tag}
              </a>
            ) : (
              "–"
            )
          }
          sub={latest ? ago(latest.date, now) : "nothing released yet"}
          tone={latest ? "ok" : undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-3">
        {data.sprints.map((s) => (
          <SprintCard
            key={s.id}
            sprint={s}
            open={s.status === "in-progress" || s.id === active?.id || s.id === hash}
            now={now}
          />
        ))}
      </div>

      {data.unplanned.length > 0 && (
        <Card
          title="Commits with an ID that is not in the plan"
          right={plural(data.unplanned.length, "commit")}
          pad={false}
        >
          <ul className="divide-y divide-line text-sm">
            {data.unplanned.map((c) => (
              <li key={c.oid} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <span className="font-mono text-xs text-warn">{c.id}</span>
                <span className="min-w-0 flex-1 truncate" title={c.message}>
                  {c.message}
                </span>
                <CommitLink c={c} now={now} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Releases" right={plural(data.releases.length, "release")} pad={false}>
        {data.releases.length === 0 ? (
          <Empty>No GitHub releases yet. CD publishes one when main gets a new, finished version.</Empty>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {data.releases.map((r) => (
              <li key={r.tag} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <ReleaseChip r={r} />
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <span className="text-xs text-muted">{r.date ? ago(r.date, now) : "not published"}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function SprintCard({ sprint: s, open, now }: { sprint: Sprint; open: boolean; now: number }) {
  const total = s.commits.length;
  const done = s.commits.filter((c) => c.status === "done").length;
  const main = s.commits.filter(onMain).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const tone = planTone(s.status);
  const issues = s.commits.filter((c) => mismatch(c) || untested(s, c)).length;

  return (
    <details id={s.id} open={open} className="group scroll-mt-20 rounded-xl border border-line bg-panel">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="size-3 shrink-0 text-muted transition-transform group-open:rotate-90"
          fill="currentColor"
        >
          <path d="M5 3l6 5-6 5z" />
        </svg>
        <span className="font-mono text-sm font-semibold">{s.id}</span>
        <span className="font-mono text-xs text-muted">v{s.version}</span>
        <span className="min-w-40 flex-1 truncate text-sm">{s.title}</span>
        {issues > 0 && <Badge tone="warn">{plural(issues, "mismatch")}</Badge>}
        {s.releases.map((r) => (
          <ReleaseChip key={r.tag} r={r} />
        ))}
        <span className="flex items-center gap-2 text-xs text-muted">
          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-panel-2">
            <span
              className={`block h-full rounded-full ${done === total && total > 0 ? "bg-ok" : "bg-run"}`}
              style={{ width: `${pct}%` }}
            />
          </span>
          <span className="tabular-nums">
            {done}/{total} done · {main} on main
          </span>
        </span>
        <Badge tone={tone}>
          <Dot tone={tone} />
          {s.status}
        </Badge>
      </summary>

      <div className="border-t border-line">
        {s.goal && <p className="px-4 py-3 text-sm text-muted">{s.goal}</p>}
        {total === 0 ? (
          <Empty>No commits planned for this sprint.</Empty>
        ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="rtable w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr className="border-y border-line">
                  <th className="px-4 py-2 font-normal">Commit ID</th>
                  <th className="px-2 py-2 font-normal">Planned work and tests</th>
                  <th className="px-2 py-2 font-normal">Plan</th>
                  <th className="px-2 py-2 font-normal">Real commit</th>
                  <th className="px-2 py-2 font-normal">Pipeline</th>
                  <th className="px-4 py-2 font-normal">Reached</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {s.commits.map((p) => (
                  <Row key={p.id} p={p} missing={untested(s, p)} now={now} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}

function Row({ p, missing, now }: { p: PlannedCommit; missing: boolean; now: number }) {
  const tone = planTone(p.status);
  const warn = mismatch(p);
  return (
    <tr className="align-top hover:bg-panel-2">
      <td className="whitespace-nowrap px-4 py-2.5">
        <div className="font-mono text-xs">{p.id}</div>
        {p.area && <div className="mt-0.5 text-xs text-muted">{p.area}</div>}
      </td>
      <td className="rt-full min-w-[340px] px-2 py-2.5">
        <div>{p.title}</div>
        <Tests p={p} />
        {warn && <div className="mt-0.5 text-xs text-warn">{warn}</div>}
        {missing && <div className="mt-0.5 text-xs text-warn">done, but no test is tagged with this ID</div>}
      </td>
      <td data-label="Plan" className="whitespace-nowrap px-2 py-2.5 text-xs">
        <span className="flex items-center gap-2">
          <Dot tone={tone} />
          {p.status}
        </span>
      </td>
      <td data-label="Real commit" className="whitespace-nowrap px-2 py-2.5">
        {p.found.length === 0 ? (
          <span className="text-xs text-faint">not committed</span>
        ) : (
          <div className="grid gap-1">
            {p.found.map((c) => (
              <CommitLink key={c.oid} c={c} now={now} />
            ))}
          </div>
        )}
      </td>
      <td data-label="Pipeline" className="whitespace-nowrap px-2 py-2.5 text-xs">
        <div className="grid gap-1">
          {p.found.map((c) => {
            const t = pipeline(c);
            return (
              <span key={c.oid} title={t.title} className="flex h-[18px] items-center gap-2">
                <Dot tone={t.tone} />
                {t.label}
              </span>
            );
          })}
        </div>
      </td>
      <td data-label="Reached" className="whitespace-nowrap px-4 py-2.5">
        <div className="grid gap-1">
          {p.found.map((c) => (
            <span key={c.oid} className="flex h-[18px] items-center gap-1">
              {STAGES.map((stage) =>
                reached(c, stage) ? (
                  <BranchChip key={stage} name={stage} />
                ) : (
                  <span
                    key={stage}
                    title={`not on ${stage} yet`}
                    className="rounded-md border border-dashed border-line px-1.5 py-0.5 font-mono text-[11px] text-faint"
                  >
                    {stage}
                  </span>
                ),
              )}
            </span>
          ))}
        </div>
      </td>
    </tr>
  );
}

/** The tests tagged with this commit's ID, else what the plan says they will cover. */
function Tests({ p }: { p: PlannedCommit }) {
  if (p.tested.length > 0)
    return (
      <ul className="mt-1 grid gap-0.5 text-xs">
        {p.tested.map((t) => (
          <li key={t.file + t.name} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden className="text-ok">
              ✓
            </span>
            <span className="truncate">{t.name}</span>
            <a href={t.url} target="_blank" rel="noreferrer" className="truncate font-mono text-faint hover:text-run">
              {t.file.split("/").pop()}
            </a>
          </li>
        ))}
      </ul>
    );
  if (p.noTest) return <div className="mt-0.5 text-xs text-muted">No test: {p.noTest}</div>;
  if (p.tests) return <div className="mt-0.5 text-xs text-muted">Tests: {p.tests}</div>;
  return null;
}

function CommitLink({ c, now }: { c: SprintCommit; now: number }) {
  return (
    <span
      className="flex h-[18px] items-center gap-1.5 text-xs text-muted"
      title={c.legacy ? `${c.message} (matched by the SHA in the plan)` : c.message}
    >
      <a href={c.url} target="_blank" rel="noreferrer" className="font-mono text-run hover:underline">
        {sha(c.oid)}
      </a>
      <Avatar person={c.author} size={14} />
      {c.author.login ?? c.author.name} · {ago(c.date, now)}
    </span>
  );
}

function ReleaseChip({ r }: { r: Release }) {
  return (
    <a
      href={r.url}
      target="_blank"
      rel="noreferrer"
      title={r.name}
      onClick={(e) => e.stopPropagation()}
      className="hover:opacity-80"
    >
      <Badge tone={r.draft ? "off" : r.prerelease ? "warn" : "ok"}>
        {r.tag}
        {r.draft ? " draft" : r.prerelease ? " pre" : ""}
      </Badge>
    </a>
  );
}
