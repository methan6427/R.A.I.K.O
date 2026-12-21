// The agent's window: a page on this PC that shows the code to scan, or that all is well.
// Opened in the browser when someone starts the agent, so nobody needs a terminal.
//
// Only this PC can reach it (127.0.0.1), and only with the random key in its address:
// another website open in the same browser can neither read the code nor press a button.

import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const SCRIPT_NONCE = randomBytes(16).toString('base64');
const HEADERS = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy':
    `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${SCRIPT_NONCE}'; ` +
    "connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/**
 * @param {object} options
 * @param {() => object} options.getState  what the page shows; sent to it as JSON
 * @param {Record<string, (body: any) => unknown>} options.actions  the page's buttons, by name
 * @returns {Promise<{ url: string, close: () => void }>}
 */
export async function startAgentPage({ getState, actions = {} }) {
  const key = randomBytes(24).toString('base64url');
  let host = '';

  const server = createServer(async (request, response) => {
    const reply = (status, type, body) => {
      response.writeHead(status, { ...HEADERS, 'content-type': type });
      response.end(body);
    };
    const [, given, name] = (request.url ?? '').split('/');
    // The host check stops a website whose name was pointed at 127.0.0.1.
    if (request.headers.host !== host || given !== key) return reply(404, 'text/plain', 'Not found');

    if (request.method === 'GET' && name === '') return reply(200, 'text/html; charset=utf-8', PAGE);
    if (request.method === 'GET' && name === 'state') {
      return reply(200, 'application/json', JSON.stringify(getState()));
    }
    if (request.method === 'POST' && Object.hasOwn(actions, name)) {
      try {
        const body = await readJson(request);
        const answer = await actions[name](body);
        return reply(200, 'application/json', JSON.stringify(answer ?? { ok: true }));
      } catch (error) {
        return reply(500, 'application/json', JSON.stringify({ error: error.message }));
      }
    }
    return reply(404, 'text/plain', 'Not found');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  host = `127.0.0.1:${server.address().port}`;
  return {
    url: `http://${host}/${key}/`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function readJson(request) {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 1_000) throw new Error('Too much was sent.');
  }
  return text ? JSON.parse(text) : {};
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RAIKO on this PC</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    background: #0b1020; color: #f4f7fb; font: 16px/1.5 "Segoe UI", Ubuntu, system-ui, sans-serif; }
  main { width: 100%; max-width: 400px; }
  .brand { margin: 0 0 24px; font-size: 14px; color: #a7b4d0; }
  h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.25; font-weight: 600; text-wrap: balance; }
  p { margin: 0; color: #a7b4d0; }
  .qr { margin: 24px 0 16px; width: 260px; max-width: 100%; border-radius: 12px; overflow: hidden; }
  .qr svg { display: block; width: 100%; height: auto; }
  .code { color: #f4f7fb; font: 600 20px/1.4 Consolas, "Ubuntu Mono", monospace; letter-spacing: 1px; user-select: all; }
  footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #243250; display: grid; gap: 12px; justify-items: start; }
  label { display: flex; gap: 10px; align-items: center; cursor: pointer; }
  input[type=checkbox] { width: 18px; height: 18px; margin: 0; accent-color: #55e6ff; }
  .problem { color: #ffb4a9; }
  button { font: inherit; color: #f4f7fb; background: transparent; border: 1px solid #34507d; border-radius: 8px;
    padding: 8px 14px; cursor: pointer; }
  button:hover { background: #18233c; }
  button:focus-visible, input:focus-visible { outline: 2px solid #55e6ff; outline-offset: 2px; }
</style>
</head>
<body>
<main>
  <p class="brand">RAIKO on <span id="name">this PC</span></p>
  <div aria-live="polite">
    <h1 id="title">Connecting…</h1>
    <p id="text"></p>
  </div>
  <div id="add" hidden>
    <div class="qr" id="qr"></div>
    <p>No camera? Type this code: <span class="code" id="code"></span></p>
  </div>
  <footer id="footer">
    <label id="startup" hidden><input id="startup-on" type="checkbox"> Start RAIKO when I sign in to this PC</label>
    <p class="problem" id="startup-problem" role="alert" hidden></p>
    <button id="quit" type="button">Stop RAIKO</button>
  </footer>
</main>
<script nonce="${SCRIPT_NONCE}">
  const $ = (id) => document.getElementById(id);
  const TEXT = {
    connecting: ['Connecting…', ''],
    offline: ['Not connected', ''],
    add: ['Add this PC to your phone', 'Open RAIKO on your phone, sign in, tap Add a PC and point the camera here.'],
    ready: ['This PC is ready', 'You can control it from RAIKO on your phone. You can close this page.'],
    stopped: ['RAIKO has stopped', "This PC can't be controlled until you start RAIKO again."],
  };
  let shownCode = '';
  let stopped = false;
  let saving = false;

  function show(state) {
    const [title, text] = TEXT[state.phase] || TEXT.connecting;
    if ($('title').textContent !== title) $('title').textContent = title;
    const body = state.phase === 'offline' ? state.problem + ' RAIKO keeps trying.' : text;
    if ($('text').textContent !== body) $('text').textContent = body;
    if (state.name) $('name').textContent = state.name;
    $('add').hidden = state.phase !== 'add';
    $('footer').hidden = state.phase === 'stopped';
    $('startup').hidden = typeof state.startsWithPc !== 'boolean';
    if (!saving) $('startup-on').checked = state.startsWithPc === true;
    if (state.code && state.code !== shownCode) {
      shownCode = state.code;
      $('qr').innerHTML = state.qr;
      $('code').textContent = state.code;
    }
  }

  async function poll() {
    if (stopped) return;
    try {
      show(await (await fetch('state')).json());
    } catch {
      show({ phase: 'stopped' });
    }
    setTimeout(poll, 1500);
  }

  $('startup-on').onchange = async () => {
    saving = true;
    const on = $('startup-on').checked;
    let saved = false;
    try {
      const answer = await fetch('start-with-pc', { method: 'POST', body: JSON.stringify({ on }) });
      saved = answer.ok && (await answer.json()).startsWithPc === on;
    } catch { /* shown below */ }
    saving = false;
    if (!saved) $('startup-on').checked = !on;
    $('startup-problem').hidden = saved;
    $('startup-problem').textContent = saved ? '' : 'This PC did not save that. Try again.';
  };
  $('quit').onclick = async () => {
    stopped = true;
    try { await fetch('quit', { method: 'POST' }); } catch { /* it is gone, as asked */ }
    show({ phase: 'stopped' });
  };
  poll();
</script>
</body>
</html>
`;
