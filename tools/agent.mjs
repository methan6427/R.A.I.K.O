// The agent's life with the server: get a secret of its own the first time, stay connected
// with it, show a code while this PC is on nobody's account, and start over when its owner
// removes it. Nothing here asks the user for anything.

import { createAgentConnection, reconnectDelay } from './agent-connection.mjs';
import { enroll, requestClaimCode, ServerRefused } from './claim.mjs';

/** A new code is fetched this long before the old one ends, so the one on screen always works. */
const RENEW_EARLY_MS = 20_000;
const CODE_RETRY_MS = 60_000;

/**
 * What the agent page and the terminal show.
 * @typedef {object} AgentState
 * @property {'connecting' | 'offline' | 'add' | 'ready'} phase
 *   add: waiting for a phone to scan the code; ready: on an account and connected
 * @property {string} [problem]  why it is offline, in plain words
 * @property {string} [code]
 */

/**
 * @param {object} options
 * @param {{ origin: string, ws: string }} options.server
 * @param {ReturnType<typeof import('./pc-secrets.mjs').openSecrets>} options.secrets
 * @param {object} options.registration  agent.register without the ID
 * @param {(state: AgentState) => void} options.onState
 */
export function createAgent({
  server,
  secrets,
  registration,
  onState,
  explainError = (error) => error.message,
  log = console,
  delay = reconnectDelay,
  codeRetryMs = CODE_RETRY_MS,
  ...connectionOptions
}) {
  const { origin } = server;
  let stopped = false;
  let connection = null;
  let identity = null;
  let attempt = 0;
  let retryTimer = null;
  let codeTimer = null;

  function show(state) {
    if (!stopped) onState(state);
  }

  async function begin() {
    try {
      identity = (await secrets.load(origin)) ?? (await enrollThisPc());
    } catch (error) {
      retry(error);
      return;
    }
    if (stopped) return;
    connection = createAgentConnection({
      ...connectionOptions,
      url: server.ws,
      headers: () => ({ authorization: `Bearer ${identity.credential}` }),
      registration: { ...registration, agentId: identity.agentId },
      explainError,
      log,
      delay,
      onRegistered: () => {
        attempt = 0;
      },
      onStatus: (owned) => {
        if (owned) {
          clearTimeout(codeTimer);
          show({ phase: 'ready' });
        } else {
          void showCode();
        }
      },
      onOffline: (problem) => {
        clearTimeout(codeTimer);
        show({ phase: 'offline', problem });
      },
      onRefused: (why) => void startOver(why),
    });
    connection.start();
  }

  async function enrollThisPc() {
    const { name, platform } = registration;
    const { agentId, credential } = await enroll({ origin, name, platform });
    try {
      await secrets.save(origin, { agentId, credential });
    } catch (error) {
      log.error(`[RAIKO] Could not save this PC's secret, so it has to be added again next time: ${error.message}`);
    }
    return { agentId, credential };
  }

  async function showCode() {
    clearTimeout(codeTimer);
    const shownBy = connection;
    let again = codeRetryMs;
    try {
      const answer = await requestClaimCode({ origin, credential: identity.credential });
      if (stopped || connection !== shownBy) return;
      if (answer.owned) {
        show({ phase: 'ready' });
        return;
      }
      show({ phase: 'add', code: answer.code });
      again = Math.max(1_000, Date.parse(answer.expiresAt) - Date.now() - RENEW_EARLY_MS);
    } catch (error) {
      if (stopped || connection !== shownBy) return;
      log.error(`[RAIKO] Could not get a code: ${explainError(error)}`);
    }
    clearTimeout(codeTimer);
    codeTimer = setTimeout(showCode, again);
  }

  async function startOver(why) {
    clearTimeout(codeTimer);
    connection = null;
    try {
      // One 401 could come from something in front of the server. Losing the secret means
      // adding the PC again, so ask the API as well before giving it up.
      if (why === 'unauthorized' && !(await isUnknown())) throw new Error('The server refused the connection.');
      log.log('[RAIKO] This PC was removed from its account. It can be added again.');
      secrets.forget(origin);
    } catch (error) {
      retry(error);
      return;
    }
    if (why === 'removed') await begin();
    else retry(new Error('This PC has to be added again.'));
  }

  async function isUnknown() {
    try {
      await requestClaimCode({ origin, credential: identity.credential });
      return false;
    } catch (error) {
      if (error instanceof ServerRefused) return error.status === 401;
      throw error;
    }
  }

  function retry(error) {
    if (stopped) return;
    const problem = explainError(error);
    const waitMs = error.retryAfterSeconds ? error.retryAfterSeconds * 1000 : delay(attempt++);
    log.error(`[RAIKO] ${problem} Trying again in ${Math.ceil(waitMs / 1000)} s...`);
    show({ phase: 'offline', problem });
    retryTimer = setTimeout(begin, waitMs);
  }

  return {
    start() {
      show({ phase: 'connecting' });
      return begin();
    },
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(codeTimer);
      connection?.stop();
    },
  };
}
