// Server-only: everything that talks to GitHub. The token never reaches the browser.
import { PLAN_PATH, TESTS_PATH, collect, legacyShas, match, versionOf, type Branch, type PlanFile } from "./match";
import type { CheckState, Person, Release, Sprints } from "./types";

const API = "https://api.github.com";
const HISTORY = 500; // commits read per branch
const DEFAULT_REPO = "methan6427/R.A.I.K.O";

export class ConfigError extends Error {}

export class GitHubError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The repo the portal tracks, from PORTAL_REPO ("owner/name"). */
export function trackedRepo(): string {
  const repo = (process.env.PORTAL_REPO ?? DEFAULT_REPO).trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ConfigError("PORTAL_REPO must look like owner/name.");
  return repo;
}

/** The branch the plan is read from: review by default, so it shows what passed CI. */
function planBranch(): string {
  return (process.env.PORTAL_PLAN_BRANCH ?? "review").trim() || "review";
}

function token(): string {
  const t = process.env.GITHUB_TOKEN;
  if (!t) throw new ConfigError("GITHUB_TOKEN is not set.");
  return t;
}

function headers(accept = "application/vnd.github+json"): HeadersInit {
  return {
    Authorization: `Bearer ${token()}`,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "raiko-portal",
  };
}

async function failure(res: Response, what: string): Promise<GitHubError> {
  let detail = "";
  try {
    detail = ((await res.json()) as { message?: string }).message ?? "";
  } catch {}
  return new GitHubError(res.status, `GitHub ${res.status} on ${what}${detail ? `: ${detail}` : ""}`);
}

/**
 * fetch with a deadline. Without one, a request GitHub never answers hangs forever, and because
 * cached() shares the pending promise, every later page load waits on it too.
 */
async function call(url: string, init: RequestInit, what: string, seconds = 20): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError")
      throw new GitHubError(504, `GitHub did not answer within ${seconds}s on ${what}`);
    throw new GitHubError(502, `Could not reach GitHub on ${what}: ${e instanceof Error ? e.message : e}`);
  }
}

async function rest<T>(path: string): Promise<T> {
  const res = await call(API + path, { headers: headers() }, path.split("?")[0]);
  if (!res.ok) throw await failure(res, path.split("?")[0]);
  return (await res.json()) as T;
}

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await call(
    `${API}/graphql`,
    { method: "POST", headers: headers(), body: JSON.stringify({ query, variables }) },
    "graphql",
  );
  if (!res.ok) throw await failure(res, "graphql");
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length) throw new GitHubError(200, body.errors.map((e) => e.message).join("; "));
  return body.data as T;
}

// ---------- small in-memory cache (per server instance) ----------

const memo = new Map<string, { at: number; until: number; value: Promise<unknown> }>();

function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = memo.get(key);
  if (hit && hit.until > now) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { at: now, until: now + ttlMs, value });
  value.catch(() => memo.delete(key)); // never cache a failure
  return value;
}

/**
 * Drops a cached value so the next read asks GitHub again (the Refresh button). A value under
 * 3 s old is kept: it is already fresh, and repeated clicks must not multiply API calls.
 */
function forget(key: string) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at > 3000) memo.delete(key);
}

// ---------- branches and their commits ----------

interface GqlAuthor {
  name: string | null;
  email: string | null;
  user: { login: string; avatarUrl: string } | null;
}

const isBotName = (s: string | null | undefined) => !!s && /\[bot\]$/i.test(s);

function person(a: GqlAuthor | null): Person {
  const login = a?.user?.login ?? null;
  const name = a?.name ?? login ?? "unknown";
  return {
    key: (login ?? a?.email ?? name).toLowerCase(),
    login,
    name,
    avatar: a?.user?.avatarUrl ?? null,
    bot: isBotName(login) || isBotName(name),
  };
}

const HISTORY_PAGE = `
fragment page on CommitHistoryConnection {
  pageInfo { hasNextPage endCursor }
  nodes {
    oid messageHeadline committedDate url
    author { name email user { login avatarUrl } }
    statusCheckRollup { state }
  }
}`;

const SCAN_QUERY = `
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    refs(refPrefix: "refs/heads/", first: 50) {
      nodes { name target { ... on Commit { history(first: 100) { ...page } } } }
    }
  }
}
${HISTORY_PAGE}`;

const MORE_QUERY = `
query($owner: String!, $name: String!, $ref: String!, $after: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) { target { ... on Commit { history(first: 100, after: $after) { ...page } } } }
  }
}
${HISTORY_PAGE}`;

interface GqlPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: {
    oid: string;
    messageHeadline: string;
    committedDate: string;
    url: string;
    author: GqlAuthor | null;
    statusCheckRollup: { state: CheckState } | null;
  }[];
}

interface GqlScan {
  repository: {
    defaultBranchRef: { name: string } | null;
    refs: { nodes: { name: string; target: { history?: GqlPage } | null }[] };
  } | null;
}

