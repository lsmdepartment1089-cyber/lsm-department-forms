(() => {
  'use strict';
  const cfg = window.lsmConfig;
  const el = id => document.getElementById(id);
  const forms = '/rest/v1/lsm_form_copies';
  const pageSize = 30;
  const time = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short'
  });
  const names = new Map(TABS);
  let session = null;
  let member = false;
  let busy = false;
  let retry = null;
  let limit = pageSize;
  let previousList = '';
  let listVersion = 0;
  let refreshTask;
  let interruptedUser;
  const storageKey = 'lsm:staff:' + cfg?.url;

  function status(message, error = false) {
    el('cloudStatus').textContent = message;
    el('cloudStatus').dataset.error = String(error);
    delete el('cloudStatus').dataset.offline;
  }

  if (!cfg?.url || !cfg.key) {
    status('Open the deployed website to sign in. You can still fill in and print forms here.');
    el('cloudActions').disabled = true;
    return;
  }

  function keepSession(value) {
    session = value;
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      // Browsers with storage disabled can still sign in for this page.
    }
  }

  function resetList() {
    listVersion++;
    previousList = '';
    limit = pageSize;
    member = false;
    el('copies').replaceChildren();
    el('accountLabel').textContent = '';
    el('showMore').hidden = true;
    el('audienceField').hidden = true;
    el('audience').value = 'me';
    el('scope').textContent = '';
    el('identity').textContent = '';
  }

  function signedOut() {
    keepSession(null);
    resetList();
    retry = null;
    el('account').hidden = true;
    el('login').hidden = false;
    el('copyName').value = '';
    el('password').value = '';
  }

  async function request(path, body, token) {
    const headers = {apikey: cfg.key};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(cfg.url + path, {
        method: body ? 'POST' : 'GET', headers, cache: 'no-store',
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('Connection interrupted. Check your internet and try again.');
    }
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : null; }
    catch { throw new Error('Unexpected server response. Please retry.'); }
    if (!response.ok) {
      const error = new Error(data?.message || data?.msg || data?.error_description || 'Request failed.');
      error.status = response.status;
      error.code = data?.code;
      throw error;
    }
    return data;
  }

  function renew() {
    if (refreshTask) return refreshTask;
    const old = session;
    refreshTask = request('/auth/v1/token?grant_type=refresh_token', {refresh_token: old.refresh_token})
      .then(value => {
        if (session === old) keepSession(value);
      })
      .catch(error => {
        if (session === old && [400, 401, 403].includes(error.status)) {
          interruptedUser = old.user.id;
          signedOut();
          throw new Error('Session expired. Sign in again to continue.');
        }
        throw error;
      })
      .finally(() => { refreshTask = null; });
    return refreshTask;
  }

  async function api(path, body) {
    if (!session) throw new Error('Sign in to access saved forms.');
    const userId = session.user.id;
    if (session.expires_at * 1000 < Date.now() + 30000) await renew();
    if (session?.user.id !== userId) throw new Error('Sign in again to continue.');
    const token = session.access_token;
    try {
      return await request(path, body, token);
    } catch (error) {
      if (error.status !== 401 || session?.user.id !== userId) throw error;
      if (session.access_token === token) await renew();
      if (session?.user.id !== userId) throw error;
      return request(path, body, session.access_token);
    }
  }

  function printLabel(kind, options) {
    if (kind !== 'food') return names.get(kind);
    if (options?.mode === 'blank') return 'Food Orders · Blank template';
    if (options?.mode !== 'row') return 'Food Orders · Full form';
    const row = options.row;
    const sheet = row >= 4 ? ' · Sheet ' + (Math.floor(row / 4) + 1) : '';
    return 'Food Orders' + sheet + ' · Row ' + (row % 4 + 1) + ' text only';
  }

  function copyLine(item) {
    const line = document.createElement('div');
    line.className = 'copy-line';
    const info = document.createElement('div');
    info.className = 'copy-info';
    const title = document.createElement('strong');
    title.textContent = item.title;
    const details = document.createElement('small');
    const scope = member ? (item.shared_for_print ? ' · Team' : ' · Private') : '';
    details.textContent = printLabel(item.kind, item.options) + scope + ' · ' + time.format(new Date(item.created_at));
    info.append(title, details);
    line.append(info);
    for (const action of ['Open', 'Print']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action;
      button.dataset.copy = item.id;
      button.dataset.action = action;
      button.setAttribute('aria-label', action + ' ' + item.title);
      if (action === 'Print') button.className = 'print-copy';
      line.append(button);
    }
    return line;
  }

  async function list() {
    const version = ++listVersion;
    const fields = 'id,title,kind,created_at,options:payload->printOptions' + (member ? ',shared_for_print' : '');
    const query = '?select=' + encodeURIComponent(fields) + '&order=created_at.desc,id.desc';
    const rows = [];
    while (rows.length <= limit) {
      const count = Math.min(100, limit + 1 - rows.length);
      const page = await api(forms + query + '&limit=' + count + '&offset=' + rows.length);
      if (version !== listVersion || !session) return;
      rows.push(...page);
      if (page.length < count) break;
    }
    const signature = JSON.stringify(rows);
    if (signature === previousList) return;
    const visible = rows.slice(0, limit);
    const box = el('copies');
    const scroll = box.scrollTop;
    box.replaceChildren(...visible.map(copyLine));
    if (!visible.length) box.textContent = 'No saved forms yet.';
    box.scrollTop = scroll;
    el('showMore').hidden = rows.length <= limit;
    el('accountLabel').textContent = visible.length ? '· ' + visible.length + (rows.length > limit ? '+' : '') : '';
    previousList = signature;
  }

  async function connect(value) {
    if (interruptedUser && interruptedUser !== value.user.id) {
      S = D();
      tab = 'food';
      foodMode = 'row';
      printRow = 0;
      draw();
    }
    interruptedUser = null;
    keepSession(value);
    resetList();
    el('password').value = '';
    el('login').hidden = true;
    el('account').hidden = false;
    el('identity').textContent = value.user.email;
    const path = '/rest/v1/lsm_print_staff?select=user_id&user_id=eq.' + encodeURIComponent(value.user.id);
    try {
      member = (await api(path)).length > 0;
    } catch (error) {
      // The original, account-only installation has no print-team table.
      if (error.status !== 404) throw error;
    }
    el('scope').textContent = member ? 'Store 1089 print team' : 'My saved forms';
    el('audienceField').hidden = !member;
    el('audience').value = member ? 'team' : 'me';
    await list();
    status(member ? 'Team copies appear here automatically.' : 'Only this account can see these copies. Sign in with it on both PCs.');
  }

  function snapshot() {
    const payload = structuredClone(S[tab]);
    if (tab === 'food') {
      payload.printOptions = {mode: foodMode, row: printRow};
      if (foodMode === 'row') {
        const row = payload.rows[printRow];
        const filled = row && (['time','ev','client','contact','theme','nick','notes'].some(k => row[k]?.trim()) ||
          row.items?.some(item => item.n || item.q));
        if (!filled) throw new Error('Row ' + (printRow + 1) + ' is empty. Choose the row to print or select Full form.');
      }
    }
    const title = el('copyName').value.trim();
    if (!title) throw new Error('Enter a form name.');
    const draft = {kind: tab, title, payload};
    if (member && el('audience').value === 'team') draft.shared_for_print = true;
    return draft;
  }

  async function save() {
    const draft = snapshot();
    const signature = JSON.stringify([session.user.id, draft]);
    if (retry?.signature !== signature) retry = {signature, id: crypto.randomUUID()};
    const id = retry.id;
    try {
      await api(forms, {id, ...draft});
    } catch (error) {
      if (error.code !== '23505') throw error;
      const match = await api(forms + '?select=id&id=eq.' + id + '&owner_id=eq.' + session.user.id);
      if (!match.length) throw error;
    }
    retry = null;
    el('copyName').value = '';
    const message = draft.shared_for_print ? 'Saved for the print team' : 'Saved to your account';
    try {
      await list();
      el('copies').scrollTop = 0;
      status(message + ' — ' + draft.title + ' · ' + printLabel(draft.kind, draft.payload.printOptions));
    } catch {
      status(message + '. Refresh to see the latest list.');
    }
  }

  function readCopy(kind, payload) {
    const object = x => x && typeof x === 'object' && !Array.isArray(x);
    const items = list => Array.isArray(list) && list.every(object);
    const invalid = new Error('This copy is incomplete. Choose a different saved form.');
    if (!names.has(kind) || !object(payload)) throw invalid;
    const {printOptions, ...fields} = payload;
    const draft = {...D()[kind], ...fields};
    if (kind === 'food') {
      if (!items(draft.rows)) throw invalid;
      for (const row of draft.rows) {
        row.items ??= [];
        if (!items(row.items)) throw invalid;
      }
      if (printOptions?.mode === 'row' && (!Number.isInteger(printOptions.row) || !draft.rows[printOptions.row])) throw invalid;
    }
    if (kind === 'bill' && (!items(draft.items) || !object(draft.dep))) throw invalid;
    if (kind === 'chg' && (!items(draft.from) || !items(draft.to))) throw invalid;
    return {draft, printOptions};
  }

  async function openCopy(id, print) {
    const fields = member ? 'title,kind,payload,shared_for_print' : 'title,kind,payload';
    const [item] = await api(forms + '?select=' + fields + '&id=eq.' + encodeURIComponent(id));
    if (!item) throw new Error('Copy unavailable. Refresh the list.');
    const {kind, title, payload} = item;
    const {draft, printOptions} = readCopy(kind, payload);
    const current = JSON.stringify(S[kind]);
    if (current !== JSON.stringify(D()[kind]) && current !== JSON.stringify(draft) &&
        !confirm('Replace the current ' + names.get(kind) + ' entries with “' + title + '”?')) return;
    S[kind] = draft;
    tab = kind;
    if (kind === 'food') {
      foodMode = ['row','blank'].includes(printOptions?.mode) ? printOptions.mode : 'full';
      printRow = foodMode === 'row' ? printOptions.row : 0;
    }
    draw();
    P.scrollTop = 0;
    el('copyName').value = title;
    el('audience').value = member && item.shared_for_print ? 'team' : 'me';
    status('Opened ' + title + ' · ' + printLabel(kind, printOptions));
    if (print) {
      await document.fonts.ready;
      fitCopies();
      window.print();
    }
  }

  async function logout() {
    if (!confirm('Sign out and clear the open forms on this PC? Save any needed copies first.')) return;
    const token = session.access_token;
    signedOut();
    S = D();
    tab = 'food';
    foodMode = 'row';
    printRow = 0;
    draw();
    el('email').value = '';
    status('Signed out on this PC.');
    try { await request('/auth/v1/logout?scope=local', {}, token); }
    catch { status('Signed out on this PC. The server could not confirm sign-out.', true); }
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    listVersion++;
    el('cloudActions').disabled = true;
    try { await action(); }
    catch (error) { status(error.message, true); }
    finally {
      busy = false;
      el('cloudActions').disabled = false;
    }
  }

  function bind(id, event, action) {
    el(id).addEventListener(event, e => {
      e.preventDefault();
      run(() => action(e));
    });
  }

  bind('login', 'submit', async () => {
    status('Signing in…');
    const value = await request('/auth/v1/token?grant_type=password', {
      email: el('email').value.trim(), password: el('password').value
    });
    await connect(value);
  });
  bind('saveForm', 'submit', save);
  bind('copies', 'click', e => {
    const button = e.target.closest('[data-copy]');
    if (button) return openCopy(button.dataset.copy, button.dataset.action === 'Print');
  });
  bind('logout', 'click', logout);
  bind('refresh', 'click', async () => {
    if (!el('scope').textContent) return connect(session);
    await list();
    el('copies').scrollTop = 0;
    status('Saved forms are up to date.');
  });
  bind('showMore', 'click', async () => {
    limit += pageSize;
    previousList = '';
    await list();
  });

  let polling = false;
  async function poll() {
    if (busy || polling || !session || document.hidden || !el('savedForms').open) return;
    polling = true;
    const attempt = listVersion + 1;
    try {
      await list();
      if (attempt === listVersion && el('cloudStatus').dataset.offline === 'true') {
        status('Saved forms are up to date.');
      }
    } catch (error) {
      if (attempt === listVersion && session) {
        status('Could not refresh. The list may be out of date. ' + error.message, true);
        el('cloudStatus').dataset.offline = 'true';
      } else if (!session && !busy) status('Session expired. Sign in again.', true);
    } finally { polling = false; }
  }
  setInterval(poll, 15000);
  document.addEventListener('visibilitychange', poll);
  el('savedForms').addEventListener('toggle', poll);
  window.addEventListener('online', poll);

  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
  if (saved?.access_token && saved.user?.id) run(() => connect(saved));
})();
