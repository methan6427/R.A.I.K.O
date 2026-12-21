// What differs between the Windows and the Linux agent: where config.json lives,
// which programs carry out each command, and what the backend is told.
//
// Every function takes the platform and its inputs as arguments, so the tests can
// check the Linux behaviour on Windows and the other way round.

import { spawn } from 'node:child_process';
import path from 'node:path';

/** process.platform -> the name the backend and the apps show. */
export function agentPlatform(nodePlatform = process.platform) {
  if (nodePlatform === 'win32') return 'windows';
  if (nodePlatform === 'darwin') return 'macos';
  return nodePlatform;
}

/**
 * Where to look for config.json, first match wins.
 * Windows: %APPDATA%\R.A.I.K.O\config.json (the installer writes it there).
 * Linux:   $XDG_CONFIG_HOME/raiko/config.json, by default ~/.config/raiko/config.json.
 * Both:    config.json next to the exe or the script.
 */
export function configCandidates({ platform, env = {}, home = '', scriptDir }) {
  const candidates = [];
  if (platform === 'windows') {
    if (env.APPDATA) candidates.push(path.win32.join(env.APPDATA, 'R.A.I.K.O', 'config.json'));
    candidates.push(path.win32.join(scriptDir, 'config.json'));
    return candidates;
  }
  const configHome = env.XDG_CONFIG_HOME || (home ? path.posix.join(home, '.config') : '');
  if (configHome) candidates.push(path.posix.join(configHome, 'raiko', 'config.json'));
  candidates.push(path.posix.join(scriptDir, 'config.json'));
  return candidates;
}

// Each command is a list of ways to do it, tried in order until one works.
// wait: false  start it and report success at once (the Windows behaviour so far).
// wait: true   wait for it to exit, so a refusal is reported and the next way is tried.
const WINDOWS = {
  shutdown: [{ cmd: 'shutdown.exe', args: ['/s', '/t', '0', '/f'] }],
  restart: [{ cmd: 'shutdown.exe', args: ['/r', '/t', '0', '/f'] }],
  sleep: [{ cmd: 'rundll32.exe', args: ['powrprof.dll,SetSuspendState', '0,1,0'] }],
  lock: [{ cmd: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] }],
};

// systemd and logind ship with Linux Mint, Ubuntu, Fedora and Debian. As the user at
// the desktop, polkit lets them power off, reboot and suspend without sudo.
const LINUX = {
  shutdown: [{ cmd: 'systemctl', args: ['poweroff'], wait: true }],
  restart: [{ cmd: 'systemctl', args: ['reboot'], wait: true }],
  sleep: [{ cmd: 'systemctl', args: ['suspend'], wait: true }],
  // Cinnamon's own locker (Linux Mint) first: loginctl only sends the desktop a signal and
  // exits 0 even when nothing listens. loginctl covers GNOME and KDE, but fails outside a
  // desktop session (a systemd user service); LightDM and the freedesktop script come last.
  lock: [
    { cmd: 'cinnamon-screensaver-command', args: ['--lock'], wait: true },
    { cmd: 'loginctl', args: ['lock-session'], wait: true },
    { cmd: 'dm-tool', args: ['lock'], wait: true },
    { cmd: 'xdg-screensaver', args: ['lock'], wait: true },
  ],
};

export function commandPlans(platform) {
  if (platform === 'windows') return WINDOWS;
  if (platform === 'linux') return LINUX;
  return {};
}

/** What the agent tells the backend it can do. */
export function supportedCommands(platform) {
  return [...Object.keys(commandPlans(platform)), 'open_app'];
}

const VIRTUAL = /^(lo|docker|br-|veth|virbr|vmnet|tun|tap|wg)|vEthernet|VirtualBox|VMware|Loopback|Hyper-V|WSL/i;

/** The address a wake-up packet is sent to: that of the network card in use. */
export function macAddress(interfaces) {
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    const used = addresses?.find((it) => it.family === 'IPv4' && !it.internal && it.mac !== '00:00:00:00:00:00');
    if (used) return used.mac.toUpperCase();
  }
  return undefined;
}

/** How long a waited-for command may take before it counts as started. */
export const WAIT_MS = 5000;

function describe(step) {
  return [step.cmd, ...step.args].join(' ');
}

/**
 * Runs one way of doing a command.
 * Resolves to { ok, detail }: detail is the reason when it failed.
 */
