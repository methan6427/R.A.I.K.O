import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';

import {
  agentPlatform,
  commandPlans,
  configCandidates,
  explainConnectionError,
  runAction,
  supportedCommands,
} from '../../tools/agent-platform.mjs';
import { pkgArgs, targetFromArgs } from '../../tools/agent-targets.mjs';

/**
 * A stand-in for child_process.spawn. `outcomes` maps a program name to what it does:
 * { exit: 0 } | { exit: 1, stderr: '...' } | { missing: true } | { hang: true }.
 */
function fakeSpawn(outcomes) {
  const calls = [];
  const spawnImpl = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.unref = () => {};
    const outcome = outcomes[cmd] ?? { exit: 0 };
    setImmediate(() => {
      if (outcome.missing) {
        child.emit('error', Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' }));
        return;
      }
      if (outcome.hang) return;
      if (outcome.stderr) child.stderr.emit('data', Buffer.from(outcome.stderr));
      child.emit('exit', outcome.exit);
      child.emit('close', outcome.exit);
    });
    return child;
  };
  return { spawnImpl, calls };
}

describe('[SP05-C06] the agent on Linux', () => {
  it('[SP05-C06] tells the backend it is a Linux PC and what it can do', () => {
    assert.equal(agentPlatform('linux'), 'linux');
    assert.equal(agentPlatform('win32'), 'windows');
    assert.deepEqual(supportedCommands('linux'), ['shutdown', 'restart', 'sleep', 'lock', 'open_app']);
    assert.deepEqual(supportedCommands('windows'), ['shutdown', 'restart', 'sleep', 'lock', 'open_app']);
  });

  it('[SP05-C06] reads ~/.config/raiko/config.json, or $XDG_CONFIG_HOME, then the one next to the binary', () => {
    assert.deepEqual(configCandidates({ platform: 'linux', env: {}, home: '/home/methan', scriptDir: '/opt/raiko' }), [
      '/home/methan/.config/raiko/config.json',
      '/opt/raiko/config.json',
    ]);
    assert.deepEqual(
      configCandidates({ platform: 'linux', env: { XDG_CONFIG_HOME: '/cfg' }, home: '/home/methan', scriptDir: '/opt/raiko' }),
      ['/cfg/raiko/config.json', '/opt/raiko/config.json'],
    );
    assert.deepEqual(
      configCandidates({ platform: 'windows', env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, scriptDir: 'C:\\raiko' }),
      ['C:\\Users\\a\\AppData\\Roaming\\R.A.I.K.O\\config.json', 'C:\\raiko\\config.json'],
    );
  });

  it('[SP05-C06] powers off, reboots and suspends through systemctl', async () => {
    const { spawnImpl, calls } = fakeSpawn({});
    for (const action of ['shutdown', 'restart', 'sleep']) {
      const result = await runAction(action, {}, { platform: 'linux', spawnImpl });
      assert.equal(result.status, 'success', result.output);
    }
    assert.deepEqual(
      calls.map((c) => [c.cmd, ...c.args].join(' ')),
      ['systemctl poweroff', 'systemctl reboot', 'systemctl suspend'],
    );
  });

  it('[SP05-C06] a refusal is reported in the result, not swallowed', async () => {
    const { spawnImpl } = fakeSpawn({ systemctl: { exit: 1, stderr: 'Access denied\n' } });
    const result = await runAction('shutdown', {}, { platform: 'linux', spawnImpl });
    assert.equal(result.status, 'failed');
    assert.match(result.output, /Could not shutdown this PC\. systemctl poweroff: Access denied/);
  });

  it("[SP05-C06] lock uses Cinnamon's locker on Mint and loginctl on other desktops", async () => {
    const mint = fakeSpawn({});
    const onMint = await runAction('lock', {}, { platform: 'linux', spawnImpl: mint.spawnImpl });
    assert.equal(onMint.output, 'Executed lock (cinnamon-screensaver-command --lock)');
    assert.equal(mint.calls.length, 1);

    const gnome = fakeSpawn({ 'cinnamon-screensaver-command': { missing: true } });
    const onGnome = await runAction('lock', {}, { platform: 'linux', spawnImpl: gnome.spawnImpl });
    assert.equal(onGnome.status, 'success');
    assert.deepEqual(gnome.calls.map((c) => c.cmd), ['cinnamon-screensaver-command', 'loginctl']);
  });

  it('[SP05-C06] a missing program does not crash the agent; every way tried is reported', async () => {
    const { spawnImpl, calls } = fakeSpawn({
      loginctl: { exit: 1, stderr: 'No session ID' },
      'cinnamon-screensaver-command': { missing: true },
      'dm-tool': { missing: true },
      'xdg-screensaver': { missing: true },
    });
    const result = await runAction('lock', {}, { platform: 'linux', spawnImpl });
    assert.equal(result.status, 'failed');
    assert.equal(calls.length, 4);
    assert.match(result.output, /dm-tool is not installed/);
    assert.match(result.output, /xdg-screensaver is not installed/);
  });

  it('[SP05-C06] a command still running after the wait counts as started', async () => {
    const { spawnImpl } = fakeSpawn({ systemctl: { hang: true } });
    const result = await runAction('sleep', {}, { platform: 'linux', spawnImpl, waitMs: 20 });
    assert.equal(result.status, 'success');
  });

  it('[SP05-C06] Windows keeps its commands, started without waiting', async () => {
    assert.deepEqual(commandPlans('windows').lock, [{ cmd: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] }]);
    const { spawnImpl, calls } = fakeSpawn({});
    const result = await runAction('shutdown', {}, { platform: 'windows', spawnImpl });
    assert.equal(result.status, 'success');
    assert.deepEqual([calls[0].cmd, ...calls[0].args], ['shutdown.exe', '/s', '/t', '0', '/f']);
    assert.equal(calls[0].options.detached, true);
  });

  it('[SP05-C06] dry run spawns nothing; other systems say plainly what is missing', async () => {
    const { spawnImpl, calls } = fakeSpawn({});
    const dry = await runAction('lock', {}, { platform: 'linux', dryRun: true, spawnImpl });
    assert.equal(dry.output, '[DRY RUN] cinnamon-screensaver-command --lock');
    assert.equal(calls.length, 0);
    const mac = await runAction('lock', {}, { platform: 'macos', spawnImpl });
    assert.equal(mac.output, "This agent can't lock a macos PC yet.");
  });

  it('[SP05-C06] connection errors say what to change, such as https against a plain server', () => {
    const tls = new Error(
      'write EPROTO 10010000:error:0A00010B:SSL routines:ssl3_get_record:wrong version number',
    );
    assert.equal(
      explainConnectionError(tls, 'https://192.168.1.121:8080'),
      "The server at 192.168.1.121:8080 doesn't use https. Its address should start with http://.",
    );
    const badCert = new Error('write EPROTO 1:error:0A000410:SSL routines:sslv3 alert handshake failure');
    assert.doesNotMatch(explainConnectionError(badCert, 'https://raiko.example.com'), /doesn't use https/);
    const refused = Object.assign(new Error('connect ECONNREFUSED 192.168.1.121:8080'), { code: 'ECONNREFUSED' });
    assert.match(explainConnectionError(refused, 'http://192.168.1.121:8080'), /192\.168\.1\.121:8080 isn't running/);
    const timeout = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
    assert.match(explainConnectionError(timeout, 'http://192.168.1.121:8080'), /same network/);
    assert.match(explainConnectionError(timeout, 'https://raiko.example.com'), /internet connection/);
    // fetch hides the reason in its cause.
    const fetchFailed = Object.assign(new TypeError('fetch failed'), { cause: refused });
    assert.match(explainConnectionError(fetchFailed, 'http://192.168.1.121:8080'), /isn't running/);
  });

  it('[SP05-C06] builds a linux-x64 binary, from Linux or across from Windows', () => {
    assert.equal(targetFromArgs([]), 'windows');
    assert.equal(targetFromArgs(['--target', 'linux']), 'linux');
    assert.throws(() => targetFromArgs(['--target', 'mac']), /Unknown target "mac"/);
    assert.deepEqual(pkgArgs('linux', 'a.cjs', 'out', 'linux'), ['a.cjs', '--target', 'node20-linux-x64', '--output', 'out']);
    assert.ok(pkgArgs('linux', 'a.cjs', 'out', 'win32').includes('--no-bytecode'));
    assert.deepEqual(pkgArgs('windows', 'a.cjs', 'out', 'win32'), ['a.cjs', '--target', 'node20-win-x64', '--output', 'out']);
  });
});
