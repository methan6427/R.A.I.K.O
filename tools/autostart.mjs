// "Start RAIKO when I sign in": a switch on the agent's page, off until someone turns it on.
//
// Windows: an entry under the user's own Run key, which Task Manager lists under Startup apps.
// Linux:   a file in ~/.config/autostart, which the desktop's own startup settings list too.
// Neither needs an administrator, and the installers never turn it on.

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RUN_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`;
// Where Windows notes that someone turned an entry off in Task Manager.
const APPROVED_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`;
const NAME = 'RAIKO Agent';

/** { isOn, set }, or null on a system this can't do it on. */
export function openAutostart({ platform, exe, env = {}, home = '', run = reg }) {
  if (platform === 'windows') return windowsAutostart(exe, run);
  if (platform === 'linux') {
    const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config');
    return linuxAutostart(exe, path.join(configHome, 'autostart', 'raiko-agent.desktop'));
  }
  return null;
}

function windowsAutostart(exe, run) {
  return {
    async isOn() {
      if (!(await run(['query', RUN_KEY, '/v', NAME])).ok) return false;
      const approved = await run(['query', APPROVED_KEY, '/v', NAME]);
      // An odd first byte means off. No entry means nobody touched it.
      const firstByte = /REG_BINARY\s+([0-9a-f]{2})/i.exec(approved.output)?.[1];
      return !firstByte || parseInt(firstByte, 16) % 2 === 0;
    },
    async set(on) {
      await run(['delete', APPROVED_KEY, '/v', NAME, '/f']); // fails when there is none
      const change = on
        ? ['add', RUN_KEY, '/v', NAME, '/t', 'REG_SZ', '/d', `"${exe}" --background`, '/f']
        : ['delete', RUN_KEY, '/v', NAME, '/f'];
      const { ok } = await run(change);
      if (!ok && (await this.isOn()) !== on) throw new Error('Windows did not save this setting.');
    },
  };
}

function reg(args) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
      resolve({ ok: !error, output: stdout ?? '' });
    });
  });
}

function linuxAutostart(exe, file) {
  return {
    async isOn() {
      try {
        const entry = readFileSync(file, 'utf8');
        // What the desktop's startup settings write when someone turns it off there.
        return !/^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/m.test(entry);
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    },
    async set(on) {
      if (!on) return rmSync(file, { force: true });
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, desktopEntry(exe));
    },
  };
}

/** TryExec makes the desktop skip the entry once RAIKO has been removed. */
export function desktopEntry(exe) {
  return `[Desktop Entry]
Type=Application
Name=RAIKO Agent
Comment=Lets your phone control this PC
TryExec=${exe}
Exec=${quoteExec(exe)} --background
Icon=raiko-agent
Terminal=false
`;
}

// The desktop entry format unescapes twice: once as a string, once as a quoted argument.
function quoteExec(text) {
  return `"${text.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;
}
