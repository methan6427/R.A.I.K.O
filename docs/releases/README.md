# Release notes

One file per release: `v<version>.md`, for example `v0.3.0.md`. When `main` moves, `cd.yml`
publishes the GitHub release `v<version>` with this file as its text, but only if the version
has no tag yet and its sprint is done. Without the file, `main` moves and nothing is released.

Sprint N ships as 0.N.x: `v0.3.0` closes SP03, `v0.3.1` is a fix on top of it.

Use this shape. The phone app's updater (SP06) shows the "What is new" section to the user, so
write it for them, not for developers.

```markdown
# RAIKO v0.3.0

## What is new
- One line per change a user would notice.

## Fixes
- One line per fix.

## For developers
- Pipeline, tooling and other changes users do not see.
```
