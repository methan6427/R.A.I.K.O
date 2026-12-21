// What the agent asks the server for: a secret of its own the first time it runs, then a
// one-time code that puts this PC on the account of whoever scans it. The QR code carries
// only that code, never the secret.

/** The server answered, and said no. */
export class ServerRefused extends Error {
  constructor(status, reason, retryAfterSeconds) {
    super(reason);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** First run: resolves to { agentId, credential }. */
export function enroll({ origin, name, platform, fetchImpl }) {
  return post(`${origin}/api/agents/enroll`, { body: { name, platform }, fetchImpl });
}

/**
 * A fresh code; the previous one stops working. Resolves to { owned: false, code, expiresAt },
 * or to { owned: true } once this PC is on an account.
 */
export function requestClaimCode({ origin, credential, fetchImpl }) {
  return post(`${origin}/api/agents/claim-code`, { credential, fetchImpl });
}

async function post(url, { body = {}, credential, fetchImpl = fetch }) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(credential ? { authorization: `Bearer ${credential}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer) {
    const reason = answer?.error ?? answer?.message ?? `The server answered ${response.status}.`;
    throw new ServerRefused(response.status, reason, answer?.retryAfterSeconds);
  }
  return answer;
}

/** What the phone's scanner reads. */
export function claimQrPayload(code) {
  return `raiko://claim?code=${encodeURIComponent(code)}`;
}
