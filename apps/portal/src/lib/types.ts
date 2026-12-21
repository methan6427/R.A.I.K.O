// Shapes shared by the API route (server) and the page (client).

export type CheckState = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED" | null;

export interface Person {
  key: string; // login when GitHub knows the author, else email, else name
  login: string | null;
  name: string;
  avatar: string | null;
  bot: boolean;
}

/** One commit as GitHub reports it on a branch, before it is matched to the plan. */
export interface RawCommit {
  oid: string;
  message: string; // the subject line
  date: string;
  url: string;
  author: Person;
  status: CheckState;
}

/** A real commit that carries a planned commit ID, or that the plan names by SHA. */
export interface SprintCommit {
  id: string; // SP03-C02
  repo: string; // owner/name
  oid: string;
  message: string;
  date: string;
  url: string;
  author: Person;
  status: CheckState;
  branches: string[]; // every branch that contains it
  legacy: boolean; // matched by the SHA in the plan, not by an ID in its subject
}

/** A test tied to a planned commit by its [SPxx-Cyy] tag, from docs/sprints/tests.json. */
export interface TestRef {
  file: string;
  name: string;
  url: string;
}

/** One planned commit from sprints.json, with the real commits and tests that carry its ID. */
export interface PlannedCommit {
  id: string;
  repo: string; // owner/name, or the plan's own key when it names no tracked repo
  area: string;
  status: string; // done | in-progress | planned
  title: string;
  tests: string; // what the plan says the tests will cover
  noTest: string | null; // why a done commit has no test, when the plan says so
  sha: string | null; // SP01 and SP02 predate commit IDs: the plan names their SHA
  found: SprintCommit[];
  tested: TestRef[];
}

export interface Release {
  repo: string;
  tag: string;
  name: string;
  version: string | null; // "0.3.1" from tag "v0.3.1"
  url: string;
  date: string | null;
  draft: boolean;
  prerelease: boolean;
}

export interface Sprint {
  id: string;
  version: string;
  title: string;
  goal: string;
  status: string;
  commits: PlannedCommit[];
  releases: Release[]; // releases whose major.minor matches the sprint version
}

export interface Sprints {
  generated: string;
  source: { repo: string; branch: string; path: string; url: string };
  sprints: Sprint[];
  unplanned: SprintCommit[]; // tagged commits whose ID is not in the plan
  releases: Release[];
  tests: number; // tagged tests in tests.json
  errors: string[];
}
