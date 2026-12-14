(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const names = new Map(TABS);
  const time = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short'
  });
  const titles = {food:'',bill:'',chg:''};
  const pageSize = 30;
  let limit = pageSize, version = 0;
  let signature = '', busy = false, polling = false, retry = null, timer;

  function status(message = '', error = false) {
    const label = el('cloudStatus');
    label.textContent = message;
    label.dataset.error = String(error);
    delete label.dataset.saved;
  }
  function notice(message = '', error = false) {
    const label = el('libraryStatus');
    label.textContent = message;
    label.dataset.error = String(error);
  }
  // The existing build writes only the Supabase project URL and publishable key.
  const cfg = window.lsmConfig;
  const live = cfg?.url && cfg?.key && location.protocol === 'https:';
  async function request(action, data) {
    const params = action === 'list'
      ? {p_query:data.q, p_before:data.before, p_limit:data.limit}
      : action === 'open'
        ? {p_id:data.id}
        : {p_id:data.id,p_title:data.title,p_kind:data.kind,p_payload:data.payload};
    let response;
    try {
      response = await fetch(cfg.url + '/rest/v1/rpc/lsm_library_' + action, {
        method:'POST', body:JSON.stringify(params), cache:'no-store',
        headers:{'Content-Type':'application/json',apikey:cfg.key},
        signal:AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('Check your internet and try again. Your entries are still here.');
    }
    const result = await response.json().catch(() => null);
    if (response.status === 404 || result?.code === 'PGRST202') {
      throw new Error('Shared library unavailable. Run library.sql once in the Supabase project used by this website.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('Check the Vercel Supabase settings and the library.sql installation.');
    }
    if (!response.ok || !result) {
      const messages = {
        'LSM_LIMIT':'Many saves this minute. Wait a moment and try again.',
        'LSM_SIZE':'This form is too large. Save fewer rows at a time.',
        'LSM_INVALID':'Check the form entries and save again.',
        'LSM_CONFLICT':'This copy was already saved with different entries.',
        'LSM_MISSING':'This form is unavailable. Refresh the library.'
      };
      throw new Error(Object.hasOwn(messages,result?.message) ? messages[result.message] :
        'The library did not confirm this request. Please retry.');
    }
    return result;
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


  async function list(resetScroll = false) {
    const attempt = ++version;
    const q = el('search').value.trim();
    const rows = [];
    let before = null, total = 0;
    try {
      do {
        const data = await request('list',{q, before, limit:Math.min(100,limit-rows.length)});
        if (attempt !== version) return;
        if (!Array.isArray(data.rows) || data.next && (!data.rows.length || data.next === before)) throw new Error('Could not load saved forms.');
        rows.push(...data.rows);
        before = data.next;
        total = data.total;
      } while (before && rows.length < limit);
    } catch (err) {
      if (attempt === version) throw err;
      return;
    }
    const box = el('copies');
    const nextSignature = JSON.stringify(rows);
    if (signature !== nextSignature) {
      const scroll = box.scrollTop;
      box.replaceChildren(...rows.map(copyLine));
      box.scrollTop = scroll;
      signature = nextSignature;
    }
    if (resetScroll) box.scrollTop = 0;
    el('showMore').hidden = !before;
    el('copyCount').hidden = false;
    el('copyCount').textContent = String(total);
    notice(rows.length ? '' : q ? 'No matching forms. Try a different name or clear the search.' :
      'No saved forms yet. Fill out a form below, then click Save for printing.');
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
    return {kind: tab, title: el('copyName').value.trim(), payload};
  }


  async function save() {
    const draft = snapshot();
    const fingerprint = JSON.stringify(draft);
    if (retry?.fingerprint !== fingerprint) {
      const title = draft.title || names.get(draft.kind) + ' · ' + time.format(new Date());
      retry = {fingerprint, body:{...draft,title,id:crypto.randomUUID()}};
    }
    const {body} = retry;
    status('Saving for printing…');
    const saved = await request('save',body);
    if (saved.id !== body.id) throw new Error('Save unconfirmed. Please retry.');
    retry = null;
    titles[body.kind] = '';
    if (tab === body.kind) el('copyName').value = '';
    el('search').value = '';
    el('savedForms').open = true;
    limit = pageSize;
    status('Saved for printing · ' + body.title);
    el('cloudStatus').dataset.saved = 'true';
    try { await list(true); }
    catch { notice('Saved. Click Refresh to reload the list.',true); }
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
    const item = await request('open', {id});
    if (!item) throw new Error('Copy unavailable. Refresh the list.');
    const {kind, title, payload} = item;
    const {draft, printOptions} = readCopy(kind, payload);
    function showDraft() {
      S[kind] = draft;
      tab = kind;
      if (kind === 'food') {
        foodMode = ['row','blank'].includes(printOptions?.mode) ? printOptions.mode : 'full';
        printRow = foodMode === 'row' ? printOptions.row : 0;
      }
    }
    if (print) {
      // Render only the printed sheet. Keep in-progress entries on this PC intact.
      await document.fonts.ready;
      const active = {kind:S[kind], tab, foodMode, printRow};
      try {
        showDraft();
        R();
        fitCopies();
        window.print();
      } finally {
        S[kind] = active.kind;
        tab = active.tab;
        foodMode = active.foodMode;
        printRow = active.printRow;
        R();
      }
      return;
    }
    const current = JSON.stringify(S[kind]);
    if (current !== JSON.stringify(D()[kind]) && current !== JSON.stringify(draft) &&
        !confirm('Replace the current ' + names.get(kind) + ' entries with “' + title + '”?')) return;
    showDraft();
    draw();
    P.scrollTop = 0;
    titles[kind] = title;
    el('copyName').value = title;
    status('Opened ' + title);
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    version++;
    clearTimeout(timer);
    el('cloudActions').disabled = true;
    el('saveCopy').disabled = true;
    el('copyName').readOnly = true;
    try { await action(); }
    catch (error) { status(error.message,true); }
    finally {
      el('cloudActions').disabled = false;
      el('saveCopy').disabled = false;
      el('copyName').readOnly = false;
      busy = false;
    }
  }
  async function poll() {
    if (polling || busy || document.hidden || !el('savedForms').open) return;
    polling = true;
    try { await list(); }
    catch (error) { notice(error.message, true); }
    finally { polling = false; }
  }
  if (!live) {
    el('saveForm').addEventListener('submit',e => e.preventDefault());
    el('cloudActions').disabled = true;
    el('saveCopy').disabled = true;
    notice(location.protocol === 'file:' ? 'Open your published website to use the shared library. You can still print locally.' :
      'Shared saving needs the Vercel Supabase settings. You can still print.',true);
    return;
  }
  el('saveForm').addEventListener('submit', event => {
    event.preventDefault();
    run(save);
  });
  el('copyName').addEventListener('input', () => {
    titles[tab] = el('copyName').value;
    status();
  });
  el('tabs').addEventListener('click', () => {
    el('copyName').value = titles[tab];
    if (!busy) status();
  });
  el('panel').addEventListener('input', () => { if (!busy) status(); });
  el('panel').addEventListener('change', () => { if (!busy) status(); });
  el('panel').addEventListener('click', event => {
    if (event.target.dataset.reset && JSON.stringify(S[tab]) === JSON.stringify(D()[tab])) {
      el('copyName').value = titles[tab] = '';
      status();
    }
  });
  el('copies').addEventListener('click', e => {
    const button = e.target.closest('[data-copy]');
    if (button) run(() => openCopy(button.dataset.copy, button.dataset.action === 'Print'));
  });
  el('refresh').addEventListener('click', () => run(async () => {
    notice('Refreshing…');
    try { await list(true); }
    catch (error) { notice(error.message,true); }
  }));
  el('search').addEventListener('input', () => {
    version++;
    limit = pageSize;
    clearTimeout(timer);
    timer = setTimeout(() => list(true).catch(() => notice('Could not search. Click Refresh to retry.',true)),200);
  });
  el('showMore').addEventListener('click', () => run(async () => {
    limit += pageSize;
    await list();
  }));
  el('saveCopy').disabled = false;
  setInterval(poll, 10000);
  document.addEventListener('visibilitychange',poll);
  el('savedForms').addEventListener('toggle',poll);
  window.addEventListener('online',poll);
  window.addEventListener('pageshow',poll);
  poll();
})();
