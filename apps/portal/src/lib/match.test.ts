import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collect, idOf, legacyShas, match, mismatch, versionOf, type Branch, type PlanFile } from "./match.ts";
import type { Person, RawCommit, Release, Sprints } from "./types.ts";

// IDs are built in pieces so the registry does not read them as tags for this file.
const id = (sprint: number, commit: number) =>
  `SP${String(sprint).padStart(2, "0")}-C${String(commit).padStart(2, "0")}`;

const adam: Person = { key: "adam", login: "adam", name: "Adam", avatar: null, bot: false };

function raw(oid: string, message: string, date = "2026-12-01T10:00:00Z"): RawCommit {
  return { oid, message, date, url: `https://github.com/o/r/commit/${oid}`, author: adam, status: null };
}

const source: Sprints["source"] = {
  repo: "owner/RAIKO",
  branch: "review",
  path: "docs/sprints/sprints.json",
  url: "https://github.com/owner/RAIKO/blob/review/docs/sprints/sprints.json",
};

function release(tag: string, date: string): Release {
  return { repo: "owner/RAIKO", tag, name: tag, version: versionOf(tag), url: "", date, draft: false, prerelease: false };
}

const plan: PlanFile = {
  repos: { raiko: "https://github.com/owner/RAIKO.git" },
  sprints: [
    {
      id: "SP02",
      version: "0.2.1",
      title: "old",
      status: "done",
      commits: [{ id: id(2, 1), repo: "raiko", status: "done", sha: "abcdef1", title: "legacy", tests: "t" }],
    },
    {
      id: "SP03",
      version: "0.3.0",
      title: "now",
      status: "in-progress",
      commits: [
        { id: id(3, 1), repo: "raiko", status: "done", title: "one", tests: "t" },
        { id: id(3, 2), repo: "raiko", status: "planned", title: "two", tests: "t" },
        { id: id(3, 3), repo: "raiko", status: "done", title: "three", tests: "t", noTest: "docs only" },
      ],
    },
  ],
};

describe("sprint matching", () => {
  it("[SP03-C07] commits are matched by the ID in their subject across branches", () => {
    const legacy = legacyShas(plan);
    const one = raw("1111111aaaa", `${id(3, 1)} add the first thing`, "2026-12-02T00:00:00Z");
    const branches: Branch[] = [
      { name: "adam", commits: [raw("2222222bbbb", `${id(3, 2)} second`, "2026-12-03T00:00:00Z"), one] },
      { name: "test", commits: [one, raw("3333333cccc", "fix a typo")] },
      { name: "main", commits: [one] },
    ];
    const commits = collect("owner/RAIKO", branches, legacy);
    assert.deepEqual(
      commits.map((c) => [c.id, c.branches]),
      [
        [id(3, 1), ["adam", "test", "main"]],
        [id(3, 2), ["adam"]],
      ],
    );
    assert.equal(idOf(raw("x", `Revert "${id(3, 1)} add"`), legacy), null);
    assert.equal(idOf(raw("x", `${id(3, 1)}0 longer`), legacy)?.id, `${id(3, 1)}0`);
  });

  it("[SP03-C07] sprints from before commit IDs are matched by their SHA", () => {
    const legacy = legacyShas({ sprints: [{ commits: [{ id: "A", sha: "ABCDEF1" }, { id: "B", sha: "abc" }] }] });
    assert.deepEqual([...legacy], [["abcdef1", "A"]]);
    const commits = collect("owner/RAIKO", [{ name: "main", commits: [raw("abcdef1999", "old work")] }], legacyShas(plan));
    assert.equal(commits[0].id, id(2, 1));
    assert.equal(commits[0].legacy, true);
  });

  it("[SP03-C07] the plan and git disagreeing is shown, and releases join their sprint by major.minor", () => {
    const commits = collect(
      "owner/RAIKO",
      [{ name: "adam", commits: [raw("2222222bbbb", `${id(3, 2)} two`), raw("9999999", `${id(9, 1)} stray`)] }],
      legacyShas(plan),
    );
    const out = match({
      plan,
      repos: ["owner/RAIKO"],
      source,
      commits,
      releases: [release("v0.2.1", "2026-05-01T00:00:00Z"), release("v0.3.0", "2026-12-20T00:00:00Z")],
      tests: {},
    });
    const [sp2, sp3] = out.sprints;
    assert.equal(sp3.commits[0].repo, "owner/RAIKO");
    assert.equal(mismatch(sp3.commits[0]), "marked done, but no commit has this ID");
    assert.equal(mismatch(sp3.commits[1]), "committed, but the plan does not say done yet");
    assert.equal(mismatch(sp2.commits[0]), "marked done, but abcdef1 is not on any branch read");
    assert.deepEqual(out.unplanned.map((c) => c.id), [id(9, 1)]);
    assert.deepEqual(sp2.releases.map((r) => r.tag), ["v0.2.1"]);
    assert.deepEqual(sp3.releases.map((r) => r.tag), ["v0.3.0"]);
    assert.deepEqual(out.releases.map((r) => r.tag), ["v0.3.0", "v0.2.1"]);
    assert.equal(versionOf("raiko-agent"), null);
  });

  it("[SP03-C07] tests come from tests.json and link to the branch the plan was read from", () => {
    const out = match({
      plan,
      repos: ["owner/RAIKO"],
      source,
      commits: [],
      releases: [],
      tests: {
        tests: {
          [id(3, 1)]: [
            { file: "scripts/test/a.test.mjs", name: "a works" },
            { file: "", name: "dropped: no file" },
          ],
          [id(3, 2)]: "not a list",
        },
      },
    });
    const [one, two, three] = out.sprints[1].commits;
    assert.deepEqual(one.tested, [
      {
        file: "scripts/test/a.test.mjs",
        name: "a works",
        url: "https://github.com/owner/RAIKO/blob/review/scripts/test/a.test.mjs",
      },
    ]);
    assert.deepEqual(two.tested, []);
    assert.equal(three.noTest, "docs only");
    assert.equal(out.tests, 1);
  });
});
