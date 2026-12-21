// The one address the agent needs. Everything else (the WebSocket, the API) follows
// from it, so there is nothing to type and nothing to get half right.

/**
 * "https://raiko.example.com" -> { origin, ws }. Also takes a bare name (then https) and
 * a ws:// address. http:// is only for a server on this PC or this network: anywhere
 * else it would send this PC's secret in the open.
 */
export function serverAddress(text) {
  const typed = String(text ?? '').trim();
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed.replace(/^ws/i, 'http') : `https://${typed}`);
  } catch {
    throw new Error(`"${typed}" isn't a server address. It looks like https://raiko.example.com.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`"${typed}" isn't a server address. It looks like https://raiko.example.com.`);
  }
  if (url.protocol === 'http:' && !isOnThisNetwork(url.hostname)) {
    throw new Error(`${url.hostname} is on the internet, so its address must start with https://.`);
  }
  return { origin: url.origin, ws: `${url.origin.replace(/^http/, 'ws')}/ws` };
}

function isOnThisNetwork(host) {
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.local')) return true;
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
