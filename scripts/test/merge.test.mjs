import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { MergeConflict, main, mergeInto } from '../../.github/actions/merge-into/merge.mjs';

const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

// A throwaway repo. Identity and dates come from env, so nothing touches the real git config,
// and hooks are switched off so the repo's own hooks do not run here.
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raiko-merge-'));
  dirs.push(dir);
  let tick = 0;
  const env = () => {
    const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();
    return {
      ...process.env,
      GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.com',
      GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.com',
      GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
    };
  };
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args], {
      cwd: dir, env: env(), encoding: 'utf8',
    }).trim();
  const commit = (file, text, subject) => {
    fs.writeFileSync(path.join(dir, file), text);
    git('add', file);
    git('commit', '-q', '-m', subject);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'test');
  return { dir, git, commit };
}

const id = (n) => 'SP09-C' + String(n).padStart(2, '0');

describe('[SP03-C05] the pipeline brings adam onto test', () => {
  it('leaves test as it is when adam has nothing new', () => {
    const r = repo();
    const base = r.commit('a.txt', 'a\n', 'first');
    assert.deepEqual(mergeInto({ base, head: base, message: 'Merge adam into test', cwd: r.dir }), { mode: 'up-to-date', sha: base });
  });

  it('fast-forwards, so test shows the sprint commit itself', () => {
    const r = repo();
    const base = r.commit('a.txt', 'a\n', 'first');
    const head = r.commit('b.txt', 'b\n', id(1) + ' add b');
    const result = mergeInto({ base, head, message: 'Merge adam into test', cwd: r.dir });
    assert.deepEqual(result, { mode: 'fast-forward', sha: head });
    assert.equal(r.git('rev-parse', 'HEAD'), head);
  });

  it('makes the same merge commit every time, named after the latest pushed commit', () => {
    const r = repo();
    r.commit('a.txt', 'a\n', 'first');
    r.git('switch', '-q', '-c', 'adam');
    r.commit('b.txt', 'b\n', id(1) + ' add b');
    const head = r.commit('c.txt', 'c\n', id(2) + ' add c');
    r.git('switch', '-q', 'test');
    const base = r.commit('d.txt', 'd\n', 'hotfix on test');

    const first = mergeInto({ base, head, message: 'Merge adam into test', cwd: r.dir });
    const again = mergeInto({ base, head, message: 'Merge adam into test', cwd: r.dir });
    assert.equal(first.mode, 'merge');
    assert.equal(first.sha, again.sha);
    assert.equal(r.git('log', '-1', '--format=%s', first.sha), id(2) + ' add c');
    assert.equal(r.git('log', '-1', '--format=%b', first.sha), 'Merge adam into test');
    assert.equal(r.git('log', '-1', '--format=%an', first.sha), 'github-actions[bot]');
    assert.equal(r.git('rev-list', '--parents', '-n', '1', first.sha).split(' ').length, 3);
  });

  it('stops on a conflict and names the files', () => {
    const r = repo();
    r.commit('a.txt', 'a\n', 'first');
    r.git('switch', '-q', '-c', 'adam');
    const head = r.commit('a.txt', 'adam\n', id(1) + ' change a');
    r.git('switch', '-q', 'test');
    const base = r.commit('a.txt', 'test\n', 'change a on test');
    assert.throws(() => mergeInto({ base, head, message: 'm', cwd: r.dir }), (e) => e instanceof MergeConflict && e.files.join() === 'a.txt');
  });

  it('writes the outputs, or a summary of the conflict, for the workflow', () => {
    const r = repo();
    const base = r.commit('a.txt', 'a\n', 'first');
    const head = r.commit('b.txt', 'b\n', 'second');
    const output = path.join(r.dir, '..', path.basename(r.dir) + '.out');
    dirs.push(output);
    const log = console.log;
    console.log = () => {};
    try {
      assert.equal(main({ ...process.env, BASE_SHA: base, HEAD_SHA: head, MESSAGE: 'm', GITHUB_OUTPUT: output }, r.dir), 0);
    } finally {
      console.log = log;
    }
    assert.equal(fs.readFileSync(output, 'utf8'), `sha=${head}\nmode=fast-forward\n`);
  });
});
