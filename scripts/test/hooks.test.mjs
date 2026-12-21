import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { ROOT } from '../sprints.mjs';

const hook = (name) => path.join(ROOT, '.githooks', name);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raiko-hooks-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function commitMsg(text) {
  const file = path.join(tmp, 'COMMIT_EDITMSG');
  fs.writeFileSync(file, text);
  return spawnSync('sh', [hook('commit-msg'), file], { encoding: 'utf8' });
}

function prePush(lines) {
  return spawnSync('sh', [hook('pre-push'), 'origin', 'git@github.com:x/y.git'], {
    input: lines.map((l) => l + '\n').join(''),
    encoding: 'utf8',
  });
}

const zero = '0'.repeat(40);
const sha = 'a'.repeat(40);
const pushTo = (branch) => `refs/heads/adam ${sha} refs/heads/${branch} ${zero}`;

// Built from pieces so this file's own text holds no attribution.
const tool = 'Cl' + 'aude';
const trailer = 'Co-' + 'authored-by: Someone <a@b.c>';

describe('[SP03-C03] the commit-msg hook refuses attribution', () => {
  it('lets a plain message through', () => {
    assert.equal(commitMsg('SP03-C03 add the git hooks\n\nWhy it is needed.\n').status, 0);
  });

  it('refuses any co-author trailer', () => {
    const r = commitMsg(`SP03-C03 add hooks\n\n${trailer}\n`);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Co-authored-by/);
  });

  it('refuses tool names and "generated with" lines', () => {
    assert.equal(commitMsg(`SP03-C03 tidy up after ${tool}\n`).status, 1);
    assert.equal(commitMsg('SP03-C03 add hooks\n\nGenerated with some tool\n').status, 1);
    assert.equal(commitMsg('SP03-C03 add hooks\n\nThis was ' + 'AI' + '-assisted.\n').status, 1);
  });

  it('ignores comment lines and the diff below the scissors line', () => {
    const scissors = '# ' + '-'.repeat(24) + ' >8 ' + '-'.repeat(24);
    const text = `SP03-C03 add hooks\n# ${tool} wrote nothing here\n${scissors}\n+ ${trailer}\n`;
    assert.equal(commitMsg(text).status, 0);
  });
});

describe('[SP03-C03] the pre-push hook keeps shared branches to the pipeline', () => {
  it('lets adam through', () => {
    assert.equal(prePush([pushTo('adam')]).status, 0);
    assert.equal(prePush([]).status, 0);
  });

  for (const branch of ['main', 'test', 'review']) {
    it(`refuses a push to ${branch}, even next to an allowed one`, () => {
      const r = prePush([pushTo('adam'), pushTo(branch)]);
      assert.equal(r.status, 1);
      assert.match(r.stderr, new RegExp(`'${branch}'`));
    });
  }

  it('refuses deleting a shared branch', () => {
    assert.equal(prePush([`(delete) ${zero} refs/heads/main ${sha}`]).status, 1);
  });

  it('ships the hooks as LF, executable files', () => {
    const staged = execFileSync('git', ['ls-files', '-s', '--eol', '.githooks'], { cwd: ROOT, encoding: 'utf8' });
    for (const name of ['commit-msg', 'pre-push']) {
      const line = staged.split('\n').find((l) => l.endsWith(`.githooks/${name}`));
      assert.ok(line, `${name} is tracked`);
      assert.match(line, /^100755 /, `${name} is executable`);
      assert.match(line, /i\/lf/, `${name} is stored with LF`);
      assert.ok(!fs.readFileSync(hook(name), 'utf8').includes('\r'), `${name} is LF on disk`);
    }
  });
});
