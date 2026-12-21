#!/usr/bin/env node
/**
 * R.A.I.K.O Standalone Agent, for Windows and Linux
 *
 * Run from source with Node.js 18+:  npm install && node standalone-agent.mjs
 * Or use the bundled binary: raiko-agent.exe (Windows), raiko-agent-linux (Linux).
 *
 * Configuration sources (highest precedence first):
 *   1. Environment variables (RAIKO_BACKEND_WS_URL, RAIKO_AUTH_TOKEN, etc.)
 *   2. config.json: on Windows %APPDATA%\R.A.I.K.O\config.json, on Linux
 *      ~/.config/raiko/config.json, else the one next to the binary or script
 *   3. Built-in defaults
 */

import { readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import qrcode from 'qrcode-terminal';
import { claimQrPayload, minutesLeft, requestClaimCode } from './claim.mjs';
import {
  agentPlatform,
  configCandidates,
  explainConnectionError,
  runAction,
  supportedCommands,
} from './agent-platform.mjs';

// ─── Configuration ───────────────────────────────────────────────────────────

// When bundled via pkg, `import.meta.url` points inside the virtual snapshot
// rather than to the exe on disk. Use `process.execPath` so config.json can
// live next to the binary.
const SCRIPT_DIR = process.pkg
  ? dirname(process.execPath)
  : dirname(fileURLToPath(import.meta.url));

const PLATFORM = agentPlatform();

// The per-user config first (the Windows installer writes it), then next to exe/script.
function getConfigPath() {
  const candidates = configCandidates({
    platform: PLATFORM,
    env: process.env,
    home: homedir(),
    scriptDir: SCRIPT_DIR,
  });
  for (const candidate of candidates.slice(0, -1)) {
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      // Try the next place.
    }
  }
  return candidates[candidates.length - 1];
}

const CONFIG_PATH = getConfigPath();

function loadConfigFile() {
  try {
    const raw = readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    console.warn(`[RAIKO] Ignoring config.json (${err.message})`);
    return {};
  }
}

const fileConfig = loadConfigFile();

function pick(envKey, fileKey, fallback) {
  const envValue = process.env[envKey];
  if (envValue !== undefined && envValue !== '') return envValue;
  const fileValue = fileConfig[fileKey];
  if (fileValue !== undefined && fileValue !== null && fileValue !== '') {
    return String(fileValue);
  }
  return fallback;
}

const BACKEND_WS_URL = pick('RAIKO_BACKEND_WS_URL', 'backendWsUrl', 'ws://CHANGE_ME:8080/ws');
const AUTH_TOKEN     = pick('RAIKO_AUTH_TOKEN', 'authToken', 'raiko-dev');
const AGENT_ID       = pick('RAIKO_AGENT_ID', 'agentId', `agent-${hostname().toLowerCase()}`);
const AGENT_NAME     = pick('RAIKO_AGENT_NAME', 'agentName', `RAIKO Agent (${hostname()})`);
const DRY_RUN        = pick('RAIKO_DRY_RUN', 'dryRun', 'false').toLowerCase() === 'true';
const HEARTBEAT_MS   = Number(pick('RAIKO_HEARTBEAT_MS', 'heartbeatMs', '15000'));
const RECONNECT_MS   = Number(pick('RAIKO_RECONNECT_MS', 'reconnectMs', '5000'));

// ─── Claim by QR code ────────────────────────────────────────────────────────
// After the first registration the agent asks the backend for a one-time code
// and shows it as a QR code; the phone scans it to add this PC to its account.
// An already-claimed PC shows no code unless started with --claim.

const FORCE_CLAIM = process.argv.includes('--claim') || process.env.RAIKO_CLAIM === '1';
let claimOffered = false;

async function offerClaimCode() {
  claimOffered = true;
  try {
    const { code, expiresAt, owned } = await requestClaimCode({
      backendWsUrl: BACKEND_WS_URL,
      token: AUTH_TOKEN,
      agentId: AGENT_ID,
    });
    if (owned && !FORCE_CLAIM) {
      console.log('[RAIKO] This PC is on an account. Start with --claim to move it to another one.');
      return;
    }
    console.log('\n  Add this PC in the RAIKO app: Devices > Add a PC, then scan:\n');
    qrcode.generate(claimQrPayload(code), { small: true });
    console.log(`\n  Or type the code: ${code}`);
    console.log(`  It works once and expires in ${minutesLeft(expiresAt)} minutes.\n`);
  } catch (error) {
    claimOffered = false; // try again after the next reconnect
    console.error(`[RAIKO] ${error.message}`);
  }
}

