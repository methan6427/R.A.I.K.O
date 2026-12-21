#!/usr/bin/env node
/**
 * R.A.I.K.O Agent, for Windows and Linux
 *
 * Start it and scan the code it shows; there is nothing to fill in. The server address is
 * built in, and the PC gets a secret of its own that is kept encrypted.
 *
 *   --background   don't open the page in the browser (used when it starts with the PC)
 *
 * For people who run their own server, or for testing: RAIKO_SERVER_URL, RAIKO_PC_NAME and
 * RAIKO_DRY_RUN, or "serverUrl", "name" and "dryRun" in config.json (on Windows
 * %APPDATA%\R.A.I.K.O\config.json, on Linux ~/.config/raiko/config.json).
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, networkInterfaces, uptime } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import qrcode from 'qrcode-terminal';
import { createAgent } from './agent.mjs';
import { startAgentPage } from './agent-page.mjs';
import { openAutostart } from './autostart.mjs';
import { openJournal } from './command-journal.mjs';
import { claimQrPayload } from './claim.mjs';
import { openSecrets, secretBox } from './pc-secrets.mjs';
import { qrSvg } from './qr.mjs';
import { serverAddress } from './server-address.mjs';
import {
  agentPlatform,
  configCandidates,
  explainConnectionError,
  macAddress,
  openInBrowser,
  runAction,
  supportedCommands,
} from './agent-platform.mjs';

/** build.mjs writes the address in here; run from source, the agent uses a server on this PC. */
const BUILT_IN_SERVER = process.env.RAIKO_BUILT_IN_SERVER || 'http://127.0.0.1:8080';

const PLATFORM = agentPlatform();
const BACKGROUND = process.argv.includes('--background');

// When bundled via pkg, `import.meta.url` points inside the virtual snapshot
// rather than to the exe on disk.
const SCRIPT_DIR = process.pkg ? dirname(process.execPath) : dirname(fileURLToPath(import.meta.url));
const configFiles = configCandidates({
  platform: PLATFORM,
  env: process.env,
  home: homedir(),
  scriptDir: SCRIPT_DIR,
});
const DATA_DIR = dirname(configFiles[0]);
const PAGE_FILE = join(DATA_DIR, 'page.json');

function loadConfig() {
  for (const file of configFiles) {
    try {
      // Notepad and PowerShell put a byte order mark in front, which JSON.parse refuses.
      const config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (typeof config === 'object' && config !== null) return config;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`[RAIKO] Ignoring ${file}: ${error.message}`);
    }
  }
  return {};
}

/** Starting it twice shows the page of the one that runs, instead of two fighting over the PC. */
async function runningPage() {
  try {
    const { url } = JSON.parse(readFileSync(PAGE_FILE, 'utf8'));
    const { origin } = new URL(url);
    if (!origin.startsWith('http://127.0.0.1:')) return null;
    const answer = await fetch(`${url}state`, { signal: AbortSignal.timeout(2_000) });
    return answer.ok ? url : null;
  } catch {
    return null;
  }
}

async function main() {
  const already = await runningPage();
  if (already) {
    console.log('[RAIKO] Already running on this PC.');
    if (!BACKGROUND) await openInBrowser(already, PLATFORM);
    return;
  }

  const config = loadConfig();
  if (config.authToken || config.backendWsUrl) {
    console.log('[RAIKO] The address and token in config.json are from an older version and not used any more.');
  }
  const server = serverAddress(process.env.RAIKO_SERVER_URL || config.serverUrl || BUILT_IN_SERVER);
  const name = String(process.env.RAIKO_PC_NAME || config.name || hostname()).slice(0, 60);
  const dryRun = String(process.env.RAIKO_DRY_RUN || config.dryRun || '') === 'true';

  let state = { phase: 'connecting' };
  const warn = (message) => console.warn(`[RAIKO] ${message}`);

  const agent = createAgent({
    server,
    secrets: openSecrets(join(DATA_DIR, 'pc.json'), { box: secretBox(PLATFORM), warn }),
    registration: {
      name,
      platform: PLATFORM,
      supportedCommands: supportedCommands(PLATFORM),
      macAddress: macAddress(networkInterfaces()),
    },
    run: (action, args) => runAction(action, args, { platform: PLATFORM, dryRun }),
    journal: openJournal(join(DATA_DIR, 'commands.json'), { bootedAt: Date.now() - uptime() * 1000, warn }),
    explainError: (error) => explainConnectionError(error, server.origin),
    onState: (next) => {
      if (next.phase === 'add') {
        state = { ...next, qr: qrSvg(claimQrPayload(next.code)) };
        printCode(next.code);
      } else {
        if (next.phase === 'ready' && state.phase !== 'ready') {
          console.log('[RAIKO] This PC is on an account and ready to be controlled from the phone.');
        }
        state = next;
      }
    },
  });

  // Only the installed program can start with the PC; run from source, the switch is hidden.
  const autostart = process.pkg
    ? openAutostart({ platform: PLATFORM, exe: process.execPath, env: process.env, home: homedir() })
    : null;
  let startsWithPc = null;
  const checkAutostart = async () => {
    try {
      startsWithPc = (await autostart?.isOn()) ?? null;
    } catch (error) {
      warn(`Could not tell whether RAIKO starts with this PC: ${error.message}`);
    }
  };
  async function startWithPc({ on }) {
    await autostart?.set(on === true);
    await checkAutostart();
    return { startsWithPc };
  }

  function quit() {
    agent.stop();
    rmSync(PAGE_FILE, { force: true });
    // Give the page its answer first.
    setTimeout(() => process.exit(0), 200);
  }
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);

  console.log(`\n  RAIKO on ${name}\n  Server: ${server.origin}${dryRun ? '\n  Dry run: commands are only shown, not carried out' : ''}\n`);

  // The agent works without its page, so a problem with it must not stop the PC's control.
  try {
    await checkAutostart();
    const page = await startAgentPage({
      getState: () => ({ name, startsWithPc, ...state }),
      actions: { quit, 'start-with-pc': startWithPc },
    });
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(PAGE_FILE, JSON.stringify({ url: page.url }), { mode: 0o600 });
    if (!BACKGROUND) await openInBrowser(page.url, PLATFORM);
  } catch (error) {
    warn(`Could not open the RAIKO page: ${error.message}`);
  }

  await agent.start();
}

function printCode(code) {
  console.log('\n  Open RAIKO on your phone, sign in, tap Add a PC and scan:\n');
  qrcode.generate(claimQrPayload(code), { small: true });
  console.log(`\n  Or type this code: ${code}\n`);
}

main().catch((error) => {
  console.error(`[RAIKO] ${error.message}`);
  process.exitCode = 1;
});