function runStep(step, { spawnImpl, waitMs }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(step.cmd, step.args, {
        detached: !step.wait,
        stdio: step.wait ? ['ignore', 'ignore', 'pipe'] : 'ignore',
      });
    } catch (error) {
      resolve({ ok: false, detail: error.message });
      return;
    }

    let settled = false;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    // Without a listener a missing program would crash the agent.
    child.on('error', (error) => {
      finish({
        ok: false,
        detail: error.code === 'ENOENT' ? `${step.cmd} is not installed` : error.message,
      });
    });

    if (!step.wait) {
      child.unref?.();
      // A missing program is reported on the next tick; give it that tick.
      timer = setTimeout(() => finish({ ok: true }), 50);
      return;
    }

    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('exit', (code) => {
      if (code === 0) finish({ ok: true });
    });
    // 'close' comes after the last of stderr, so the reason is complete.
    child.on('close', (code) => {
      finish({ ok: false, detail: stderr.trim() || `${step.cmd} exited with code ${code}` });
    });
    // Still running: it has started (suspend can hold until the PC wakes up).
    timer = setTimeout(() => {
      child.unref?.();
      finish({ ok: true });
    }, waitMs);
  });
}

/**
 * Carries out a command from the phone.
 * Resolves to { status: 'success' | 'failed', output } for command.result.
 */
export async function runAction(action, args, { platform, dryRun = false, spawnImpl = spawn, waitMs = WAIT_MS } = {}) {
  if (action === 'open_app') {
    const appPath = args?.path;
    if (!appPath) return { status: 'failed', output: 'No app path provided' };
    if (dryRun) return { status: 'success', output: `[DRY RUN] Would open: ${appPath}` };
    const opened = await runStep({ cmd: appPath, args: args?.args || [] }, { spawnImpl, waitMs });
    return opened.ok
      ? { status: 'success', output: `Opened ${appPath}` }
      : { status: 'failed', output: `Could not open ${appPath}: ${opened.detail}` };
  }

  const plans = commandPlans(platform);
  const steps = plans[action];
  if (!steps) {
    const known = ['shutdown', 'restart', 'sleep', 'lock'].includes(action);
    return {
      status: 'failed',
      output: known ? `This agent can't ${action} a ${platform} PC yet.` : `Unknown command: ${action}`,
    };
  }

  if (dryRun) return { status: 'success', output: `[DRY RUN] ${describe(steps[0])}` };

  const reasons = [];
  for (const step of steps) {
    const result = await runStep(step, { spawnImpl, waitMs });
    if (result.ok) return { status: 'success', output: `Executed ${action} (${describe(step)})` };
    reasons.push(`${describe(step)}: ${result.detail}`);
  }
  return { status: 'failed', output: `Could not ${action} this PC. ${reasons.join('; ')}` };
}

/** Shows the agent's page. A PC without a browser still has the code in the terminal. */
export async function openInBrowser(url, platform, { spawnImpl = spawn } = {}) {
  const step =
    platform === 'windows'
      ? { cmd: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] }
      : { cmd: platform === 'macos' ? 'open' : 'xdg-open', args: [url] };
  return (await runStep(step, { spawnImpl, waitMs: WAIT_MS })).ok;
}

/**
 * A connection error in plain words, with what to change. The raw text from
 * Node or OpenSSL ("ssl3_get_record:wrong version number") says nothing useful.
 */
export function explainConnectionError(error, origin) {
  // fetch says only "fetch failed"; the reason is in its cause.
  const text = [error?.message ?? error, error?.cause?.message].filter(Boolean).join(' ');
  const code = error?.code ?? error?.cause?.code ?? '';
  const url = new URL(origin);
  const secure = url.protocol === 'https:';
  const where = `${url.hostname}:${url.port || (secure ? 443 : 80)}`;
  if (secure && /wrong version number|packet length too long/i.test(text)) {
    return `The server at ${where} doesn't use https. Its address should start with http://.`;
  }
  if (code === 'ECONNREFUSED' || /ECONNREFUSED/.test(text)) {
    return `The RAIKO server at ${where} isn't running.`;
  }
  if (['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code) || /ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/.test(text)) {
    return secure
      ? `Can't reach the RAIKO server (${where}). Check this PC's internet connection.`
      : `Can't reach the RAIKO server at ${where}. Check both PCs are on the same network and its firewall lets RAIKO through.`;
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || /ENOTFOUND|EAI_AGAIN/.test(text)) {
    return `Can't find ${url.hostname}. Check this PC's internet connection.`;
  }
  if (/Unexpected server response: 401/.test(text)) {
    return 'The server no longer knows this PC.';
  }
  if (/Unexpected server response: 404/.test(text)) {
    return `The server at ${where} isn't a RAIKO server.`;
  }
  return text;
}
