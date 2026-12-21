import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { startAgentPage } from '../../tools/agent-page.mjs';
import { desktopEntry, openAutostart } from '../../tools/autostart.mjs';
import { agentDeb } from '../../tools/linux-package.mjs';
import { withoutConsole } from '../../tools/windows-exe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

/** An .iss file's sections, without its comments. */
function sectionsOf(file) {
  const sections = {};
  let name;
  for (const line of read(file).split('\n')) {
    if (line.startsWith(';')) continue;
    const header = /^\[(\w+)\]$/.exec(line);
    if (header) sections[(name = header[1])] = [];
    else if (line.trim()) sections[name].push(line);
  }
  return sections;
}

for (const file of ['tools/raiko-agent-setup.iss', 'tools/raiko-desktop-setup.iss']) {
  describe(`[SP04-C13] ${path.basename(file)}`, () => {
    const sections = sectionsOf(file);

    it('asks nothing and needs no administrator', () => {
      const setup = sections.Setup;
      for (const page of ['Welcome', 'Dir', 'ProgramGroup', 'Ready', 'Finished']) {
        assert.ok(setup.includes(`Disable${page}Page=yes`), `it shows the ${page} page`);
      }
      assert.ok(setup.includes('PrivilegesRequired=lowest'));
      assert.ok(!setup.some((line) => line.startsWith('PrivilegesRequiredOverridesAllowed')));
      assert.equal(sections.Tasks, undefined, 'it asks which extras to install');
      assert.doesNotMatch((sections.Code ?? []).join('\n'), /CreateInput\w*Page|CreateCustomPage|InputBox|MsgBox/);
    });

    it('ships no settings, address or token', () => {
      const sources = sections.Files.map((line) => /Source: "([^"]+)"/.exec(line)[1]);
      for (const source of sources) assert.doesNotMatch(source, /\.json|\.env|\.ps1|config|^\*|^\.\\\*/i);
      assert.doesNotMatch(Object.values(sections).flat().join('\n'), /authToken|serverUrl|wss?:\/\//i);
    });

    it('opens what it installed, and never makes it start with the PC', () => {
      assert.equal(sections.Run.length, 1);
      assert.match(sections.Run[0], /^Filename: "\{app\}\\[\w-]+\.exe"; Flags: nowait skipifsilent$/);
      const everything = Object.values(sections).flat().join('\n');
      assert.doesNotMatch(everything, /schtasks|ScheduledTask|\{(auto|user|common)startup\}/i);
      for (const line of sections.Registry ?? []) assert.match(line, /ValueType: none;.*uninsdeletevalue/);
    });
  });
}

describe('[SP04-C13] the Linux package', () => {
  const deb = agentDeb({
    version: '1.2.3',
    binary: Buffer.from('the agent'),
    icon: Buffer.from('icon'),
    readme: 'help',
    date: new Date(0),
  });
  const members = readAr(deb);
  const files = readTar(gunzipSync(members['data.tar.gz']));
  const control = readTar(gunzipSync(members['control.tar.gz']));

  it('is a package that Linux Mint and Ubuntu install', () => {
    assert.deepEqual(Object.keys(members), ['debian-binary', 'control.tar.gz', 'data.tar.gz']);
    assert.equal(members['debian-binary'].toString(), '2.0\n');
    const fields = control['./control'].body.toString();
    assert.match(fields, /^Package: raiko-agent\nVersion: 1\.2\.3\nArchitecture: amd64\n/);
    assert.match(fields, /\nDescription: .+\n$/);
    assert.doesNotMatch(fields, /@/, 'it names a personal address');
  });

  it('puts the agent in the menu, without a terminal and without a command to type', () => {
    assert.equal(files['./usr/bin/raiko-agent'].mode, 0o755);
    assert.equal(files['./usr/bin/raiko-agent'].body.toString(), 'the agent');
    const entry = files['./usr/share/applications/raiko-agent.desktop'].body.toString();
    assert.match(entry, /^Exec=\/usr\/bin\/raiko-agent$/m);
    assert.match(entry, /^Terminal=false$/m);
  });

  it('ships no settings and nothing that starts it by itself', () => {
    const names = Object.keys(files).filter((name) => !name.endsWith('/'));
    assert.deepEqual(names, [
      './usr/bin/raiko-agent',
      './usr/share/applications/raiko-agent.desktop',
      './usr/share/icons/hicolor/192x192/apps/raiko-agent.png',
      './usr/share/doc/raiko-agent/README',
    ]);
    assert.deepEqual(Object.keys(control), ['./', './control', './prerm']);
    assert.equal(control['./prerm'].mode, 0o755);
    assert.match(control['./prerm'].body.toString(), /if \[ "\$1" = remove \]/);
  });
});

