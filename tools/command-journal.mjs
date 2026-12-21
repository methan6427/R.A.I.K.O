// The commands this agent has accepted, kept on disk so that a restart of the PC, the
// agent or the server neither loses a result nor runs a command a second time.
//
// It is written before a command runs. Without that, a "restart" whose confirmation got
// lost would be sent again after the reboot, and the PC would restart again.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const KEEP_MS = 24 * 60 * 60_000;
const POWER = ['shutdown', 'restart'];

/**
 * @param {string | null} file  where to keep it; null keeps it in memory only
 * @param {{ now?: () => number, bootedAt?: number, warn?: (message: string) => void }} [options]
 */
export function openJournal(file, { now = Date.now, bootedAt = 0, warn = () => {} } = {}) {
  const entries = new Map(read(file));
  settleInterrupted();

  function settleInterrupted() {
    for (const entry of entries.values()) {
      if (entry.result) continue;
      const wentDown = POWER.includes(entry.action) && bootedAt > entry.receivedAt;
      entry.result = {
        status: wentDown ? 'success' : 'failed',
        output: wentDown ? 'The PC went down and is back.' : 'The agent stopped before this finished. Check the PC.',
        completedAt: new Date(now()).toISOString(),
      };
    }
    save();
  }

  function save() {
    for (const [id, entry] of entries) {
      if (now() - entry.receivedAt > KEEP_MS) entries.delete(id);
    }
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      // Written beside it and moved into place: a power cut never leaves half a file.
      writeFileSync(`${file}.new`, JSON.stringify([...entries]), { mode: 0o600 });
      renameSync(`${file}.new`, file);
    } catch (error) {
      warn(`Could not save the command list to ${file} (${error.message})`);
    }
  }

  return {
    /** Writes a command down. False when it is already there and must not run again. */
    accept(commandId, action) {
      if (entries.has(commandId)) return false;
      entries.set(commandId, { action, receivedAt: now() });
      save();
      return true;
    },
    finish(commandId, { status, output }) {
      const entry = entries.get(commandId);
      if (!entry) return;
      entry.result = { status, output, completedAt: new Date(now()).toISOString() };
      save();
    },
    /** The server has the result, so it need not be sent again. */
    saved(commandId) {
      const entry = entries.get(commandId);
      if (!entry || entry.saved) return;
      entry.saved = true;
      save();
    },
    /** Results the server has not confirmed, oldest first. With an id, that one only, confirmed or not. */
    results(commandId) {
      return [...entries]
        .filter(([id, entry]) => entry.result && (commandId ? id === commandId : !entry.saved))
        .map(([id, entry]) => ({ commandId: id, action: entry.action, ...entry.result }));
    },
  };
}

function read(file) {
  if (!file) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter(([id, entry]) => typeof id === 'string' && entry?.receivedAt) : [];
  } catch {
    return []; // Missing or damaged: start a new one.
  }
}