interface GqlMore {
  repository: { ref: { target: { history?: GqlPage } | null } | null } | null;
}

const toRaw = (nodes: GqlPage["nodes"]) =>
  nodes.map((c) => ({
    oid: c.oid,
    message: c.messageHeadline,
    date: c.committedDate,
    url: c.url,
    author: person(c.author),
    status: c.statusCheckRollup?.state ?? null,
  }));

/** The newest HISTORY commits of every branch. */
async function scanRepo(full: string): Promise<{ defaultBranch: string; branches: Branch[] }> {
  const [owner, name] = full.split("/");
  const data = await graphql<GqlScan>(SCAN_QUERY, { owner, name });
  const r = data.repository;
  if (!r) throw new GitHubError(404, `${full} not found or the token cannot read it`);

  const branches = await Promise.all(
    r.refs.nodes.map(async (ref): Promise<Branch> => {
      let hist = ref.target?.history;
      const commits = hist ? toRaw(hist.nodes) : [];
      while (hist?.pageInfo.hasNextPage && hist.pageInfo.endCursor && commits.length < HISTORY) {
        const more: GqlMore = await graphql<GqlMore>(MORE_QUERY, {
          owner,
          name,
          ref: `refs/heads/${ref.name}`,
          after: hist.pageInfo.endCursor,
        });
        hist = more.repository?.ref?.target?.history;
        if (hist) commits.push(...toRaw(hist.nodes));
      }
      return { name: ref.name, commits };
    }),
  );
  return { defaultBranch: r.defaultBranchRef?.name ?? "main", branches };
}

// ---------- files and releases ----------

/** A file's text on `ref` (the default branch when ref is null), or null when it is not there. */
async function readFile(repo: string, path: string, ref: string | null): Promise<string | null> {
  const url = `/repos/${repo}/contents/${path}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`;
  const res = await call(API + url, { headers: headers("application/vnd.github.raw+json") }, path);
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res, path);
  return res.text();
}

/** The plan from the plan branch, else from the default branch while that branch does not exist yet. */
async function readPlan(repo: string): Promise<{ branch: string | null; text: string }> {
  const branch = planBranch();
  const there = await readFile(repo, PLAN_PATH, branch);
  if (there !== null) return { branch, text: there };
  const fallback = await readFile(repo, PLAN_PATH, null);
  if (fallback !== null) return { branch: null, text: fallback };
  throw new GitHubError(404, `${repo} has no ${PLAN_PATH} on ${branch} or its default branch.`);
}

interface RestRelease {
  tag_name: string;
  name: string | null;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
}

async function loadReleases(repo: string): Promise<Release[]> {
  const list = await rest<RestRelease[]>(`/repos/${repo}/releases?per_page=100`);
  return list.map((r) => ({
    repo,
    tag: r.tag_name,
    name: r.name || r.tag_name,
    version: versionOf(r.tag_name),
    url: r.html_url,
    date: r.published_at,
    draft: r.draft,
    prerelease: r.prerelease,
  }));
}

function parse<T>(repo: string, path: string, text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new GitHubError(422, `${repo}/${path} is not valid JSON: ${e instanceof Error ? e.message : e}`);
  }
}

// ---------- sprints ----------

async function buildSprints(): Promise<Sprints> {
  const repo = trackedRepo();
  const errors: string[] = [];
  const note = (what: string) => (e: unknown) => {
    errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  };

  const planned = readPlan(repo);
  planned.catch(() => {}); // awaited below; this only stops an early failure being reported as unhandled
  const [scan, releases] = await Promise.all([
    scanRepo(repo).catch(note("Commits")),
    loadReleases(repo).catch(note("Releases")),
  ]);
  const { branch: read, text } = await planned;
  const branch = read ?? scan?.defaultBranch ?? "main";
  if (!read) errors.push(`There is no ${planBranch()} branch yet, so the plan comes from ${branch}.`);

  const testsText = await readFile(repo, TESTS_PATH, read).catch(note("Tests"));
  if (testsText === null && !errors.some((e) => e.startsWith("Tests")))
    errors.push(`${TESTS_PATH} is not on ${branch}; run npm run sprints and commit it.`);

  const plan = parse<PlanFile>(repo, PLAN_PATH, text);
  return match({
    plan,
    repos: [repo],
    source: { repo, branch, path: PLAN_PATH, url: `https://github.com/${repo}/blob/${branch}/${PLAN_PATH}` },
    commits: scan ? collect(repo, scan.branches, legacyShas(plan)) : [],
    releases: releases ?? [],
    tests: testsText ? parse(repo, TESTS_PATH, testsText) : {},
    errors,
  });
}

/** The sprint plan matched to real commits, tests and releases. Shared for 30 seconds. */
export function sprints(fresh = false): Promise<Sprints> {
  if (fresh) forget("sprints");
  return cached("sprints", 30_000, buildSprints);
}
