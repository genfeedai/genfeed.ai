import type { ServerResponse } from 'node:http';

const REMOTE_COMPANION_CSP =
  "default-src 'self'; img-src https: http: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'";

export function serveRemoteCompanionPage(response: ServerResponse): void {
  const html = renderRemoteCompanionHtml();
  response.writeHead(200, {
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(html, 'utf8'),
    'content-security-policy': REMOTE_COMPANION_CSP,
    'content-type': 'text/html; charset=utf-8',
    'x-frame-options': 'DENY',
  });
  response.end(html);
}

/**
 * Zero-dependency, mobile-first Remote Companion web app served directly at
 * `GET /companion` by `LocalControlPlaneServer`.
 *
 * Authenticates via one-time pairing code (`POST /v1/remote/exchange`), keeps
 * the narrowing-only scoped bearer token in `sessionStorage`, and lets the
 * operator review/approve pending `Needs you` Creative Decision Inbox items
 * and monitor delegated content specialists from a phone or second browser.
 */
export function renderRemoteCompanionHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Genfeed Studio Companion</title>
<style>
  :root {
    --bg: #0c0d10;
    --card: #14161c;
    --surface: #1b1e26;
    --border: #2a2e39;
    --fg: #f4f5f7;
    --muted: #98a0b3;
    --primary: #4f7cff;
    --primary-fg: #ffffff;
    --ok: #22c55e;
    --warn: #f59e0b;
    --danger: #ef4444;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--fg);
    line-height: 1.45;
    min-height: 100dvh;
    padding: 16px;
  }
  .wrap { max-width: 560px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  h1 { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
  h2 { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 600;
    border: 1px solid var(--border); background: var(--surface); color: var(--fg);
  }
  .pill.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-fg); }
  .pill.ok { border-color: var(--ok); color: var(--ok); }
  .pill.warn { border-color: var(--warn); color: var(--warn); }
  .muted { color: var(--muted); font-size: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  input {
    width: 100%; padding: 10px 12px; border-radius: 8px;
    border: 1px solid var(--border); background: var(--surface); color: var(--fg);
    font-size: 14px;
  }
  input:focus { outline: 2px solid var(--primary); border-color: var(--primary); }
  button {
    cursor: pointer; border: 1px solid var(--border); background: var(--surface);
    color: var(--fg); border-radius: 8px; padding: 8px 12px; font-size: 13px; font-weight: 600;
  }
  button.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-fg); }
  button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .opt {
    display: flex; align-items: center; gap: 10px; width: 100%; text-align: left;
    padding: 10px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface);
  }
  .opt.selected { border-color: var(--primary); box-shadow: inset 0 0 0 1px var(--primary); }
  .opt img { width: 48px; height: 32px; object-fit: cover; border-radius: 6px; border: 1px solid var(--border); flex-shrink: 0; }
  .error { color: var(--danger); font-size: 12px; }
  .hidden { display: none !important; }
  .stack { display: flex; flex-direction: column; gap: 8px; }
</style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Genfeed Studio Companion</h1>
        <p class="muted" id="subtitle">Pair with Genfeed Desktop to approve decisions remotely.</p>
      </div>
      <button class="ghost hidden" id="logoutBtn" type="button">Sign out</button>
    </header>

    <section class="card" id="pairCard">
      <h2>Pair device</h2>
      <p class="muted">Open <strong>Companion</strong> in Genfeed Desktop and enter the one-time pairing code below.</p>
      <div class="stack">
        <input id="codeInput" class="mono" placeholder="Pairing code" autocomplete="one-time-code" />
        <input id="labelInput" placeholder="Device label (e.g. Phone)" value="Mobile Companion" />
        <p class="error hidden" id="pairError" role="alert"></p>
        <button class="primary" id="pairBtn" type="button">Connect</button>
      </div>
    </section>

    <section class="stack hidden" id="studioView">
      <div class="card">
        <div class="row">
          <h2>Needs you</h2>
          <span class="pill primary" id="decisionCount">0</span>
        </div>
        <div class="stack" id="decisionsList"></div>
      </div>

      <div class="card">
        <div class="row">
          <h2>Specialists</h2>
          <span class="pill" id="delegationCount">0</span>
        </div>
        <div class="stack" id="delegationsList"></div>
      </div>
    </section>
  </div>

