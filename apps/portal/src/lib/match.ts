// Pure matching of the sprint plan to what git and GitHub report. No network here, so the
// rules can be tested on their own (match.test.ts) and the server only fetches.
import type { PlannedCommit, RawCommit, Release, Sprint, SprintCommit, Sprints, TestRef } from "./types.ts";

export const PLAN_PATH = "docs/sprints/sprints.json";
export const TESTS_PATH = "docs/sprints/tests.json";

/** "SP03-C02 add ..." -> SP03-C02 */
export const COMMIT_ID = /^(SP\d{2,}-C\d{2,})\b/;

export interface Branch {
  name: string;
  commits: RawCommit[];
}

export interface PlanFile {
  repos?: Record<string, unknown>;
  sprints?: Record<string, unknown>[];
}

export interface TestsFile {
  tests?: Record<string, unknown>;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const minorOf = (v: string) => v.split(".").slice(0, 2).join(".");

/** "v0.3.1" -> "0.3.1"; anything else -> null. */
export function versionOf(tag: string): string | null {
  return /^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1] ?? null;
}

function planCommits(plan: PlanFile): Record<string, unknown>[] {
  const sprints = Array.isArray(plan.sprints) ? plan.sprints : [];
  return sprints.flatMap((s) => (Array.isArray(s.commits) ? (s.commits as Record<string, unknown>[]) : []));
}

/**
 * SP01 and SP02 were committed before commit IDs existed, so the plan names their SHA instead.
 * Returns lower-case SHA prefix -> planned commit ID. A prefix under 7 characters is ignored:
 * it could match the wrong commit.
 */
export function legacyShas(plan: PlanFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of planCommits(plan)) {
    const sha = str(c.sha).toLowerCase();
    if (/^[0-9a-f]{7,40}$/.test(sha)) out.set(sha, str(c.id));
  }
  return out;
}

/** The planned commit ID a real commit carries: from its subject, else from a legacy SHA. */
export function idOf(c: RawCommit, legacy: Map<string, string>): { id: string; legacy: boolean } | null {
  const tagged = COMMIT_ID.exec(c.message)?.[1];
  if (tagged) return { id: tagged, legacy: false };
  const oid = c.oid.toLowerCase();
  for (const [sha, id] of legacy) if (oid.startsWith(sha)) return { id, legacy: true };
  return null;
}

/**
 * Every commit on any branch that carries a planned commit ID, once, with every branch that
 * contains it. Oldest first.
 */
export function collect(repo: string, branches: Branch[], legacy: Map<string, string>): SprintCommit[] {
  const byOid = new Map<string, SprintCommit>();
  for (const b of branches) {
    for (const c of b.commits) {
      const seen = byOid.get(c.oid);
      if (seen) {
        if (!seen.branches.includes(b.name)) seen.branches.push(b.name);
        continue;
      }
      const found = idOf(c, legacy);
      if (!found) continue;
      byOid.set(c.oid, { ...c, id: found.id, legacy: found.legacy, repo, branches: [b.name] });
    }
  }
  return [...byOid.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Tests by planned commit ID, from tests.json, each linked to its file on `branch`. */
export function testsByCommit(file: TestsFile, repo: string, branch: string): Map<string, TestRef[]> {
  const out = new Map<string, TestRef[]>();
  const tests = file.tests && typeof file.tests === "object" ? file.tests : {};
  for (const [id, list] of Object.entries(tests)) {
    if (!Array.isArray(list)) continue;
    const refs: TestRef[] = [];
    for (const t of list as Record<string, unknown>[]) {
      const path = str(t?.file);
      const name = str(t?.name);
      if (!path || !name) continue;
      refs.push({ file: path, name, url: `https://github.com/${repo}/blob/${branch}/${path}` });
    }
    if (refs.length) out.set(id, refs);
  }
  return out;
}

export interface MatchInput {
  plan: PlanFile;
  repos: string[]; // owner/name of every tracked repo
  source: Sprints["source"];
  commits: SprintCommit[];
  releases: Release[];
  tests: TestsFile;
  errors?: string[];
  generated?: string;
}

/** The plan with each planned commit's real commits, tests and each sprint's releases. */
export function match(input: MatchInput): Sprints {
  const { plan, repos, source } = input;

  // The plan names repos by key, e.g. "raiko": "https://github.com/owner/name".
  const repoOf = (key: string): string => {
    const named = str(plan.repos?.[key])
      .replace(/\.git$/, "")
      .replace(/^https:\/\/github\.com\//i, "")
      .toLowerCase();
    return repos.find((full) => full.toLowerCase() === named) ?? key;
  };

  const tested = testsByCommit(input.tests, source.repo, source.branch);
  const releases = [...input.releases].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const ids = new Set<string>();

  const sprints: Sprint[] = (Array.isArray(plan.sprints) ? plan.sprints : []).map((s) => {
    const version = str(s.version);
    const items = Array.isArray(s.commits) ? (s.commits as Record<string, unknown>[]) : [];
    return {
      id: str(s.id),
      version,
      title: str(s.title),
      goal: str(s.goal),
      status: str(s.status) || "planned",
      commits: items.map((c): PlannedCommit => {
        const id = str(c.id);
        ids.add(id);
        return {
          id,
          repo: repoOf(str(c.repo)),
          area: str(c.area),
          status: str(c.status) || "planned",
          title: str(c.title),
          tests: str(c.tests),
          noTest: str(c.noTest) || null,
          sha: str(c.sha) || null,
          found: input.commits.filter((x) => x.id === id),
          tested: tested.get(id) ?? [],
        };
      }),
      releases: version ? releases.filter((r) => r.version && minorOf(r.version) === minorOf(version)) : [],
    };
  });

  return {
    generated: input.generated ?? new Date().toISOString(),
    source,
    sprints,
    unplanned: input.commits.filter((c) => !ids.has(c.id)),
    releases,
    tests: [...tested.values()].reduce((n, list) => n + list.length, 0),
    errors: input.errors ?? [],
  };
}

/** Where the plan and git disagree about one planned commit, in a few words. */
export function mismatch(p: PlannedCommit): string | null {
  if (p.status === "done" && p.found.length === 0)
    return p.sha ? `marked done, but ${p.sha} is not on any branch read` : "marked done, but no commit has this ID";
  if (p.status !== "done" && p.found.length > 0) return "committed, but the plan does not say done yet";
  return null;
}
