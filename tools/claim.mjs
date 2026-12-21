// Claiming this PC from the phone: ask the backend for a one-time code and
// show it as a QR code. The QR carries only that code, never the agent token.

/** ws://host:8080/ws -> http://host:8080/api/agents/<id>/claim-code */
export function claimCodeUrl(backendWsUrl, agentId) {
  const url = new URL(backendWsUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = `/api/agents/${encodeURIComponent(agentId)}/claim-code`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** What the phone's scanner reads. */
export function claimQrPayload(code) {
  return `raiko://claim?code=${encodeURIComponent(code)}`;
}

/**
 * Asks the backend for a fresh code; the previous one stops working.
 * Resolves to { code, expiresAt, owned } or throws with a plain reason.
 */
export async function requestClaimCode({ backendWsUrl, token, agentId, fetchImpl = fetch }) {
  const response = await fetchImpl(claimCodeUrl(backendWsUrl, agentId), {
    method: 'POST',
    headers: token ? { 'x-raiko-token': token } : {},
  });
  if (response.status !== 201) {
    let reason = `HTTP ${response.status}`;
    try {
      const body = await response.json();
      if (body?.message) reason = body.message;
    } catch {
      // Not JSON; keep the status.
    }
    throw new Error(`Could not get a claim code: ${reason}`);
  }
  return response.json();
}

/** Minutes left, rounded up, for "expires in N minutes". */
export function minutesLeft(expiresAt, now = Date.now()) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60000));
}
