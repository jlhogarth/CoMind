// Issue #648. Standalone identity check. No review API, owner grant or persistent session.
const origin = 'https://comind-foundry-auth-test.jlhogarth.workers.dev';
const auth = 'https://xqpbvkoidkpdgjwzlpxh.supabase.co';
const publishable = 'sb_publishable_gHFBTB3MwfGtu9laUECEIA_vUoM2p0Q';

async function run(base, key) {
  const button = document.querySelector('button');
  const status = document.querySelector('[role=status]');
  const params = new URLSearchParams(location.search);
  const unexpected = location.hash || params.has('error') || params.has('error_code');
  history.replaceState(null, '', '/');
  const encode = bytes => btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const slot = 'foundry-test.pkce';
  const fail = () => {
    status.textContent = 'Sign-in could not be verified. Start again in this tab.';
    button.disabled = false;
  };
  button.onclick = async () => {
    button.disabled = true;
    try {
      const verifier = encode(crypto.getRandomValues(new Uint8Array(48)));
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      sessionStorage.setItem(slot, JSON.stringify({ verifier, time: Date.now() }));
      const query = new URLSearchParams({
        provider: 'google', redirect_to: location.origin + '/',
        code_challenge: encode(new Uint8Array(digest)), code_challenge_method: 's256'
      });
      location.assign(base + '/auth/v1/authorize?' + query);
    } catch { fail(); }
  };
  try {
    const saved = sessionStorage.getItem(slot);
    sessionStorage.removeItem(slot);
    if (unexpected) return fail();
    if (!params.has('code')) { button.disabled = false; return; }
    status.textContent = 'Checking your Google sign-in…';
    const proof = JSON.parse(saved);
    const age = Date.now() - proof.time;
    if (!Number.isFinite(age) || age < 0 || age > 600000 ||
        !/^[A-Za-z0-9_-]{64}$/.test(proof.verifier) ||
        params.getAll('code').length !== 1 || !params.get('code')) return fail();
    const call = async (path, options) => {
      const res = await fetch(base + '/auth/v1/' + path, {
        ...options, redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { apikey: key, ...options.headers }, signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) throw Error();
      return res.json();
    };
    const token = await call('token?grant_type=pkce', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_code: params.get('code'), code_verifier: proof.verifier })
    });
    if (!token.access_token || !token.user?.id) return fail();
    const user = await call('user', { headers: { Authorization: 'Bearer ' + token.access_token } });
    if (user.id !== token.user.id || !user.email || !user.email_confirmed_at ||
        !user.identities?.some(i => i.provider === 'google')) return fail();
    status.textContent = 'Google identity verified in Foundry Test. You can close this tab.';
    button.hidden = true;
  } catch { fail(); }
}

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CoMind | Foundry Test</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0a1321;color:#eef6ff;font:17px/1.55 system-ui;display:grid;min-height:100svh;place-items:center;padding:22px}
main{max-width:440px;padding:clamp(22px,6vw,38px);border:1px solid #31465c;border-radius:22px;background:#122235}
small{color:#76e4d0;letter-spacing:.12em;font-weight:650}h1{line-height:1.15;font-size:1.9rem}
p{color:#c3d5e7}button{width:100%;padding:16px;background:#85eed8;color:#09212b;border:0;border-radius:12px;font:inherit;font-weight:700;cursor:pointer}
button:disabled{opacity:.55}footer{margin-top:22px;font-size:.88rem;color:#aec3d7}
</style><main><small>CoMind · FOUNDRY TEST</small><h1>Check Google sign-in</h1>
<p role="status">Use your approved Google account to check the separate Test environment.</p>
<button disabled>Sign in with Google</button>
<footer>This check grants no review or owner permissions. Your existing review login stays separate.</footer></main>
<script src="/check.js"></script></html>`;

export default {
  fetch(request) {
    const url = new URL(request.url);
    const headers = {
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src " + auth + "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    };
    if (url.origin !== origin || !['GET','HEAD'].includes(request.method) ||
        !['/', '/check.js'].includes(url.pathname)) return new Response(null, {status:404, headers});
    const js = url.pathname === '/check.js';
    headers['Content-Type'] = (js ? 'application/javascript' : 'text/html') + '; charset=utf-8';
    const body = js ? '(' + run.toString() + ')(' + JSON.stringify(auth) + ',' + JSON.stringify(publishable) + ')' : html;
    return new Response(request.method === 'HEAD' ? null : body, {headers});
  }
};