// ─── Command Handlers ────────────────────────────────────────────────────────

// The commands themselves live in agent-platform.mjs: Windows and Linux differ.

// ─── WebSocket Client ────────────────────────────────────────────────────────

let ws = null;
let heartbeatInterval = null;

function send(type, payload) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, payload }));
  }
}

function connect() {
  console.log(`[RAIKO] Connecting to ${BACKEND_WS_URL} ...`);

  const headers = AUTH_TOKEN ? { 'x-raiko-token': AUTH_TOKEN } : {};
  ws = new WebSocket(BACKEND_WS_URL, { headers });

  ws.on('open', () => {
    console.log('[RAIKO] Connected. Registering agent...');
    send('agent.register', {
      agentId: AGENT_ID,
      name: AGENT_NAME,
      platform: PLATFORM,
      supportedCommands: supportedCommands(PLATFORM),
    });

    clearInterval(heartbeatInterval);
    heartbeatInterval = setInterval(() => {
      send('heartbeat', {
        clientId: AGENT_ID,
        status: 'online',
        sentAt: new Date().toISOString(),
      });
    }, HEARTBEAT_MS);
  });

  ws.on('message', (raw) => {
    try {
      const { type, payload } = JSON.parse(raw.toString());

      switch (type) {
        case 'ack':
          console.log(`[RAIKO] ${payload.message}`);
          if (!claimOffered) void offerClaimCode();
          break;

        case 'error':
          console.error(`[RAIKO] Server error: ${payload.message}`);
          break;

        case 'command.dispatch': {
          const { commandId, action, args } = payload;
          console.log(`[RAIKO] Command received: ${action} (${commandId})`);

          void runAction(action, args, { platform: PLATFORM, dryRun: DRY_RUN }).then((result) => {
            console.log(`[RAIKO] Result: ${result.status} - ${result.output}`);
            send('command.result', {
              commandId,
              agentId: AGENT_ID,
              action,
              status: result.status,
              output: result.output,
              completedAt: new Date().toISOString(),
            });
          });
          break;
        }

        default:
          break;
      }
    } catch (e) {
      console.error('[RAIKO] Failed to parse message:', e.message);
    }
  });

  ws.on('close', (code, reason) => {
    console.log(`[RAIKO] Disconnected (${code}). Reconnecting in ${RECONNECT_MS / 1000}s...`);
    clearInterval(heartbeatInterval);
    setTimeout(connect, RECONNECT_MS);
  });

  ws.on('error', (err) => {
    console.error(`[RAIKO] Connection error: ${explainConnectionError(err, BACKEND_WS_URL)}`);
  });
}

// ─── Start ───────────────────────────────────────────────────────────────────

console.log('');
console.log('  +=======================================+');
console.log('  |     R.A.I.K.O  Standalone Agent       |');
console.log('  +=======================================+');
console.log('');
console.log(`  Agent ID : ${AGENT_ID}`);
console.log(`  Name     : ${AGENT_NAME}`);
console.log(`  Backend  : ${BACKEND_WS_URL}`);
console.log(`  Platform : ${PLATFORM}`);
console.log(`  Config   : ${CONFIG_PATH}`);
console.log(`  Dry Run  : ${DRY_RUN}`);
console.log('');

if (BACKEND_WS_URL.includes('CHANGE_ME')) {
  console.error('  ERROR: Set RAIKO_BACKEND_WS_URL to your backend IP.');
  console.error('');
  console.error('  On Windows (cmd):');
  console.error('    set RAIKO_BACKEND_WS_URL=ws://192.168.1.XXX:8080/ws');
  console.error('    node standalone-agent.mjs');
  console.error('');
  console.error('  On Windows (PowerShell):');
  console.error('    $env:RAIKO_BACKEND_WS_URL="ws://192.168.1.XXX:8080/ws"');
  console.error('    node standalone-agent.mjs');
  console.error('');
  console.error('  On Linux:');
  console.error('    RAIKO_BACKEND_WS_URL=ws://192.168.1.XXX:8080/ws ./raiko-agent-linux');
  console.error('');
  console.error(`  Or put "backendWsUrl" in ${CONFIG_PATH}`);
  console.error('');
  process.exit(1);
}

connect();
