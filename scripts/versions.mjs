// One version everywhere: every package.json, the npm lockfiles' own entries, every
// pubspec.yaml and both installer scripts carry the root package.json version.
//
//   node scripts/versions.mjs            check: list every file that disagrees, exit 1 if any
//   node scripts/versions.mjs set 0.3.1  write 0.3.1 into every file
//
// The phone and desktop apps also carry a build number (pubspec `x.y.z+build`), which Android
// uses as versionCode. It is derived, never typed: major*10000 + minor*100 + patch, so it only
// goes up when the version does (0.3.0 -> 300, 0.3.1 -> 301, 0.4.0 -> 400).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROOT, parseVersion } from './sprints.mjs';

/** Every file that carries the version, and how. */
export const FILES = [
  { file: 'package.json', kind: 'package' },
  { file: 'apps/backend/package.json', kind: 'package' },
  { file: 'apps/agent-windows/package.json', kind: 'package' },
  { file: 'packages/shared_types/package.json', kind: 'package' },
  { file: 'apps/portal/package.json', kind: 'package' },
  { file: 'tools/package.json', kind: 'package' },
  { file: 'package-lock.json', kind: 'lock', entries: ['', 'apps/backend', 'apps/agent-windows', 'packages/shared_types'] },
  { file: 'apps/portal/package-lock.json', kind: 'lock', entries: [''] },
  { file: 'tools/package-lock.json', kind: 'lock', entries: [''] },
  { file: 'apps/mobile/pubspec.yaml', kind: 'pubspec', build: true },
  { file: 'apps/desktop/pubspec.yaml', kind: 'pubspec', build: true },
  { file: 'packages/raiko_ui/pubspec.yaml', kind: 'pubspec', build: false },
  { file: 'packages/raiko_client/pubspec.yaml', kind: 'pubspec', build: false },
  { file: 'packages/shared_theme/pubspec.yaml', kind: 'pubspec', build: false },
  { file: 'tools/raiko-agent-setup.iss', kind: 'iss' },
  { file: 'tools/raiko-desktop-setup.iss', kind: 'iss' },
];

export function buildNumber(version) {
  const v = parseVersion(version);
  if (!v) throw new Error(`version "${version}" is not x.y.z`);
  if (v.minor > 99 || v.patch > 99) throw new Error(`version ${version}: minor and patch must stay below 100`);
  return v.major * 10000 + v.minor * 100 + v.patch;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The object a lockfile keeps for one package: `"<key>": {` up to its first nested object,
// which is where npm writes name and version.
const lockEntry = (key) => new RegExp(`("${escape(key)}": \\{[^{}]*?"version": ")([^"]*)(")`);
const TOP_VERSION = /^( {2}"version": ")([^"]*)(")/m;
const PUBSPEC = /^version:[ \t]*([^\s+]+)(?:\+(\d+))?[ \t]*$/m;
const ISS_VERSION = /^AppVersion=(.*?)\r?$/m;
const ISS_OUTPUT = /^OutputBaseFilename=(raiko-[a-z]+-setup)-(.*?)\r?$/m;

/** What a file says, as [{ where, version, build? }]. A missing field reads as version null. */
export function readVersions(spec, text) {
  const where = (part) => (part ? `${spec.file} (${part})` : spec.file);
  switch (spec.kind) {
    case 'package':
      return [{ where: where(), version: TOP_VERSION.exec(text)?.[2] ?? null }];
    case 'lock':
      return [
        { where: where('top'), version: TOP_VERSION.exec(text)?.[2] ?? null },
        ...spec.entries.map((key) => ({ where: where(key === '' ? 'root package' : key), version: lockEntry(key).exec(text)?.[2] ?? null })),
      ];
    case 'pubspec': {
      const m = PUBSPEC.exec(text);
      return [{ where: where(), version: m?.[1] ?? null, build: m?.[2] === undefined ? null : Number(m[2]) }];
    }
    case 'iss':
      return [
        { where: where('AppVersion'), version: ISS_VERSION.exec(text)?.[1] ?? null },
        { where: where('OutputBaseFilename'), version: ISS_OUTPUT.exec(text)?.[2] ?? null },
      ];
    default:
      throw new Error(`unknown kind ${spec.kind}`);
  }
}

/** The file's text with `version` written in, everything else left byte for byte. */
export function writeVersion(spec, text, version) {
  buildNumber(version); // refuses anything that is not a usable x.y.z
  const put = (re, t, value) => {
    if (!re.test(t)) throw new Error(`${spec.file}: no version field to update (${re})`);
    return t.replace(re, (_, a, _b, c) => `${a}${value}${c}`);
  };
  switch (spec.kind) {
    case 'package':
      return put(TOP_VERSION, text, version);
    case 'lock':
      return spec.entries.reduce((t, key) => put(lockEntry(key), t, version), put(TOP_VERSION, text, version));
    case 'pubspec':
      if (!PUBSPEC.test(text)) throw new Error(`${spec.file}: no version line`);
      return text.replace(PUBSPEC, `version: ${version}${spec.build ? `+${buildNumber(version)}` : ''}`);
    case 'iss':
      if (!ISS_VERSION.test(text) || !ISS_OUTPUT.test(text)) throw new Error(`${spec.file}: no AppVersion or OutputBaseFilename`);
      return text
        .replace(ISS_VERSION, (line) => line.replace(/=.*?(\r?)$/, `=${version}$1`))
        .replace(ISS_OUTPUT, (line, name) => line.replace(/=.*?(\r?)$/, `=${name}-${version}$1`));
    default:
      throw new Error(`unknown kind ${spec.kind}`);
  }
}

/** Every disagreement with `expected`, as readable lines. Empty means all files agree. */
export function checkVersions(found, expected) {
  const errors = [];
  if (!parseVersion(expected)) return [`package.json version "${expected}" is not x.y.z`];
  const build = buildNumber(expected);
  for (const { spec, entries } of found) {
    for (const e of entries) {
      if (e.version !== expected) errors.push(`${e.where} is ${e.version ?? 'missing a version'}, expected ${expected}`);
    }
    if (spec.kind === 'pubspec' && spec.build) {
      const b = entries[0].build;
      if (b !== build) errors.push(`${spec.file} build number is ${b ?? 'missing'}, expected ${build} (major*10000 + minor*100 + patch)`);
    }
  }
  return errors;
}

export function main(args = process.argv.slice(2), cwd = ROOT, log = console) {
  const full = (f) => path.join(cwd, f);
  if (args[0] === 'set') {
    const version = args[1];
    if (!parseVersion(version)) {
      log.error(`usage: node scripts/versions.mjs set x.y.z (got "${version ?? ''}")`);
      return 2;
    }
    for (const spec of FILES) fs.writeFileSync(full(spec.file), writeVersion(spec, fs.readFileSync(full(spec.file), 'utf8'), version));
    log.log(`Set ${version} (build ${buildNumber(version)}) in ${FILES.length} files.`);
    return 0;
  }
  if (args.length > 0) {
    log.error('usage: node scripts/versions.mjs [set x.y.z]');
    return 2;
  }
  const expected = JSON.parse(fs.readFileSync(full('package.json'), 'utf8')).version;
  const found = FILES.map((spec) => ({ spec, entries: readVersions(spec, fs.readFileSync(full(spec.file), 'utf8')) }));
  const errors = checkVersions(found, expected);
  for (const e of errors) log.log(`::error::${e}`);
  if (errors.length === 0) log.log(`All ${FILES.length} files are at ${expected}.`);
  return errors.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  process.exitCode = main();
}
