import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ROOT } from '../sprints.mjs';
import { FILES, buildNumber, checkVersions, main, readVersions, writeVersion } from '../versions.mjs';

const spec = (file) => FILES.find((f) => f.file === file);
const quiet = { log() {}, error() {} };

const LOCK = [
  '{',
  '  "name": "raiko",',
  '  "version": "0.2.1",',
  '  "packages": {',
  '    "": {',
  '      "name": "raiko",',
  '      "version": "0.2.1",',
  '      "workspaces": ["apps/backend"]',
  '    },',
  '    "apps/backend": {',
  '      "name": "@raiko/backend",',
  '      "version": "0.2.1",',
  '      "dependencies": { "x": "^1.0.0" }',
  '    },',
  '    "node_modules/@fastify/merge-json-schemas": {',
  '      "version": "0.2.1"',
  '    }',
  '  }',
  '}',
  '',
].join('\r\n');

describe('[SP03-C08] one version in every package and app', () => {
  it('every package.json, lockfile, pubspec.yaml and installer in the repo carries the root version', () => {
    const lines = [];
    const code = main([], ROOT, { log: (l) => lines.push(l), error: (l) => lines.push(l) });
    assert.equal(code, 0, lines.join('\n'));
  });

  it('derives the build number from the version, so it rises with every release', () => {
    assert.equal(buildNumber('0.3.0'), 300);
    assert.equal(buildNumber('0.3.1'), 301);
    assert.equal(buildNumber('0.4.0'), 400);
    assert.equal(buildNumber('1.0.0'), 10000);
    assert.ok(buildNumber('0.3.9') < buildNumber('0.4.0'));
    assert.throws(() => buildNumber('0.3.100'), /below 100/);
    assert.throws(() => buildNumber('0.3'), /not x\.y\.z/);
  });

  it('writes the version and nothing else, keeping CRLF and unrelated packages that share the number', () => {
    const lock = { file: 'package-lock.json', kind: 'lock', entries: ['', 'apps/backend'] };
    const out = writeVersion(lock, LOCK, '0.3.0');
    assert.equal(out, LOCK.replace(/"0\.2\.1"/g, (m, at) => (LOCK.slice(0, at).includes('merge-json-schemas') ? m : '"0.3.0"')));
    assert.match(out, /"node_modules\/@fastify\/merge-json-schemas": \{\r\n {6}"version": "0\.2\.1"/);
    assert.deepEqual(readVersions(lock, out).map((e) => e.version), ['0.3.0', '0.3.0', '0.3.0']);

    const app = spec('apps/mobile/pubspec.yaml');
    const pubspec = 'name: raiko_mobile\r\nversion: 0.2.1+2\r\nenvironment:\r\n  sdk: ^3.0.0\r\n';
    assert.equal(writeVersion(app, pubspec, '0.3.0'), pubspec.replace('0.2.1+2', '0.3.0+300'));
    const lib = spec('packages/raiko_ui/pubspec.yaml');
    assert.equal(writeVersion(lib, 'name: raiko_ui\nversion: 0.1.0\n', '0.3.0'), 'name: raiko_ui\nversion: 0.3.0\n');

    const iss = spec('tools/raiko-agent-setup.iss');
    const setup = '[Setup]\r\nAppVersion=0.2.1.1\r\nOutputDir=dist\r\nOutputBaseFilename=raiko-agent-setup-0.2.1.1\r\n';
    assert.equal(writeVersion(iss, setup, '0.3.0'), setup.replaceAll('0.2.1.1', '0.3.0'));
  });

  it('reports each file that disagrees, and a build number that does not match', () => {
    const found = [
      { spec: spec('package.json'), entries: [{ where: 'package.json', version: '0.3.0' }] },
      { spec: spec('apps/mobile/pubspec.yaml'), entries: [{ where: 'apps/mobile/pubspec.yaml', version: '0.3.0', build: 2 }] },
      { spec: spec('tools/package.json'), entries: [{ where: 'tools/package.json', version: '0.1.0' }] },
    ];
    const errors = checkVersions(found, '0.3.0');
    assert.equal(errors.length, 2);
    assert.match(errors[0], /apps\/mobile\/pubspec\.yaml build number is 2, expected 300/);
    assert.match(errors[1], /tools\/package\.json is 0\.1\.0, expected 0\.3\.0/);
  });

  it('refuses to set a version that is not x.y.z', () => {
    assert.equal(main(['set', '0.3'], ROOT, quiet), 2);
    assert.throws(() => writeVersion(spec('package.json'), '{\n  "version": "0.2.1"\n}\n', 'v0.3.0'), /not x\.y\.z/);
  });

  it('has release notes for 0.3.0, the release that closes SP03', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'docs/releases/v0.3.0.md')));
  });
});
