import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ROOT } from '../sprints.mjs';

const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const workflows = () =>
  fs.readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f)).map((f) => ({ name: f, text: read(path.join(WORKFLOWS, f)) }));
const ci = () => read(path.join(WORKFLOWS, 'ci.yml'));

/** The top-level keys of the `jobs:` block, with their `name:` when they set one. */
export function jobsOf(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === 'jobs:');
  const jobs = {};
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const job = /^ {2}([\w-]+):\s*$/.exec(line);
    if (job) jobs[(current = job[1])] = {};
    const name = /^ {4}name:\s*(.+)$/.exec(line);
    if (name && current) jobs[current].name = name[1].trim();
  }
  return jobs;
}

const envOf = (text, key) => new RegExp(`^ {2}${key}:\\s*"([^"]*)"`, 'm').exec(text)?.[1];

describe('[SP03-C04] CI keeps the contract branch protection relies on', () => {
  it('has the required jobs "check" and "build" under those exact names', () => {
    const jobs = jobsOf(ci());
    assert.equal(jobs.check?.name, 'check');
    assert.equal(jobs.build?.name, 'build');
  });

  it('runs on pull requests to every shared branch and can be called by other workflows', () => {
    const text = ci();
    assert.match(text, /pull_request:\n\s+branches: \[test, review, main\]/);
    assert.match(text, /workflow_call:/);
  });

  it('never skips by path, and every workflow states its permissions', () => {
    for (const { name, text } of workflows()) {
      assert.doesNotMatch(text, /^\s*paths(-ignore)?:/m, `${name} filters by path`);
      assert.match(text, /^permissions:/m, `${name} has no top-level permissions`);
    }
  });

  it('pins every action to a release, never to a branch', () => {
    for (const { name, text } of workflows()) {
      for (const [, ref] of text.matchAll(/uses:\s*([^\s#]+)/g)) {
        if (ref.startsWith('./')) continue;
        assert.match(ref, /@v\d+(\.\d+)*$/, `${name} uses ${ref}`);
      }
    }
  });

  it('checks every Flutter package in the repo', () => {
    const listed = envOf(ci(), 'FLUTTER_PACKAGES').split(/\s+/).sort();
    const found = execFileSync('git', ['ls-files', '*pubspec.yaml'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map((f) => path.posix.dirname(f))
      .sort();
    assert.deepEqual(listed, found);
  });

  it('pins one Flutter version in every workflow that sets it', () => {
    const versions = new Set(workflows().map((w) => envOf(w.text, 'FLUTTER_VERSION')).filter(Boolean));
    assert.equal(versions.size, 1, `Flutter versions differ: ${[...versions].join(', ')}`);
    assert.match([...versions][0], /^\d+\.\d+\.\d+$/);
  });

  it('only calls npm scripts that exist', () => {
    const scripts = JSON.parse(read(path.join(ROOT, 'package.json'))).scripts;
    const tools = JSON.parse(read(path.join(ROOT, 'tools', 'package.json'))).scripts;
    const portal = JSON.parse(read(path.join(ROOT, 'apps', 'portal', 'package.json'))).scripts;
    for (const { name, text } of workflows()) {
      for (const [, script] of text.matchAll(/npm run ([\w:-]+)/g)) {
        assert.ok(script in scripts || script in tools || script in portal, `${name} runs missing script ${script}`);
      }
    }
  });
});
