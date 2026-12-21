// The agent's connection to the server: it registers, runs what arrives, and rides out
// server restarts, network drops and sleep. It never gives up, and never runs the same
// command twice (see command-journal.mjs).

import WebSocket from 'ws';

/** The server closed us because the same agent connected again somewhere else. */
const SUPERSEDED = 'superseded';
const SUPERSEDED_WAIT_MS = 60_000;
/** The close code for a PC that was taken off its account. */
const REMOVED = 4001;

/**
 * How long to wait before try number `attempt` (0 is the first): 1, 2, 4 ... 30 seconds,
 * less up to half at random, so a server that restarts is not hit by every PC at once.
 */
export function reconnectDelay(attempt, { minMs = 1_000, maxMs = 30_000, random = Math.random } = {}) {
  const full = Math.min(maxMs, minMs * 2 ** Math.min(attempt, 20));
  return Math.round(full * (1 - random() / 2));
}

/**
 * @param {object} options
 * @param {string} options.url
 * @param {() => Record<string, string>} options.headers  read again on every try
 * @param {{ agentId: string }} options.registration  the agent.register payload
 * @param {(action: string, args: unknown) => Promise<{ status: string, output: string }>} options.run
 * @param {ReturnType<typeof import('./command-journal.mjs').openJournal>} options.journal
 * @param {() => void} [options.onRegistered]
 * @param {(owned: boolean) => void} [options.onStatus]  whether this PC is on an account; can change later
 * @param {(why: 'removed' | 'unauthorized') => void} [options.onRefused]  the server won't have
 *   this PC under this secret. The connection stops, and the caller decides what next.
 * @param {(problem: string) => void} [options.onOffline]
 */
export function createAgentConnection({
  url,
  headers,
  registration,
  run,
  journal,
  onRegistered = () => {},
  onStatus = () => {},
  onRefused,
  onOffline = () => {},
  explainError = (error) => error.message,
  log = console,
  heartbeatMs = 15_000,
  delay = reconnectDelay,
}) {
  const { agentId } = registration;
  let socket = null;
  let attempt = 0;
  let retryTimer = null;
  let stopped = false;

  function connect() {
    const current = new WebSocket(url, { headers: headers(), handshakeTimeout: 10_000 });
    socket = current;
    let registered = false;
    let beat = null;
    let lastHeard = Date.now();
    let problem = 'The connection to the server was lost.';
    let unauthorized = false;

    current.on('open', () => {
      lastHeard = Date.now();
      send('agent.register', { ...registration, resumesCommands: true });
      beat = setInterval(() => {
        // After sleep or a network change the connection can be dead without being closed.
        if (Date.now() - lastHeard > heartbeatMs * 3) {
          log.warn('[RAIKO] The server stopped answering.');
          current.terminate();
          return;
        }
        current.ping();
        if (registered) {
          send('heartbeat', { clientId: agentId, status: 'online', sentAt: new Date().toISOString() });
        }
      }, heartbeatMs);
    });

    current.on('pong', () => (lastHeard = Date.now()));
    current.on('ping', () => (lastHeard = Date.now()));

    current.on('message', (raw) => {
      lastHeard = Date.now();
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        log.error('[RAIKO] The server sent something unreadable. Ignored.');
        return;
      }
      const { type, payload } = message;
      if (type === 'ack' && !registered) {
        registered = true;
        attempt = 0;
        log.log(`[RAIKO] Connected. ${payload.message}`);
        journal.results().forEach(sendResult);
        onRegistered();
      } else if (type === 'error') {
        log.error(`[RAIKO] Server error: ${payload.message}`);
      } else if (type === 'agent.status') {
        onStatus(payload.owned === true);
      } else if (type === 'command.dispatch') {
        void handleCommand(payload);
      } else if (type === 'command.result.saved') {
        journal.saved(payload.commandId);
      }
    });

    current.on('close', (code, reason) => {
      clearInterval(beat);
      if (stopped) return;
      if (onRefused && (unauthorized || code === REMOVED)) {
        stopped = true;
        onRefused(unauthorized ? 'unauthorized' : 'removed');
        return;
      }
      onOffline(problem);
      const superseded = reason.toString() === SUPERSEDED;
      const waitMs = superseded ? SUPERSEDED_WAIT_MS : delay(attempt++);
      const why = superseded ? 'This PC connected a second time' : `Disconnected (${code})`;
      log.log(`[RAIKO] ${why}. Trying again in ${Math.ceil(waitMs / 1000)} s...`);
      retryTimer = setTimeout(connect, waitMs);
    });

    // A close always follows, and that is what tries again.
    current.on('error', (error) => {
      unauthorized = /Unexpected server response: 401/.test(error.message);
      problem = explainError(error);
      log.error(`[RAIKO] Connection error: ${problem}`);
    });
  }

  function send(type, payload) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, payload }));
  }

  function sendResult(result) {
    send('command.result', { agentId, ...result });
  }

  async function handleCommand({ commandId, action, args }) {
    const isNew = journal.accept(commandId, action);
    send('command.received', { commandId, agentId });
    if (!isNew) {
      journal.results(commandId).forEach(sendResult);
      return;
    }
    log.log(`[RAIKO] Command received: ${action} (${commandId})`);
    let result;
    try {
      result = await run(action, args);
    } catch (error) {
      result = { status: 'failed', output: error.message };
    }
    log.log(`[RAIKO] Result: ${result.status} - ${result.output}`);
    journal.finish(commandId, result);
    // If the connection is down now, the result goes out after the next registration.
    journal.results(commandId).forEach(sendResult);
  }

  return {
    start: connect,
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      socket?.terminate();
    },
  };
}