describe('[SP04-C13] starting at sign-in is a choice, off by default', () => {
  const EXE = 'C:\\Users\\A B\\RAIKO Agent\\raiko-agent.exe';
  let home;
  before(() => (home = fs.mkdtempSync(path.join(os.tmpdir(), 'raiko-autostart-'))));
  after(() => fs.rmSync(home, { recursive: true, force: true }));

  /** reg.exe with a registry of its own. */
  function fakeRegistry() {
    const values = {};
    const run = async ([verb, key, , name, ...rest]) => {
      const id = `${key}\\${name}`;
      if (verb === 'add') values[id] = { type: rest[1], data: rest[3] };
      if (verb !== 'add' && !(id in values)) return { ok: false, output: '' };
      if (verb === 'delete') delete values[id];
      return { ok: true, output: verb === 'query' ? `    ${name}    ${values[id].type}    ${values[id].data}` : '' };
    };
    return { values, run };
  }

  it('Windows: off, on, off, all in the user\'s own Run key', async () => {
    const { values, run } = fakeRegistry();
    const autostart = openAutostart({ platform: 'windows', exe: EXE, run });
    assert.equal(await autostart.isOn(), false);
    await autostart.set(true);
    assert.equal(await autostart.isOn(), true);
    assert.deepEqual(values, {
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\RAIKO Agent': { type: 'REG_SZ', data: `"${EXE}" --background` },
    });
    await autostart.set(false);
    assert.deepEqual(values, {});
    await autostart.set(false);
  });

  it('Windows: notices that Task Manager turned it off, and can turn it on again', async () => {
    const { values, run } = fakeRegistry();
    const autostart = openAutostart({ platform: 'windows', exe: EXE, run });
    await autostart.set(true);
    const approved = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run\\RAIKO Agent';
    values[approved] = { type: 'REG_BINARY', data: '0300000099AABBCC' };
    assert.equal(await autostart.isOn(), false);
    await autostart.set(true);
    assert.equal(await autostart.isOn(), true);
  });

  it('Windows: says so when it could not be saved', async () => {
    const autostart = openAutostart({ platform: 'windows', exe: EXE, run: async () => ({ ok: false, output: '' }) });
    await assert.rejects(autostart.set(true), /did not save/);
  });

  it('Linux: off, on, off, with a file in ~/.config/autostart', async () => {
    const autostart = openAutostart({ platform: 'linux', exe: '/usr/bin/raiko-agent', home });
    const file = path.join(home, '.config/autostart/raiko-agent.desktop');
    assert.equal(await autostart.isOn(), false);
    await autostart.set(true);
    assert.equal(await autostart.isOn(), true);
    assert.match(fs.readFileSync(file, 'utf8'), /^Exec="\/usr\/bin\/raiko-agent" --background$/m);
    fs.appendFileSync(file, 'X-GNOME-Autostart-enabled=false\n');
    assert.equal(await autostart.isOn(), false);
    await autostart.set(true);
    assert.equal(await autostart.isOn(), true);
    await autostart.set(false);
    assert.equal(fs.existsSync(file), false);
    await autostart.set(false);
  });

  it('Linux: a folder with spaces and signs stays one argument', () => {
    assert.match(desktopEntry('/home/a b/$x 100%/agent'), /^Exec="\/home\/a b\/\\\\\$x 100%%\/agent" --background$/m);
  });

  it('there is no switch where it cannot work', () => {
    assert.equal(openAutostart({ platform: 'darwin', exe: '/x' }), null);
  });

  it('only the switch on the page turns it on', async () => {
    const asked = [];
    const page = await startAgentPage({
      getState: () => ({ name: 'PC', startsWithPc: asked.at(-1) ?? false }),
      actions: {
        'start-with-pc': ({ on }) => {
          asked.push(on);
          return { startsWithPc: on };
        },
      },
    });
    try {
      const html = await (await fetch(page.url)).text();
      assert.match(html, /<input id="startup-on" type="checkbox">/, 'it is ticked before anyone chose');
      assert.deepEqual(asked, []);
      const answer = await fetch(new URL('start-with-pc', page.url), { method: 'POST', body: '{"on":true}' });
      assert.deepEqual(await answer.json(), { startsWithPc: true });
      assert.deepEqual(asked, [true]);
    } finally {
      page.close();
    }
    const calls = read('tools/standalone-agent.mjs').match(/autostart\?*\.set\(/g);
    assert.equal(calls.length, 1, 'the agent changes it somewhere else too');
  });
});

describe('[SP04-C13] the Windows agent opens no console window', () => {
  function program(subsystem) {
    const bytes = Buffer.alloc(512, 7);
    bytes.write('MZ', 0, 'latin1');
    bytes.writeUInt32LE(0x80, 0x3c);
    bytes.write('PE\0\0', 0x80, 'latin1');
    bytes.writeUInt16LE(subsystem, 0x80 + 92);
    return bytes;
  }

  it('changes only the subsystem', () => {
    assert.deepEqual(withoutConsole(program(3)), program(2));
    assert.deepEqual(withoutConsole(program(2)), program(2));
  });

  it('refuses a file it does not know', () => {
    assert.throws(() => withoutConsole(Buffer.from('#!/bin/sh')), /Not a Windows program/);
    assert.throws(() => withoutConsole(program(9)), /subsystem 9/);
  });
});

describe('[SP04-C13] CI and releases', () => {
  it('CI installs, runs and removes what people will install', () => {
    const ci = read('.github/workflows/ci.yml');
    assert.match(ci, /npm run installer\n/);
    assert.match(ci, /npm run installer:desktop\n/);
    assert.match(ci, /apt-get install -y \.\/dist\/raiko-agent-\S+\.deb/);
    assert.match(ci, /node smoke-agent\.mjs linux raiko-agent\n/);
  });

  it('a release has the three installers and refuses to build without a server address', () => {
    const cd = read('.github/workflows/cd.yml');
    const tag = '${{ needs.plan.outputs.tag }}';
    for (const file of [`raiko-agent-setup-${tag}.exe`, `raiko-desktop-setup-${tag}.exe`, `raiko-agent-${tag}.deb`]) {
      assert.ok(cd.includes(`            out/${file}\n`), `${file} is not published`);
    }
    const jobs = cd.split(/\n(?=  [\w-]+:\n)/).filter((job) => job.includes('RAIKO_SERVER_URL: ${{ vars.'));
    assert.equal(jobs.length, 4);
    for (const job of jobs) assert.match(job, /https:\/\/\*\) ;;\n\s+\*\) echo "::error::/, job.split('\n')[0]);
  });

  it('an unknown installer is refused', () => {
    const { status, stderr } = spawnSync(process.execPath, [path.join(ROOT, 'tools/installer.mjs'), 'mac'], { encoding: 'utf8' });
    assert.equal(status, 2);
    assert.match(stderr, /Unknown installer "mac"/);
  });
});

function readAr(bytes) {
  assert.equal(bytes.toString('latin1', 0, 8), '!<arch>\n');
  const members = {};
  for (let at = 8; at < bytes.length; ) {
    const size = Number(bytes.toString('latin1', at + 48, at + 58));
    members[bytes.toString('latin1', at, at + 16).trim()] = bytes.subarray(at + 60, at + 60 + size);
    at += 60 + size + (size % 2);
  }
  return members;
}

function readTar(bytes) {
  const files = {};
  const text = (at, length) => bytes.toString('latin1', at, at + length).replace(/\0.*$/s, '');
  for (let at = 0; bytes[at]; ) {
    const size = parseInt(text(at + 124, 12), 8);
    files[text(at, 100)] = { mode: parseInt(text(at + 100, 8), 8), body: bytes.subarray(at + 512, at + 512 + size) };
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
