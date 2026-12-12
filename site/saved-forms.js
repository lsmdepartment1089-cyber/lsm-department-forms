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
  let waitingToSave = false;
  let retry = null;
  let limit = pageSize;
  let previousList = '';
  let listVersion = 0;
  const storageKey = 'lsm:print-desk:' + cfg?.url;

  function status(message, error = false) {
    el('cloudStatus').textContent = message;
    el('cloudStatus').dataset.error = String(error);
    delete el('cloudStatus').dataset.saved;
    delete el('cloudStatus').dataset.offline;
  }

  if (!cfg?.url || !cfg.key || location.protocol !== 'https:' ||
      !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(location.origin)) {
    status('Open the live forms website to save for both PCs. You can still print from this page.');
    el('cloudActions').disabled = true;
    el('saveCopy').disabled = true;
    el('saveForm').addEventListener('submit', event => event.preventDefault());
    return;
  }

  // A store bookmark carries access in its fragment. Save it locally only
  // after Supabase accepts it, using the same storage as the previous site.
  const linkPrefix = location.origin + '/#saved-forms=';
  const validKey = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  let verified = false;

  function remembered() {
    try { return localStorage.getItem(storageKey) || ''; }
    catch { return ''; }
  }

  function showSetup(message = '') {
    code = '';
    verified = false;
    retry = null;
    limit = pageSize;
    previousList = '';
    listVersion++;
    el('copies').replaceChildren();
    el('linkText').value = '';
    el('linkText').hidden = true;
    el('copyCount').textContent = '';
    el('showMore').hidden = true;
    el('printDesk').hidden = true;
    el('setup').hidden = false;
    status(message || 'To save for both PCs, open the store link or complete First-time setup below.', Boolean(message));
  }

  function showDesk() {
    if (verified) return;
    verified = true;
    el('setup').hidden = true;
    el('printDesk').hidden = false;
    el('copyLink').disabled = false;
    try { localStorage.setItem(storageKey, code); } catch {}
    status(waitingToSave
      ? 'Connected. Click Save for printing again to share your form.'
      : 'Connected to Store 1089. Forms you save here will appear on both PCs.');
  }

  function begin() {
    const saved = remembered();
    const bookmark = new URLSearchParams(location.hash.slice(1)).get('saved-forms');
    if (validKey.test(saved)) code = saved;
    if (validKey.test(bookmark)) code = bookmark;
    if (!code) {
      showSetup(bookmark ? 'The store link is incomplete. Open the full link from the other PC.' : '');
      return;
    }
    el('savedForms').open = true;
    el('setup').hidden = true;
    el('printDesk').hidden = false;
    el('copyLink').disabled = true;
    status('Loading saved forms…');
    poll();
  }

  function toggleSetup(visible) {
    el('setupText').hidden = !visible;
    el('toggleSetup').textContent = visible ? 'Hide setup' : 'View setup';
    el('toggleSetup').setAttribute('aria-expanded', String(visible));
  }

  async function copyText(text, input, message) {
    try {
      await navigator.clipboard.writeText(text);
      input.hidden = true;
      if (input === el('setupText')) toggleSetup(false);
      status(message);
    } catch {
      if (input === el('setupText')) toggleSetup(true);
      input.value = text;
      input.hidden = false;
      input.focus();
      input.select();
      status('Press Ctrl+C to copy the selected text.');
    }
  }

  async function rpc(action, fields) {
    const connection = code;
    if (!connection) throw new Error('Open the store link to view your shared forms.');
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
        if (remembered() === connection) {
          try { localStorage.removeItem(storageKey); } catch {}
        }
        showSetup();
        throw new Error('This store link is no longer valid. Use the latest link from the store.');
      }
      if (response.status === 404 || data?.code === 'PGRST202') {
        showSetup();
        throw new Error('Complete First-time setup in the Supabase project for this website.');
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
    showDesk();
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

  function snapshot() {
    const title = el('copyName').value.trim();
    if (!title) {
      el('copyName').focus();
      throw new Error('Enter a form name, then click Save for printing.');
    }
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
    return {kind: tab, title, payload};
  }

  async function save() {
    el('savedForms').open = true;
    if (!code) {
      waitingToSave = true;
      el('setupSteps').open = true;
      status('Not saved yet. Open the store link or click Copy setup below. Keep this tab open to keep your entries.', true);
      return;
    }
    waitingToSave = false;
    const draft = snapshot();
    status('Saving for printing…');
    if (!verified) await list();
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
      el('cloudStatus').dataset.saved = 'true';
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

  async function run(action) {
    if (busy) return;
    busy = true;
    listVersion++;
    el('cloudActions').disabled = true;
    el('saveCopy').disabled = true;
    el('copyName').readOnly = true;
    try { await action(); }
    catch (error) { status(error.message, true); }
    finally {
      busy = false;
      el('cloudActions').disabled = false;
      el('saveCopy').disabled = false;
      el('copyName').readOnly = false;
    }
  }

  function bind(id, event, action) {
    el(id).addEventListener(event, e => {
      e.preventDefault();
      run(() => action(e));
    });
  }

  el('toggleSetup').addEventListener('click', () => toggleSetup(el('setupText').hidden));
  el('copySetup').addEventListener('click', () => {
    copyText(el('setupText').value, el('setupText'), 'Setup copied. Paste it into a new query in Supabase and click Run.');
  });
  el('copyLink').addEventListener('click', () => {
    if (verified) copyText(linkPrefix + code, el('linkText'), 'Store link copied. Anyone with the link can open and save forms.');
  });
  bind('saveForm', 'submit', save);
  el('saveCopy').disabled = false;
  bind('copies', 'click', e => {
    const button = e.target.closest('[data-copy]');
    if (button) return openCopy(button.dataset.copy, button.dataset.action === 'Print');
  });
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
    if (event.key === null || event.key === storageKey) {
      if (!event.newValue) showSetup();
      else if (!code && validKey.test(event.newValue)) begin();
    }
  });
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#saved-forms=')) {
      showSetup();
      begin();
    }
  });

  // Use the production address currently open on screen. The database
  // creates the private link and reuses the store's existing forms.
  el('setupText').value = `-- Store 1089 | Run this entire query once. Keep the result private.
begin;

create schema if not exists lsm_print_private;
revoke all on schema lsm_print_private from public, anon, authenticated;

create table if not exists lsm_print_private.connection (
  singleton boolean primary key default true check (singleton),
  code uuid not null default gen_random_uuid()
);
insert into lsm_print_private.connection (singleton)
  values (true) on conflict (singleton) do nothing;

create table if not exists lsm_print_private.forms (
  id uuid primary key,
  title text not null check (length(btrim(title)) between 1 and 100),
  kind text not null check (kind in ('food', 'bill', 'chg')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists lsm_forms_print_order
  on lsm_print_private.forms (created_at desc, id desc);
alter table lsm_print_private.connection enable row level security;
alter table lsm_print_private.forms enable row level security;
revoke all on lsm_print_private.connection, lsm_print_private.forms from public, anon, authenticated;

-- Bring across only copies previously shared with the store print team.
-- The original tables and private staff copies are left in place.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'lsm_form_copies'
      and column_name = 'shared_for_print'
  ) then
    insert into lsm_print_private.forms (id, title, kind, payload, created_at)
      select id, title, kind, payload, created_at from public.lsm_form_copies
      where shared_for_print is true
      on conflict (id) do nothing;
  end if;
end;
$$;

create or replace function lsm_print_private.check_code(p_code uuid)
returns void language plpgsql stable security invoker set search_path = ''
as $$
begin
  if not exists (select 1 from lsm_print_private.connection where code = p_code) then
    raise exception using errcode = '42501', message = 'Invalid connection code';
  end if;
end;
$$;
revoke all on function lsm_print_private.check_code(uuid) from public, anon, authenticated;

-- Only the three guarded operations below are available to the website.
create or replace function public.lsm_print_list(p_code uuid, p_limit integer, p_offset integer)
returns table (id uuid, title text, kind text, created_at timestamptz, options jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform lsm_print_private.check_code(p_code);
  return query
    select f.id, f.title, f.kind, f.created_at, f.payload -> 'printOptions'
    from lsm_print_private.forms as f
    order by f.created_at desc, f.id desc
    limit least(100, greatest(1, p_limit)) offset greatest(0, p_offset);
end;
$$;

create or replace function public.lsm_print_open(p_code uuid, p_id uuid)
returns table (title text, kind text, payload jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform lsm_print_private.check_code(p_code);
  return query select f.title, f.kind, f.payload from lsm_print_private.forms as f where f.id = p_id;
end;
$$;

create or replace function public.lsm_print_save(
  p_code uuid, p_id uuid, p_title text, p_kind text, p_payload jsonb
)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  perform lsm_print_private.check_code(p_code);
  insert into lsm_print_private.forms (id, title, kind, payload)
    values (p_id, btrim(p_title), p_kind, p_payload)
    on conflict (id) do nothing;
  if not found and not exists (
    select 1 from lsm_print_private.forms as f where f.id = p_id
      and f.title = btrim(p_title) and f.kind = p_kind and f.payload = p_payload
  ) then
    raise exception 'A different form already uses this ID.';
  end if;
  return p_id;
end;
$$;

revoke all on function public.lsm_print_list(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.lsm_print_open(uuid, uuid) from public, anon, authenticated;
revoke all on function public.lsm_print_save(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.lsm_print_list(uuid, integer, integer) to anon;
grant execute on function public.lsm_print_open(uuid, uuid) to anon;
grant execute on function public.lsm_print_save(uuid, uuid, text, text, jsonb) to anon;

notify pgrst, 'reload schema';
commit;

select '${linkPrefix}' || code::text as store_link
from lsm_print_private.connection where singleton;`;
  begin();
})();
