import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  ROOT,
  PLAN_PATH,
  collectTests,
  compareVersions,
  registryProblems,
  renderMarkdown,
  tagsIn,
  validatePlan,
} from '../sprints.mjs';

// Fake IDs are built from pieces, so the registry never reads them as real tags of this file.
const tag = (id) => '[' + id + ']';

const commit = (id, extra = {}) => ({ id, repo: 'raiko', status: 'planned', title: 'work', tests: 'some test', ...extra });

function plan(sprints) {
  return { schemaVersion: 1, project: 'RAIKO', repos: { raiko: 'https://github.com/x/y' }, sprints };
}

function sprint(n, version, commits, status = 'planned') {
  const id = 'SP' + String(n).padStart(2, '0');
  return { id, version, title: 'Sprint ' + n, goal: 'A goal.', status, commits };
}

const twoSprints = () =>
  plan([
    sprint(1, '0.1.0', [commit('SP01-C01', { status: 'done', sha: 'abc1234' })], 'done'),
    sprint(2, '0.2.0', [commit('SP02-C01')]),
  ]);

describe('[SP03-C02] the sprint plan is checked', () => {
  it('accepts the real plan', () => {
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, PLAN_PATH), 'utf8'));
    assert.deepEqual(validatePlan(real), []);
  });

  it('accepts a small valid plan', () => {
    assert.deepEqual(validatePlan(twoSprints()), []);
  });

  it('requires sprint N to ship as 0.N.x', () => {
    const p = twoSprints();
    p.sprints[1].version = '0.3.0';
    assert.match(validatePlan(p).join('\n'), /SP02: version 0\.3\.0 must be 0\.2\.x/);
  });

  it('requires sprint and commit IDs in order, with no gaps', () => {
    const p = twoSprints();
    p.sprints[1].id = 'SP03';
    assert.match(validatePlan(p).join('\n'), /expected id SP02/);

    const q = twoSprints();
    q.sprints[1].commits.push(commit('SP02-C03'));
    assert.match(validatePlan(q).join('\n'), /expected id SP02-C02/);
  });

  it('keeps sprint status in step with its commits', () => {
    const p = twoSprints();
    p.sprints[1].commits[0].status = 'done';
    assert.match(validatePlan(p).join('\n'), /every commit is done, so the sprint is done/);

    const q = twoSprints();
    q.sprints[1].commits[0].status = 'in-progress';
    assert.match(validatePlan(q).join('\n'), /marked planned, but some commits have started/);
  });

  it('allows a sha only before the tracked sprints', () => {
    const p = plan([
      sprint(1, '0.1.0', [commit('SP01-C01')]),
      sprint(2, '0.2.0', [commit('SP02-C01')]),
      sprint(3, '0.3.0', [commit('SP03-C01', { sha: 'abc1234' })]),
    ]);
    assert.match(validatePlan(p).join('\n'), /SP03-C01: from SP03 on/);
  });

  it('rejects unknown repos, statuses and missing fields', () => {
    const p = twoSprints();
    Object.assign(p.sprints[1].commits[0], { repo: 'other', status: 'maybe', tests: '' });
    const text = validatePlan(p).join('\n');
    assert.match(text, /repo "other" is not in repos/);
    assert.match(text, /status must be one of/);
    assert.match(text, /tests is required/);
  });

  it('orders versions by number, not text', () => {
    assert.ok(compareVersions('0.10.0', '0.9.3') > 0);
    assert.ok(compareVersions('0.2.1', '0.2.1') === 0);
  });
});

describe('[SP03-C02] tests are tied to the plan by their tag', () => {
  const id = 'SP09-C' + '01';

  it('reads tags in single, double and backtick quotes', () => {
    const src = [
      `test('${tag(id)} first', () {});`,
      `it("${tag(id)} second", () => {});`,
      'describe(`' + tag(id) + ' third`, () => {});',
      `test('not tagged ${tag(id)}', () {});`,
    ].join('\n');
    assert.deepEqual(tagsIn(src).map((t) => t.name), ['first', 'second', 'third']);
  });

  it('groups tests by ID and sorts them by file', () => {
    const tests = collectTests({
      'b_test.dart': `test('${tag(id)} b', () {});`,
      'a.test.ts': `it('${tag(id)} a', () => {});`,
    });
    assert.deepEqual(tests, { [id]: [{ file: 'a.test.ts', name: 'a' }, { file: 'b_test.dart', name: 'b' }] });
  });

  const tracked = () =>
    plan([
      sprint(1, '0.1.0', [commit('SP01-C01', { status: 'done' })], 'done'),
      sprint(2, '0.2.0', [commit('SP02-C01', { status: 'done' })], 'done'),
      sprint(3, '0.3.0', [commit('SP03-C01', { status: 'done' }), commit('SP03-C02', { status: 'done', noTest: 'Docs only.' })], 'done'),
    ]);

  it('passes when every done commit from SP03 on has a test or a reason', () => {
    const tests = { ['SP03-C' + '01']: [{ file: 'x.test.mjs', name: 'x' }] };
    assert.deepEqual(registryProblems({ plan: tracked(), tests, subjects: ['SP03-C' + '01 do the thing', 'plain subject'] }), []);
  });

  it('flags a done commit with no test', () => {
    const text = registryProblems({ plan: tracked(), tests: {}, subjects: [] }).join('\n');
    assert.match(text, /SP03-C01 is marked done but no test/);
    assert.doesNotMatch(text, /SP03-C02|SP01|SP02/);
  });

  it('flags tags and commit subjects that use an ID the plan does not have', () => {
    const unknown = 'SP03-C' + '77';
    const tests = { ['SP03-C' + '01']: [{ file: 'x.test.mjs', name: 'x' }], [unknown]: [{ file: 'y_test.dart', name: 'y' }] };
    const text = registryProblems({ plan: tracked(), tests, subjects: [unknown + ' stray work'] }).join('\n');
    assert.match(text, /SP03-C77 \(in y_test\.dart\) is not in/);
    assert.match(text, /commit "SP03-C77 stray work" uses an ID/);
  });

  it('renders the same markdown for the same input', () => {
    const p = tracked();
    assert.equal(renderMarkdown(p, {}), renderMarkdown(p, {}));
    assert.match(renderMarkdown(p, {}), /\| SP03-C02 \|  \| done \| work \| some test \| none: Docs only\. \|/);
  });
});
