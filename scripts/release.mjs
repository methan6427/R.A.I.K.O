// Decides whether a push to main publishes a release. cd.yml runs it; GITHUB_OUTPUT gets
// release=true|false, version, tag, notes and sprint.
//
//   release   the version is new (no tag v<version> yet) and docs/releases/v<version>.md exists.
//   skip      the version already has a tag, or it has no notes yet: main moved without a
//             release, which is fine. Bump the version and write the notes to release.
//   fail      the version is not x.y.z, the root package.json and the phone app disagree,
//             it does not belong to a sprint (0.N.x is sprint N), or that sprint is not done.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PLAN_PATH, ROOT, parseVersion, sprintNumber } from './sprints.mjs';

export const PUBSPEC_PATH = 'apps/mobile/pubspec.yaml';
export const notesPath = (version) => `docs/releases/v${version}.md`;

/** The x.y.z part of a pubspec `version: x.y.z+build` line, or null. */
export function pubspecVersion(text) {
  return /^version:\s*(\d+\.\d+\.\d+)(?:\+\d+)?\s*$/m.exec(text)?.[1] ?? null;
}

export function releasePlan({ rootVersion, appVersion, plan, notesExist, tags }) {
  const errors = [];
  const v = parseVersion(rootVersion);
  if (!v) errors.push(`package.json version "${rootVersion}" is not x.y.z`);
  if (appVersion !== rootVersion) errors.push(`${PUBSPEC_PATH} is ${appVersion ?? 'missing a version'}, package.json is ${rootVersion}: keep them the same`);

  let sprint = null;
  if (v) {
    sprint = plan.sprints.find((s) => sprintNumber(s.id) === v.minor && v.major === 0) ?? null;
    if (!sprint) errors.push(`version ${rootVersion} belongs to no sprint: 0.N.x ships sprint N`);
    else if (sprint.status !== 'done' && notesExist) errors.push(`${sprint.id} is ${sprint.status}: finish the sprint before releasing ${rootVersion}`);
  }
  if (errors.length > 0) return { release: false, errors };

  const tag = `v${rootVersion}`;
  const base = { version: rootVersion, tag, notes: notesPath(rootVersion), sprint: sprint.id, errors };
  if (tags.includes(tag)) return { ...base, release: false, reason: `${tag} is already released. Bump the version to release again.` };
  if (!notesExist) return { ...base, release: false, reason: `${base.notes} does not exist, so ${tag} is not released yet.` };
  return { ...base, release: true, reason: `Releasing ${tag} (${sprint.id}: ${sprint.title}).` };
}

export function main(cwd = ROOT, env = process.env, log = console) {
  const read = (p) => fs.readFileSync(path.join(cwd, p), 'utf8');
  const rootVersion = JSON.parse(read('package.json')).version;
  const result = releasePlan({
    rootVersion,
    appVersion: pubspecVersion(read(PUBSPEC_PATH)),
    plan: JSON.parse(read(PLAN_PATH)),
    notesExist: fs.existsSync(path.join(cwd, notesPath(rootVersion))),
    tags: execFileSync('git', ['tag', '--list'], { cwd, encoding: 'utf8' }).split('\n').map((t) => t.trim()).filter(Boolean),
  });
  if (result.errors.length > 0) {
    for (const e of result.errors) log.log(`::error::${e}`);
    return 1;
  }
  log.log(result.release ? result.reason : `::notice::${result.reason}`);
  if (env.GITHUB_OUTPUT) {
    const out = ['release', 'version', 'tag', 'notes', 'sprint'].map((k) => `${k}=${result[k]}`).join('\n');
    fs.appendFileSync(env.GITHUB_OUTPUT, out + '\n');
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  process.exitCode = main();
}
