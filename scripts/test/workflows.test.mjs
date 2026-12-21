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

describe('[SP04-C08] Dart formatting blocks CI', () => {
  /** The shell script of the step that checks the Flutter packages. */
  const flutterStep = () => {
    const text = ci();
    const start = text.indexOf('- name: Flutter packages');
    assert.ok(start >= 0, 'ci.yml has no "Flutter packages" step');
    const next = text.indexOf('\n      - ', start + 1);
    return text.slice(start, next < 0 ? undefined : next);
  };

  it('fails the build when dart format would change a file', () => {
    const step = flutterStep();
    const check = /if ! dart format --output=none --set-exit-if-changed lib test[^\n]*; then\n([\s\S]*?)\n\s*fi/.exec(step);
    assert.ok(check, 'the step does not run dart format --set-exit-if-changed on lib and test');
    assert.match(check[1], /::error /, 'a format failure is not reported as an error');
    assert.match(check[1], /exit 1/, 'a format failure does not fail the step');
    assert.doesNotMatch(check[1], /::warning/, 'a format failure is still only a warning');
  });

  it('checks the format before analyze and the tests, in every package', () => {
    const step = flutterStep();
    assert.match(step, /for pkg in \$FLUTTER_PACKAGES; do/);
    const format = step.indexOf('dart format');
    assert.ok(format < step.indexOf('flutter analyze') && format < step.indexOf('flutter test'));
  });

  it('every Dart package is formatted now', { skip: !hasDart() && 'dart is not installed here' }, () => {
    for (const pkg of envOf(ci(), 'FLUTTER_PACKAGES').split(/\s+/)) {
      const dirs = ['lib', 'test'].filter((dir) => fs.existsSync(path.join(ROOT, pkg, dir)));
      try {
        execFileSync('dart', ['format', '--output=none', '--set-exit-if-changed', ...dirs], {
          cwd: path.join(ROOT, pkg),
          encoding: 'utf8',
          shell: process.platform === 'win32',
        });
      } catch (error) {
        assert.fail(`${pkg} is not formatted:\n${error.stdout ?? error.message}`);
      }
    }
  });
});

describe('[SP05-C06] the Linux agent is built, started and released', () => {
  it('CI builds it on Linux and runs the real binary', () => {
    const text = ci();
    assert.ok('agent-linux' in jobsOf(text));
    const job = text.slice(text.indexOf('\n  agent-linux:'), text.indexOf('\n  portal:'));
    assert.match(job, /runs-on: ubuntu-latest/);
    assert.match(job, /npm run bundle:linux/);
    assert.match(job, /node smoke-agent\.mjs linux \.\/dist\/raiko-agent-linux/);
  });

  it('a release waits for it and publishes it', () => {
    const cd = read(path.join(WORKFLOWS, 'cd.yml'));
    assert.match(cd, /needs: \[plan, apk, desktop, agent, agent-linux\]/);
    assert.match(cd, /^\s+out\/raiko-agent-linux-\$\{\{ needs\.plan\.outputs\.tag \}\}$/m);
  });
});

function hasDart() {
  try {
    execFileSync('dart', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' });
    return true;
  } catch {
    return false;
  }
}
