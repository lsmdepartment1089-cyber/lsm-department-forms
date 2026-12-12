(() => {
  'use strict';
  const cfg = window.lsmConfig;
  const el = id => document.getElementById(id);
  const pageSize = 30;
  const time = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short'
  });
  const names = new Map(TABS);
  let code = '';
  let busy = false;
  let retry = null;
  let limit = pageSize;
  let previousList = '';
  let listVersion = 0;
  const storageKey = 'lsm:print-desk:' + cfg?.url;

  function status(message, error = false) {
    el('cloudStatus').textContent = message;
    el('cloudStatus').dataset.error = String(error);
    delete el('cloudStatus').dataset.offline;
  }

  if (!cfg?.url || !cfg.key) {
    status('Open the deployed website to connect to shared printing. Local printing is available.');
    el('cloudActions').disabled = true;
    return;
  }

  function showSetup() {
    code = '';
    retry = null;
    limit = pageSize;
    previousList = '';
    listVersion++;
    el('pairCode').value = '';
    el('copies').replaceChildren();
    el('copyCount').textContent = '';
    el('showMore').hidden = true;
    el('printDesk').hidden = true;
    el('pairForm').hidden = false;
    status('Connect once in this browser to share forms between the two store PCs.');
  }

  function forgetCode() {
    try { localStorage.removeItem(storageKey); } catch {}
    showSetup();
  }

  async function rpc(action, fields) {
    const connection = code;
    if (!connection) throw new Error('Connect this PC to use shared printing.');
    let response;
    try {
      response = await fetch(cfg.url + '/rest/v1/rpc/lsm_print_' + action, {
        method: 'POST',
        headers: {apikey: cfg.key, 'Content-Type': 'application/json'},
        body: JSON.stringify({p_code: connection, ...fields}),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('Connection interrupted. Check your internet and try again.');
    }
    const data = await response.json().catch(() => null);
    if (connection !== code) throw new Error('The connection changed. Please try again.');
    if (!response.ok) {
      if (data?.code === '42501' && data?.message === 'Invalid connection code') {
        forgetCode();
        throw new Error('This code is invalid. Paste the latest connection code from Supabase.');
      }
      if (response.status === 404 || data?.code === 'PGRST202') {
        throw new Error('Run connect-pcs.sql in the Supabase project used by this website, then retry.');
      }
      throw new Error('Shared printing is unavailable. Please try again.');
    }
    if (data === null) throw new Error('The server did not confirm this request. Please retry.');
    return data;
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
    details.textContent = printLabel(item.kind, item.options) + ' · ' + time.format(new Date(item.created_at));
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
    const rows = [];
    while (rows.length <= limit) {
      const count = Math.min(100, limit + 1 - rows.length);
      const page = await rpc('list', {p_limit: count, p_offset: rows.length});
      if (version !== listVersion || !code) return;
      if (!Array.isArray(page)) throw new Error('Unable to load saved forms.');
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
    el('copyCount').textContent = visible.length ? '· ' + visible.length + (rows.length > limit ? '+' : '') : '';
    previousList = signature;
  }

  async function connect() {
    const value = el('pairCode').value.trim();
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
      throw new Error('Paste the complete connection code from the setup results.');
    }
    status('Connecting this PC…');
    code = value;
    try {
      await list();
    } catch (error) {
      code = '';
      throw error;
    }
    el('pairCode').value = '';
    el('pairForm').hidden = true;
    el('printDesk').hidden = false;
    try {
      localStorage.setItem(storageKey, code);
      status('Connected. New forms appear automatically.');
    } catch {
      status('Connected for this visit. Allow site storage to remember this PC.', true);
    }
  }

  function snapshot() {
    const payload = structuredClone(S[tab]);
    if (tab === 'food') {
      payload.printOptions = {mode: foodMode, row: printRow};
      if (foodMode === 'row') {
        const row = payload.rows[printRow];
        const filled = row && (['time','ev','client','contact','theme','nick','notes'].some(k => String(row[k] ?? '').trim()) ||
          row.items?.some(item => item.n || item.q));
        if (!filled) throw new Error('Row ' + (printRow + 1) + ' is empty. Choose the row to print or select Full form.');
      }
    }
    const title = el('copyName').value.trim();
    if (!title) throw new Error('Enter a form name.');
    return {kind: tab, title, payload};
  }

  async function save() {
    const draft = snapshot();
    const signature = JSON.stringify(draft);
    if (retry?.signature !== signature) retry = {signature, id: crypto.randomUUID()};
    const id = retry.id;
    const savedId = await rpc('save', {
      p_id: id, p_kind: draft.kind, p_title: draft.title, p_payload: draft.payload
    });
    if (savedId !== id) throw new Error('Save unconfirmed. Please retry.');
    retry = null;
    el('copyName').value = '';
    try {
      await list();
      el('copies').scrollTop = 0;
      status('Saved for printing — ' + draft.title + ' · ' + printLabel(draft.kind, draft.payload.printOptions));
    } catch (error) {
      status('Form saved. ' + error.message, true);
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
    const [item] = await rpc('open', {p_id: id});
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
    status('Opened ' + title + ' · ' + printLabel(kind, printOptions));
    if (print) {
      await document.fonts.ready;
      fitCopies();
      window.print();
    }
  }

  function disconnect() {
    if (!confirm('Disconnect this PC and clear open entries? You will need the store code to reconnect. Saved copies stay available on the other PC.')) return;
    forgetCode();
    S = D();
    tab = 'food';
    foodMode = 'row';
    printRow = 0;
    el('copyName').value = '';
    draw();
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

  bind('pairForm', 'submit', connect);
  bind('saveForm', 'submit', save);
  bind('copies', 'click', e => {
    const button = e.target.closest('[data-copy]');
    if (button) return openCopy(button.dataset.copy, button.dataset.action === 'Print');
  });
  bind('disconnect', 'click', disconnect);
  bind('refresh', 'click', async () => {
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
    if (busy || polling || !code || document.hidden || !el('savedForms').open) return;
    polling = true;
    const attempt = listVersion + 1;
    try {
      await list();
      if (attempt === listVersion && el('cloudStatus').dataset.offline === 'true') {
        status('Saved forms are up to date.');
      }
    } catch (error) {
      if (!code) {
        status(error.message, true);
      } else if (attempt === listVersion) {
        status('Could not refresh. The list may be out of date. ' + error.message, true);
        el('cloudStatus').dataset.offline = 'true';
      }
    } finally { polling = false; }
  }
  setInterval(poll, 15000);
  document.addEventListener('visibilitychange', poll);
  el('savedForms').addEventListener('toggle', poll);
  window.addEventListener('online', poll);
  window.addEventListener('storage', event => {
    if (event.key === null || (event.key === storageKey && event.newValue !== code)) {
      showSetup();
      if (event.newValue) status('This PC was connected in another tab. Reload to see shared forms.');
    }
  });

  try { sessionStorage.removeItem('lsm:staff:' + cfg.url); } catch {}
  try { code = localStorage.getItem(storageKey) || ''; } catch {}
  if (code) {
    el('printDesk').hidden = false;
    status('Loading saved forms…');
    el('cloudStatus').dataset.offline = 'true';
    poll();
  } else {
    showSetup();
  }
})();
