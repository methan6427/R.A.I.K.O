# RAIKO sprints portal

One page: the sprint plan in `docs/sprints/sprints.json`, matched to what really happened.

- **Commits.** A commit belongs to a planned commit when its subject starts with the ID
  (`SP03-C07 add ...`). SP01 and SP02 predate IDs, so the plan names their SHA instead.
- **Pipeline.** The GitHub check state of each commit, and which of `test`, `review` and `main`
  it has reached.
- **Tests.** The tests tagged `[SPxx-Cyy]`, read from `docs/sprints/tests.json`
  (`npm run sprints` at the repo root writes it).
- **Releases.** GitHub releases, shown on the sprint whose `0.N` they match.

The plan is read from `review` (what passed CI), falling back to the default branch until
`review` exists. Data is cached for 30 seconds; Refresh skips the cache.

## Run it

```sh
cd apps/portal
npm ci
cp .env.example .env.local   # set GITHUB_TOKEN
npm run dev
```

`npm test` runs the matching tests (`src/lib/match.test.ts`) with Node's type stripping, Node 22.18
or newer. CI runs them, the lint and the build in the `portal` job.

## Deploy (Vercel, free tier)

1. Import the repo in Vercel and set **Root Directory** to `apps/portal`. The framework is detected.
2. Set the environment variables from `.env.example`: `GITHUB_TOKEN` (a fine-grained, read-only
   token for this repo: Contents, Metadata, Commit statuses), `PORTAL_PASSWORD`, and `PORTAL_REPO`
   if the repo moves.
3. Deploy. Without `PORTAL_PASSWORD` production answers 503 on purpose.

The token stays on the server: the browser only talks to `/api/sprints`.
