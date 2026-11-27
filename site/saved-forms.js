(() => {
  const cfg = window.lsmConfig;
  const el = id => document.getElementById(id);
  const status = message => { el('cloudStatus').textContent = message; };
  let session;
  let retry;
  const endpoint = '/rest/v1/lsm_form_copies';

  function showSession(value) {
    session = value;
    el('login').hidden = !!value;
    el('account').hidden = !value;
    el('identity').textContent = value?.user.email || '';
    el('copies').replaceChildren();
  }

  async function request(path, method = 'GET', body) {
    const headers = {apikey: cfg.key};
    if (session) headers.Authorization = 'Bearer ' + session.access_token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(cfg.url + path, {
      method, headers, body: body && JSON.stringify(body), cache: 'no-store'
    });
    const raw = await response.text();
    const result = raw && JSON.parse(raw);
    if (!response.ok) {
      if (session && response.status === 401) {
        showSession(null);
        throw new Error('Session expired. Sign in again to continue with your open form.');
      }
      const error = new Error(result?.message || result?.msg || result?.error_description || 'Request failed.');
      error.code = result?.code;
      throw error;
    }
    return result;
  }

  async function list() {
    const rows = [];
    for (let offset = 0; ; ) {
      const page = await request(endpoint + '?select=id,title,kind,created_at&order=created_at.desc,id.asc&limit=100&offset=' + offset);
      rows.push(...page);
      if (page.length === 0) break;
      offset += page.length;
    }
    el('copies').replaceChildren(...rows.map(row => new Option(
      row.title + ' · ' + TABS.find(([key]) => key === row.kind)[1] + ' · ' + new Date(row.created_at).toLocaleString(), row.id
    )));
    el('openCopy').disabled = !rows.length;
    return rows.length;
  }

  function bind(id, event, action) {
    el(id).addEventListener(event, async e => {
      e.preventDefault();
      el('cloudActions').disabled = true;
      try { await action(); }
      catch (error) { status(error.message); }
      finally { el('cloudActions').disabled = false; }
    });
  }

  if (!cfg) {
    status('Cloud saving needs a configured deployment. You can still fill in and print forms.');
    el('cloudActions').disabled = true;
    return;
  }
  bind('login', 'submit', async () => {
    const value = await request('/auth/v1/token?grant_type=password', 'POST', {
      email: el('email').value.trim(), password: el('password').value
    });
    el('password').value = '';
    showSession(value);
    const count = await list();
    status(count ? 'Choose a saved copy to reopen.' : 'Signed in. No saved copies yet.');
  });
  bind('refresh', 'click', async () => { status((await list()) + ' saved copies.'); });
  bind('saveForm', 'submit', async () => {
    const title = el('copyName').value.trim();
    if (!title) throw new Error('Enter a name for this copy.');
    const draft = {kind: tab, title, payload: structuredClone(S[tab])};
    const signature = JSON.stringify([session.user.id, draft]);
    if (retry?.signature !== signature) retry = {signature, id: crypto.randomUUID()};
    try { await request(endpoint, 'POST', {id: retry.id, ...draft}); }
    catch (error) {
      if (error.code !== '23505') throw error;
      const existing = await request(endpoint + '?select=id&id=eq.' + retry.id);
      if (!existing.length) throw error;
    }
    const id = retry.id;
    retry = null;
    try {
      await list();
      el('copies').value = id;
      status('Saved a new copy of ' + title + '.');
    } catch { status('Copy saved. Refresh the list after reconnecting.'); }
  });
  bind('openCopy', 'click', async () => {
    const rows = await request(endpoint + '?select=kind,payload&id=eq.' + encodeURIComponent(el('copies').value));
    if (!rows.length) throw new Error('Copy unavailable. Refresh the list.');
    const {kind, payload} = rows[0];
    const name = TABS.find(([key]) => key === kind)[1];
    if (JSON.stringify(S[kind]) !== JSON.stringify(D()[kind]) &&
        !confirm('Replace the current entries in ' + name + ' with this saved copy?')) return;
    S[kind] = payload;
    tab = kind;
    draw();
    status('Opened ' + name + '.');
  });
  bind('logout', 'click', async () => {
    if (!confirm('Sign out and clear all open entries on this device? Save any needed copies first.')) return;
    try { await request('/auth/v1/logout?scope=local', 'POST'); }
    finally {
      retry = null; showSession(null); S = D(); tab = 'food'; draw();
      el('copyName').value = ''; el('email').value = '';
      status('Signed out on this device.');
    }
  });
})();