<script>
(() => {
  const TOKEN_KEY = 'genfeed_studio_companion_token';
  const SCOPES_KEY = 'genfeed_studio_companion_scopes';
  const pairCard = document.getElementById('pairCard');
  const studioView = document.getElementById('studioView');
  const logoutBtn = document.getElementById('logoutBtn');
  const subtitle = document.getElementById('subtitle');
  const codeInput = document.getElementById('codeInput');
  const labelInput = document.getElementById('labelInput');
  const pairBtn = document.getElementById('pairBtn');
  const pairError = document.getElementById('pairError');
  const decisionCount = document.getElementById('decisionCount');
  const decisionsList = document.getElementById('decisionsList');
  const delegationCount = document.getElementById('delegationCount');
  const delegationsList = document.getElementById('delegationsList');

  const selectedByDecision = new Map();
  let pollTimer = null;

  function getToken() { return sessionStorage.getItem(TOKEN_KEY) || ''; }
  function getScopes() {
    try { return JSON.parse(sessionStorage.getItem(SCOPES_KEY) || '[]'); } catch { return []; }
  }
  function setSession(token, scopes) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(SCOPES_KEY, JSON.stringify(scopes || []));
  }
  function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(SCOPES_KEY);
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  async function api(path, options = {}) {
    const headers = Object.assign({ 'content-type': 'application/json' }, options.headers || {});
    const token = getToken();
    if (token) headers.authorization = 'Bearer ' + token;
    const res = await fetch(path, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      clearSession();
      renderAuthState();
      throw new Error('Session expired or revoked.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
    return data;
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else node.setAttribute(k, v);
      }
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderDecisions(items) {
    decisionCount.textContent = String(items.length);
    decisionsList.textContent = '';
    if (items.length === 0) {
      decisionsList.appendChild(el('p', { className: 'muted' }, 'All clear — nothing waiting for your decision.'));
      return;
    }
    const canDecide = getScopes().includes('studio:decide');
    for (const item of items) {
      const box = el('div', { className: 'stack' });
      box.style.borderTop = '1px solid var(--border)';
      box.style.paddingTop = '10px';
      box.appendChild(el('strong', null, item.title));
      if (item.description) box.appendChild(el('p', { className: 'muted' }, item.description));

      const chosenId = selectedByDecision.get(item.decisionId) || (item.options[0] && item.options[0].id) || '';
      selectedByDecision.set(item.decisionId, chosenId);
      const chosenOpt = item.options.find((o) => o.id === chosenId) || item.options[0];

      for (const opt of item.options) {
        const btn = el('button', { type: 'button', className: 'opt' + (opt.id === chosenId ? ' selected' : '') });
        if (opt.previewUrl) {
          btn.appendChild(el('img', { src: opt.previewUrl, alt: opt.label }));
        }
        const info = el('div', { className: 'stack' });
        info.style.gap = '2px';
        info.appendChild(el('span', null, opt.label));
        if (opt.description) info.appendChild(el('span', { className: 'muted' }, opt.description));
        btn.appendChild(info);
        btn.addEventListener('click', () => {
          selectedByDecision.set(item.decisionId, opt.id);
          renderDecisions(items);
        });
        box.appendChild(btn);
      }

      let reasonInput = null;
      if (chosenOpt && chosenOpt.requireReason) {
        reasonInput = el('input', { type: 'text', placeholder: 'Add a brief reason...' });
        box.appendChild(reasonInput);
      }

      const errEl = el('p', { className: 'error hidden' });
      box.appendChild(errEl);

      if (canDecide) {
        const actions = el('div', { className: 'row' });
        const confirmBtn = el('button', { type: 'button', className: 'primary' }, 'Confirm');
        confirmBtn.addEventListener('click', async () => {
          const reason = reasonInput ? reasonInput.value.trim() : '';
          if (chosenOpt && chosenOpt.requireReason && !reason) {
            errEl.textContent = 'Add a brief reason for this choice.';
            errEl.classList.remove('hidden');
            return;
          }
          confirmBtn.disabled = true;
          try {
            await api('/v1/studio/decisions/' + encodeURIComponent(item.decisionId) + '/answer', {
              method: 'POST',
              body: JSON.stringify({ optionId: chosenId, ...(reason ? { reason } : {}) }),
            });
            await refresh();
          } catch (e) {
            errEl.textContent = e.message;
            errEl.classList.remove('hidden');
            confirmBtn.disabled = false;
          }
        });
        const dismissBtn = el('button', { type: 'button' }, 'Dismiss');
        dismissBtn.addEventListener('click', async () => {
          dismissBtn.disabled = true;
          try {
            await api('/v1/studio/decisions/' + encodeURIComponent(item.decisionId) + '/withdraw', {
              method: 'POST',
              body: JSON.stringify({}),
            });
            await refresh();
          } catch (e) {
            errEl.textContent = e.message;
            errEl.classList.remove('hidden');
            dismissBtn.disabled = false;
          }
        });
        actions.appendChild(confirmBtn);
        actions.appendChild(dismissBtn);
        box.appendChild(actions);
      }
      decisionsList.appendChild(box);
    }
  }

  function renderDelegations(items) {
    delegationCount.textContent = String(items.length);
    delegationsList.textContent = '';
    if (items.length === 0) {
      delegationsList.appendChild(el('p', { className: 'muted' }, 'No delegated specialists yet.'));
      return;
    }
    const canOperate = getScopes().includes('studio:operate');
    for (const item of items.slice(0, 12)) {
      const row = el('div', { className: 'stack' });
      row.style.borderTop = '1px solid var(--border)';
      row.style.paddingTop = '8px';
      const head = el('div', { className: 'row' });
      head.appendChild(el('strong', null, item.title));
      head.appendChild(el('span', { className: 'pill' + (item.status === 'completed' ? ' ok' : item.status === 'waiting_decision' ? ' warn' : '') }, item.status));
      row.appendChild(head);
      row.appendChild(el('p', { className: 'muted' }, (item.summary || item.brief || '').slice(0, 180)));
      if (canOperate && (item.status === 'queued' || item.status === 'working' || item.status === 'waiting_decision')) {
        const cancelBtn = el('button', { type: 'button' }, 'Cancel');
        cancelBtn.addEventListener('click', async () => {
          cancelBtn.disabled = true;
          await api('/v1/studio/delegations/' + encodeURIComponent(item.taskId) + '/cancel', { method: 'POST', body: '{}' });
          await refresh();
        });
        row.appendChild(cancelBtn);
      }
      delegationsList.appendChild(row);
    }
  }

  async function refresh() {
    if (!getToken()) return;
    try {
      const [decData, delData] = await Promise.all([
        api('/v1/studio/decisions?status=pending'),
        api('/v1/studio/delegations'),
      ]);
      renderDecisions(decData.decisions || []);
      renderDelegations(delData.delegations || []);
    } catch {
      // Handled by api() on 401
    }
  }

  function renderAuthState() {
    const authed = Boolean(getToken());
    pairCard.classList.toggle('hidden', authed);
    studioView.classList.toggle('hidden', !authed);
    logoutBtn.classList.toggle('hidden', !authed);
    subtitle.textContent = authed
      ? 'Connected · Scopes: ' + getScopes().join(', ')
      : 'Pair with Genfeed Desktop to approve decisions remotely.';
    if (authed) {
      void refresh();
      if (!pollTimer) pollTimer = setInterval(refresh, 3000);
    }
  }

  pairBtn.addEventListener('click', async () => {
    const code = codeInput.value.trim();
    if (!code) {
      pairError.textContent = 'Enter a pairing code first.';
      pairError.classList.remove('hidden');
      return;
    }
    pairError.classList.add('hidden');
    pairBtn.disabled = true;
    try {
      const res = await fetch('/v1/remote/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, label: labelInput.value.trim() || 'Mobile Companion' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Pairing failed.');
      setSession(data.token, data.session && data.session.scopes);
      codeInput.value = '';
      renderAuthState();
    } catch (e) {
      pairError.textContent = e.message;
      pairError.classList.remove('hidden');
    } finally {
      pairBtn.disabled = false;
    }
  });

  logoutBtn.addEventListener('click', () => {
    clearSession();
    renderAuthState();
  });

  renderAuthState();
})();
</script>
</body>
</html>`;
}
