import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { pubspecVersion, releasePlan } from '../release.mjs';
import { ROOT } from '../sprints.mjs';

const plan = {
  sprints: [
    { id: 'SP01', title: 'One', status: 'done' },
    { id: 'SP02', title: 'Two', status: 'done' },
    { id: 'SP03', title: 'Three', status: 'in-progress' },
  ],
};

const ask = (over) => releasePlan({ rootVersion: '0.2.2', appVersion: '0.2.2', plan, notesExist: true, tags: ['v0.2.1'], ...over });

describe('[SP03-C06] a push to main releases only a new, finished, written-up version', () => {
  it('releases a new version of a done sprint that has notes', () => {
    const r = ask();
    assert.equal(r.release, true);
    assert.deepEqual([r.tag, r.notes, r.sprint], ['v0.2.2', 'docs/releases/v0.2.2.md', 'SP02']);
  });

  it('skips, without failing, a version that is already tagged or has no notes', () => {
    const tagged = ask({ rootVersion: '0.2.1', appVersion: '0.2.1' });
    assert.equal(tagged.release, false);
    assert.deepEqual(tagged.errors, []);
    assert.match(tagged.reason, /already released/);

    const unwritten = ask({ notesExist: false });
    assert.equal(unwritten.release, false);
    assert.deepEqual(unwritten.errors, []);
  });

  it('fails when the phone app and package.json disagree', () => {
    assert.match(ask({ appVersion: '0.2.1' }).errors.join(), /keep them the same/);
  });

  it('fails when the version belongs to no sprint', () => {
    assert.match(ask({ rootVersion: '0.9.0', appVersion: '0.9.0' }).errors.join(), /belongs to no sprint/);
    assert.match(ask({ rootVersion: '1.2.0', appVersion: '1.2.0' }).errors.join(), /belongs to no sprint/);
  });

  it('fails when the notes are written but the sprint is not done', () => {
    assert.match(ask({ rootVersion: '0.3.0', appVersion: '0.3.0' }).errors.join(), /SP03 is in-progress/);
    assert.equal(ask({ rootVersion: '0.3.0', appVersion: '0.3.0', notesExist: false }).errors.length, 0);
  });

  it('reads the version from a pubspec line with a build number', () => {
    assert.equal(pubspecVersion('name: x\nversion: 0.3.0+30000\n'), '0.3.0');
    assert.equal(pubspecVersion('name: x\n'), null);
  });

  it('signs release builds with the key from key.properties, and falls back to debug', () => {
    const gradle = fs.readFileSync(path.join(ROOT, 'apps/mobile/android/app/build.gradle.kts'), 'utf8');
    assert.match(gradle, /rootProject\.file\("key\.properties"\)/);
    assert.match(gradle, /if \(keyProperties\.isEmpty\) "debug" else "release"/);
    const ignored = fs.readFileSync(path.join(ROOT, 'apps/mobile/android/.gitignore'), 'utf8');
    for (const pattern of ['key.properties', '**/*.jks', '**/*.keystore']) assert.ok(ignored.includes(pattern), `${pattern} is ignored`);
  });
});
