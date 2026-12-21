// Where this PC keeps the secret the server gave it, encrypted.
//
// Windows: DPAPI, which ties it to this Windows account on this PC.
// Linux:   AES-256-GCM with a key made from this machine's id, in a file only this user can
//          read. A copy of the file (a backup, a synced folder) is useless on another PC.
//          It does not hide the secret from programs run by the same user; nothing that
//          starts without a password can.
//
// One entry per server, so trying a test server never costs the PC its real one.

import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname } from 'node:path';

/** The stored secret can never be read again (another account or PC). Not a passing failure. */
export class SecretLost extends Error {}

export function openSecrets(file, { box, warn = () => {} }) {
  function read() {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
    try {
      const parsed = JSON.parse(text);
      return typeof parsed === 'object' && parsed !== null ? parsed : {};
    } catch {
      warn(`${file} is damaged; starting over.`);
      return {};
    }
  }

  function write(entries) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const next = `${file}.new`;
    writeFileSync(next, JSON.stringify(entries, null, 2), { mode: 0o600 });
    chmodSync(next, 0o600);
    renameSync(next, file);
  }

  return {
    /** { agentId, credential }, or null when this PC is new to the server. */
    async load(server) {
      const entry = read()[server];
      if (!entry?.agentId || !entry?.secret) return null;
      try {
        return { agentId: entry.agentId, credential: await box.open(entry.secret) };
      } catch (error) {
        if (!(error instanceof SecretLost)) throw error;
        warn("This PC's saved secret can't be read any more, so it has to be added again.");
        return null;
      }
    },
    async save(server, { agentId, credential }) {
      const secret = await box.seal(credential);
      write({ ...read(), [server]: { agentId, secret } });
    },
    forget(server) {
      const { [server]: _gone, ...rest } = read();
      write(rest);
    },
  };
}

export function secretBox(platform) {
  return platform === 'windows' ? dpapiBox() : machineBox();
}

/** @param {string} [machineId] */
export function machineBox(machineId = readMachineId()) {
  const key = Buffer.from(hkdfSync('sha256', machineId, 'raiko', 'pc-secret', 32));
  return {
    async seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
    },
    async open(sealed) {
      try {
        const data = Buffer.from(sealed, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(data.subarray(12, 28));
        return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        throw new SecretLost();
      }
    },
  };
}

function readMachineId() {
  const user = userInfo().username;
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      const id = readFileSync(file, 'utf8').trim();
      if (id) return `${id}:${user}`;
    } catch {
      // Try the next place.
    }
  }
  return `${hostname()}:${user}`;
}

const CANNOT_OPEN = 3;

export function dpapiBox({ run = powershell } = {}) {
  return {
    seal: (text) =>
      run(
        `$b = [Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd())
         [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser'))`,
        text,
      ),
    open: (sealed) =>
      run(
        `$t = [Console]::In.ReadToEnd()
         try { $b = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($t), $null, 'CurrentUser') }
         catch { exit ${CANNOT_OPEN} }
         [Text.Encoding]::UTF8.GetString($b)`,
        sealed,
      ),
  };
}

/** The secret goes in through stdin: arguments are visible to other programs. */
function powershell(script, input) {
  const full = `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Security
${script}`;
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 30_000 },
    );
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('error', reject);
    child.stdin.on('error', () => {}); // it exited early; 'close' says why
    child.on('close', (code) => {
      if (code === CANNOT_OPEN) reject(new SecretLost());
      else if (code !== 0 || !out.trim()) reject(new Error(`Windows could not encrypt or decrypt this PC's secret (${code}).`));
      else resolve(out.trim());
    });
    child.stdin.end(input);
  });
}
