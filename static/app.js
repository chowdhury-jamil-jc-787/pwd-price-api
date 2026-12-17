const hosted = document.documentElement.dataset.workspace === 'hosted';
const postgres = document.documentElement.dataset.storage === 'postgres';
const temporary = hosted && !postgres;
const $ = (s, parent = document) => parent.querySelector(s);
const $$ = (s, parent = document) => Array.from(parent.querySelectorAll(s));
const main = $('#main'),
  dialog = $('#dialog'),
  notice = $('#notice');
const tab = (sessionStorage.rdTab ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
  b.toString(16).padStart(2, '0'),
).join(''));
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const ic = (id, cls = '') =>
  `<svg class="i ${cls}" aria-hidden="true"><use href="/static/icons.svg#${id}"/></svg>`;
const money = (n) =>
  Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (n) => Number(n || 0).toLocaleString('en-US');
const option = (v, t, def) => `<option value="${esc(v)}"${v === def ? ' selected' : ''}>${esc(t)}</option>`;
const opts = (obj, def) =>
  Object.entries(obj)
    .map(([v, t]) => option(v, t, def))
    .join('');
const btn = (action, text, icon = '', cls = '', extra = '') =>
  `<button type="button" class="${cls}" data-act="${action}" ${extra}>${icon ? ic(icon) : ''}${text}</button>`;
const field = (label, inner) => `<label class="field"><span>${esc(label)}</span>${inner}</label>`;
const select = (id, inner) => `<select id="${id}" name="${id}">${inner}</select>`;
const smallTitle = (icon, text) => `<h2><span class="tile">${ic(icon)}</span>${text}</h2>`;
const flag = (text, cls = '') => `<span class="pill ${cls}"><span class="dot"></span>${esc(text)}</span>`;
const portal = (url, text) =>
  `<a class="textlink" href="${esc(url)}" target="_blank" rel="noreferrer">${esc(text)}${ic('arrow-up-right')}</a>`;
const editionOptions = (v) => opts(config.editions, v);
const sectionOptions = (v) => config.sections.map(([s, t]) => option(s, `${s} · ${t}`, v)).join('');
const head = (title, sub, actions = '') =>
  `<div class="head"><div><h1>${title}</h1><p>${sub}</p></div><div class="actions">${actions}</div></div>`;
const empty = (icon, title, text, action = '') =>
  `<div class="empty">${ic(icon)}<h3>${title}</h3><p>${esc(text)}</p>${action}</div>`;
const sizes = ['Dhaka', 'Chattogram', 'Rajshahi', 'Khulna'];
const labels = {
  catalog: 'Catalog',
  approved: 'Approved',
  pending: 'To verify',
  review: 'Review',
  library: 'Library',
  gemini: 'Gemini',
  queued: 'Waiting',
};
const badges = (key) =>
  flag(
    labels[key],
    ['pending', 'review'].includes(key)
      ? 'amber'
      : key === 'approved' || key === 'library'
        ? 'green'
        : 'soft',
  );
const miniRate = (r) =>
  `<div class="prices">${sizes.map((n, i) => `<div><small>${n}</small><strong>${money(r.rates[i])}</strong></div>`).join('')}</div>`;
const iconize = () => $$('[data-icon]').forEach((el) => (el.outerHTML = ic(el.dataset.icon)));
iconize();
let config,
  feed,
  noticeTimer,
  selectedRate,
  generation = 0,
  page,
  searchFeed,
  editorFromSearch = false;
const filters = { library: {} };
function toast(message, bad = false) {
  clearTimeout(noticeTimer);
  if (dialog.open) dialog.append(notice);
  else document.body.append(notice);
  notice.textContent = message;
  notice.className = 'on' + (bad ? ' error' : '');
  noticeTimer = setTimeout(() => (notice.className = ''), bad ? 6000 : 3000);
}
async function api(path, body, method, signal) {
  const raw = body instanceof File;
  const res = await fetch('/api/' + path, {
    method: method || (body ? 'POST' : 'GET'),
    cache: 'no-store',
    signal,
    headers: {
      'X-RateDesk': $('meta[name=ratedesk]').content,
      'X-Workspace': tab,
      ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
    },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const e = new Error(
      (await res.json().catch(() => ({}))).error || `Request failed (${res.status}). Please retry.`,
    );
    e.status = res.status;
    throw e;
  }
  return res.headers.get('content-type').includes('json') ? res.json() : res.blob();
}
async function task(el, fn) {
  if (el?.disabled) return;
  if (el) {
    el.disabled = true;
    el.classList.add('loading');
  }
  try {
    await fn();
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message, true);
    if (e.status === 410) {
      closeDialog();
      await route();
    }
  } finally {
    if (el) {
      el.classList.remove('loading');
      el.disabled = false;
    }
  }
}
function modal(title, body, foot = '', wide = false) {
  document.body.append(notice);
  dialog.className = wide ? 'wide' : '';
  dialog.innerHTML = `<div class="modalhead"><h2 id="dialog-title">${esc(title)}</h2>${btn('close', '', 'x', 'icon', 'aria-label="Close"')}</div><div class="dialogbody">${body}</div>${foot ? `<div class="modalfoot">${foot}</div>` : ''}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function closeDialog() {
  document.body.append(notice);
  dialog.close();
  dialog.replaceChildren();
}
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) {
    let r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeDialog();
  }
});
function settings() {
  main.innerHTML =
    head('Settings', 'Manage your Gemini connection and workspace.') +
    `<div class="workspace"><section class="card">${smallTitle('key-round', 'Gemini connection')}
 <div class="between"><strong>${esc(config.model)}</strong>${flag(config.keys + ' unique ' + (config.keys === 1 ? 'key' : 'keys'), config.keys ? 'green' : 'amber')}</div>
 <p class="para">${hosted ? 'Set the key variables below in Render under Environment, then save and deploy.' : 'Open <code>.env</code> in the project folder, enter your keys, save and restart RateDesk.'} One working key is enough.</p>
 ${config.slots.map((ok, i) => `<div class="keyline"><code>GEMINI_API_KEY_${i + 1}</code>${flag(ok ? 'Configured' : 'Empty', ok ? 'green' : 'soft')}</div>`).join('')}
 <p class="para">Fallback keys handle rejected credentials. Rate limits pause lookups until capacity returns.</p>
 <div class="between wraprow">${portal('https://aistudio.google.com/apikey', 'Get API key')}${btn('probe', 'Test PDF lookup', 'activity', 'primary', config.keys ? '' : 'disabled')}</div>
 <div id="probe" aria-live="polite"></div></section>
 <section class="card">${smallTitle('shield-check', 'Data & privacy')}<div class="guide">
 <h3>Estimate draft</h3><p>The current estimate is kept in this browser tab. Download Excel before closing it. Only rate IDs, versions and quantities are saved in session storage.</p>
 <h3>${postgres ? 'PostgreSQL' : 'SQLite'} rate library</h3><p>Stores rate entries, review status and keyed hashes for remembered matches. ${temporary ? 'New rates and edits can disappear when Render sleeps, restarts or redeploys. Set DATABASE_URL for persistent storage.' : 'The library survives an application restart.'}</p>
 <h3>Online lookups</h3><p>PDF lookups send the search text and official schedule link to Gemini. Quantities stay out of the request. Remove private details before enabling lookup.</p>
 ${portal('https://aistudio.google.com/rate-limit', 'Check Gemini quota')}</div></section></div>`;
}
function setupFeed(root, params) {
  const target = $('.data', root),
    more = $('.more', root),
    stat = $('.total', root);
  let running = false,
    finished = false,
    cursor = 0,
    seq = 0,
    ctrl,
    debounce,
    seen = new Set(),
    records = new Map();
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting) load();
    },
    { root: null, rootMargin: '150px' },
  );
  const skeleton = () => `<div class="rowskel">${'<div class="skeleton"></div>'.repeat(4)}</div>`;
  const errorHTML = (err) =>
    `<span>${esc(err.message)}</span><button type="button" class="compact retry">Retry</button>`;
  function rowHTML(r) {
    const cells = [
      ['Item', itemLabel(r, 'view-rate', true)],
      ...sizes.map((z, i) => [z, money(r.rates[i])]),
      ['Status', badges(r.state)],
      [
        'Action',
        btn(
          'view-rate',
          r.state === 'pending' ? 'Verify' : 'View',
          'eye',
          'compact',
          'data-id="' + r.id + '"',
        ),
      ],
    ];
    return (
      '<tr>' +
      cells.map(([title, html]) => '<td data-label="' + title + '">' + html + '</td>').join('') +
      '</tr>'
    );
  }
  function frame() {
    return (
      '<table><thead><tr>' +
      ['Item', ...sizes, 'Status', 'Action'].map((n) => '<th>' + n + '</th>').join('') +
      '</tr></thead><tbody></tbody></table>'
    );
  }
  async function load() {
    if (finished || running) return;
    running = true;
    observer.disconnect();
    const token = seq;
    ctrl = new AbortController();
    if (!cursor) target.innerHTML = skeleton();
    more.innerHTML = cursor ? ic('loader-circle', 'spin') + ' Loading more…' : '';
    try {
      const res = await api(
        'rates?' + new URLSearchParams({ ...params, cursor }),
        undefined,
        undefined,
        ctrl.signal,
      );
      if (token !== seq) return;
      if (!cursor)
        target.innerHTML = res.total
          ? frame()
          : empty('file-search', 'No matching items', 'Try a different search or filter.');
      if (stat) stat.textContent = count(res.total) + ' ' + (res.total === 1 ? 'row' : 'rows');
      let html = '';
      for (const r of res.items) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        records.set(r.id, r);
        html += rowHTML(r);
      }
      if (html) $('tbody', target).insertAdjacentHTML('beforeend', html);
      finished = res.next === null;
      cursor = res.next;
      more.textContent = finished ? (res.total ? `All ${count(res.total)} rows loaded` : '') : '';
      if (!finished) observer.observe(more);
    } catch (e) {
      if (e.name !== 'AbortError' && token === seq) {
        if (!cursor) target.innerHTML = '';
        more.innerHTML = errorHTML(e);
        $('.retry', more).onclick = load;
      }
    } finally {
      if (token === seq) running = false;
    }
  }
  function destroy() {
    seq++;
    clearTimeout(debounce);
    observer.disconnect();
    ctrl?.abort();
  }
  function reset(delay = 0) {
    destroy();
    cursor = 0;
    finished = running = false;
    seen.clear();
    records.clear();
    debounce = setTimeout(load, delay);
  }
  for (const el of $$('[data-filter]', root)) {
    el.value = params[el.dataset.filter] || '';
    el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', () => {
      params[el.dataset.filter] = el.value;
      reset(el.tagName === 'INPUT' ? 230 : 0);
    });
  }
  reset();
  return { reset, destroy, records };
}
function search(placeholder) {
  return `<label class="search">${ic('search')}<input aria-label="${placeholder}" data-filter="q" type="search" placeholder="${placeholder}"></label>`;
}
const listBody = '<div class="data"></div><div class="more" aria-live="polite"></div>';
function library() {
  const stats = config.stats;
  main.innerHTML =
    head(
      'Rate library',
      'Search and maintain PWD unit rates in BDT.',
      btn('new-rate', 'Add rate', 'plus', 'primary'),
    ) +
    `<div class="metrics">${[
      ['Active rates', stats.total - stats.pending, 'database'],
      ['User approved', stats.approved, 'circle-check'],
      ['Awaiting verification', stats.pending, 'flag'],
    ]
      .map(([t, n, i]) => `<div><span>${ic(i)}${t}</span><strong>${count(n)}</strong></div>`)
      .join('')}</div>
 <section class="card listing"><div class="filters">${search('Search code or description')}
 <select aria-label="Schedule" data-filter="edition"><option value="">All editions</option>${editionOptions()}</select>
 <select aria-label="Chapter" data-filter="section"><option value="">All chapters</option>${sectionOptions()}</select>
 <select aria-label="Status" data-filter="state"><option value="">All statuses</option>${opts({ catalog: 'Catalog', approved: 'Approved', pending: 'To verify' })}</select>
 <span class="total"></span></div>${listBody}</section>`;
  feed = setupFeed($('.listing'), filters.library);
}
function rateInfo(r) {
  return `<div class="rateinfo"><div class="between"><strong>${esc(r.code)} · ${esc(r.unit)}</strong>${badges(r.state)}</div><p>${esc(r.description)}</p>${r.context ? `<p class="scope">${esc(r.context)}</p>` : ''}${miniRate(r)}
 <div class="between"><small>${esc(config.editions[r.edition])} · ${esc(r.section)}</small>${portal(r.url, 'PDF p. ' + r.page)}</div></div>`;
}
function viewRate(r) {
  editorFromSearch = false;
  selectedRate = r;
  modal(
    'Schedule entry',
    rateInfo(r) +
      (r.state === 'pending'
        ? '<div class="alert">This suggestion is unverified. Compare all values with the PWD source before saving.</div>'
        : ''),
    btn('ask-delete', 'Delete', 'trash-2', 'danger') +
      btn('edit-rate', r.state === 'pending' ? 'Verify and edit' : 'Edit rate', 'pencil', 'primary'),
  );
}
function rateForm(r) {
  const inp = (id, title, value = '', type = 'text', attrs = '') =>
    field(title, `<input name="${id}" value="${esc(value)}" type="${type}" ${attrs} required>`);
  modal(
    r.id ? 'Edit schedule entry' : 'Add schedule entry',
    `<form id="rate-form"><div class="mapgrid">
 ${field('Schedule', select('edition-edit', editionOptions(r.edition || 'revised')))}
 ${field('Chapter', select('section-edit', sectionOptions(r.section || '1')))}
 ${inp('code', 'PWD code', r.code)}${inp('unit', 'Schedule unit', r.unit)}</div>
 ${field('Public schedule description', `<textarea name="description" maxlength="2000" required rows="3">${esc(r.description)}</textarea>`)}
 <div class="mapgrid">${sizes.map((z, i) => inp(z.toLowerCase(), z + ' (BDT)', r.rates?.[i], 'number', 'step="0.01" min="0.01"')).join('')}
 ${inp('page', 'PDF page index', r.page, 'number', 'min="1"')}</div>
 <label class="check"><input type="checkbox" required>I checked these prices against the official PWD schedule.</label>
 </form>`,
    btn('close', 'Cancel') +
      btn('save-rate', editorFromSearch ? 'Verify and add' : 'Save verified rate', 'check', 'primary'),
  );
  selectedRate = r;
  $('#rate-form').onsubmit = (e) => {
    e.preventDefault();
    $('[data-act=save-rate]').click();
  };
}
async function saveRate() {
  const f = $('#rate-form');
  if (!f.reportValidity()) return;
  const data = Object.fromEntries(new FormData(f));
  data.edition = data['edition-edit'];
  data.section = data['section-edit'];
  data.updated = selectedRate.updated;
  if (editorFromSearch && selectedRate.state === 'pending') data.remember_search = query;
  const saved = await api(
    'rates' + (selectedRate.id ? '/' + selectedRate.id : ''),
    data,
    selectedRate.id ? 'PUT' : 'POST',
  );
  closeDialog();
  if (editorFromSearch && page === 'estimate' && saved.edition === edition) {
    searchFeed?.replace(saved);
    addLine(saved);
  } else {
    toast('Verified rate saved.');
    await route();
  }
}

// Drafts are tab-local. Prices and PDF links always come from the authenticated library.
const draftKey = 'rdEstimatorV2';
const lines = new Map();
let edition = 'revised',
  query = '',
  lineObserver,
  shown = 0,
  restored = false;
const maxRows = 3000;
const payload = () => ({
  edition,
  items: Array.from(lines, ([id, { r, qty }]) => ({ id, qty, updated: r.updated })),
});
function remember() {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify(payload()));
  } catch {
    toast('This tab could not save the draft. Export before refreshing.', true);
  }
}
function valid(q) {
  return /^[0-9]{1,8}(?:\.[0-9]{1,6})?$/.test(q) && Number(q) > 0;
}
function units(q) {
  const [whole, fraction = ''] = q.split('.');
  return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
}
function amount(rate, q) {
  return (BigInt(Math.round(rate * 100)) * units(q) + 500000n) / 1000000n;
}
function cash(cents) {
  return (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
}
function itemLabel(r, action, showEdition = false) {
  return `<button type="button" data-id="${r.id}" data-act="${action}" class="item-label" title="View specification and source"><b>${esc(r.code)}</b><span>${esc(r.description)}</span>${showEdition ? `<small>${esc(config.editions[r.edition])} · ${esc(r.unit)}</small>` : ''}</button>`;
}
function help() {
  modal(
    'Build an estimate',
    `<div class="guide">
  <h3>Search your schedule</h3><p>Enter a PWD code, item name or specification. Click an item to see its scope and PDF page. All prices are in BDT.</p>
  <h3>Add items and quantities</h3><p>Click Add, then enter the quantity. Each amount is rounded to two decimal places before the four totals are calculated. Click the item code to review its source.</p>
  <h3>Find missing prices</h3><p>If no match appears, submit your search or select Search PDFs to ask Gemini. Compare every suggestion with the official source before approving. Keep private information out of search terms.</p>
  <h3>Export</h3><p>Download Excel before closing this tab. Switching schedule editions starts a new estimate after confirmation.</p></div>`,
    btn('close', 'Got it', 'check', 'primary'),
  );
}
function resetDraft() {
  sessionStorage.removeItem(draftKey);
  lines.clear();
  restored = true;
  query = '';
  route();
}
async function restore(ticket) {
  const data = restored ? payload() : JSON.parse(sessionStorage.getItem(draftKey) || 'null');
  if (!data?.items?.length) {
    if (config.editions[data?.edition]) edition = data.edition;
    restored = true;
    return;
  }
  const safe = { edition: data.edition, items: data.items.map((v) => ({ ...v, qty: '1' })) };
  const current = await api('estimate', safe);
  if (ticket !== generation) return;
  edition = data.edition;
  lines.clear();
  let changed = false;
  current.items.forEach(({ rate: r }, i) => {
    const old = data.items[i];
    if (r.updated !== old.updated) changed = true;
    lines.set(r.id, { r, qty: String(old.qty) });
  });
  restored = true;
  remember();
  if (changed) toast('Library rates were updated. Check the new totals before exporting.', true);
}
async function route() {
  const ticket = ++generation;
  feed?.destroy();
  searchFeed?.destroy();
  lineObserver?.disconnect();
  feed = searchFeed = null;
  closeDialog();
  page = location.hash === '#settings' ? 'settings' : location.hash === '#library' ? 'library' : 'estimate';
  for (const a of $$('nav a')) a.classList.toggle('active', a.id === 'nav-' + page);
  main.dataset.page = page;
  window.scrollTo(0, 0);
  main.innerHTML =
    '<div class="skeleton" style="height:210px"></div><div class="rowskel"><div class="skeleton"></div><div class="skeleton"></div></div>';
  try {
    const data = await api('config');
    if (ticket !== generation) return;
    config = data;
    if (page === 'settings') settings();
    else if (page === 'library') library();
    else {
      await restore(ticket);
      if (ticket === generation) estimate();
    }
  } catch (e) {
    if (ticket !== generation) return;
    main.innerHTML = `<section class="card">${empty('circle-alert', 'Unable to open the workspace', e.message, btn('reload', 'Retry', 'refresh-cw') + (e.status === 409 ? btn('recover', 'Review draft', 'eye') : ''))}</section>`;
  }
}
function estimate() {
  main.innerHTML = `<section class="hero">
  <div class="hero-top"><div><p class="eyebrow">${ic('layers')} PWD E/M SCHEDULE</p><h1>Cost estimator</h1></div>
  <label class="edition-box">${ic('book-open')}<select id="edition" aria-label="Schedule edition">${editionOptions(edition)}</select></label></div>
  <form id="finder" role="search"><div class="lookup">${ic('search')}<input id="query" maxlength="240" type="text" autocomplete="off" aria-label="Search items by name, code or specification" placeholder="Search by item name, PWD code or specification" value="${esc(query)}" aria-controls="matches">
  <button id="erase" type="button" class="icon" aria-label="Clear search" ${query ? '' : 'hidden'}>${ic('x')}</button></div>
  <button id="search-submit" class="primary" type="submit" aria-label="Search">Search ${ic('arrow-right')}</button></form>
  <div class="examples"><span>Quick search</span>${['Fan point', 'LED light', 'Cable', 'Circuit breaker'].map((t) => btn('example', t, '', 'compact')).join('')}</div>
  </section>
  <section class="card results" id="matches" hidden></section>
  <section class="region-grid" aria-label="Grand totals by region">${sizes.map((z, i) => `<article class="region region-${i}"><div><span>${ic('map-pin')}${z}</span><small>BDT</small></div><strong data-total="${i}">0.00</strong></article>`).join('')}</section>
  <section class="card bill"><div class="bill-head"><h2>${ic('clipboard-list')}Bill of quantities <span id="item-count"></span></h2><div class="actions">${btn('ask-clear', 'Clear', 'trash-2', '', 'disabled')}${btn('export', 'Download Excel', 'download', 'primary', 'disabled')}</div></div>
  <div id="errors" role="alert" hidden></div><div id="bill-table"></div><div id="line-end" aria-live="polite"></div></section>`;
  $('#edition').onchange = (e) => {
    const next = e.target.value;
    e.target.value = edition;
    const change = () => {
      edition = next;
      lines.clear();
      remember();
      route();
    };
    if (!lines.size) {
      change();
      return;
    }
    modal(
      'Start a new schedule?',
      `<p>Changing the schedule clears the current items. Download Excel first if you want to keep a copy.</p>`,
      btn('close', 'Keep estimate') + btn('change-edition', 'Change schedule', 'check', 'primary'),
    );
    $('[data-act=change-edition]').onclick = change;
  };
  searchFeed = searchController();
  renderLines();
}
function searchController() {
  const input = $('#query'),
    panel = $('#matches'),
    records = new Map();
  let seq = 0,
    timer,
    controller,
    cursor = 0,
    loading = false,
    done = false,
    total = 0,
    observer,
    submitted = false;
  const smallScreen = matchMedia('(max-width:600px)');
  const fitPlaceholder = () =>
    (input.placeholder = smallScreen.matches
      ? 'Item or PWD code'
      : 'Search by item name, PWD code or specification');
  fitPlaceholder();
  smallScreen.addEventListener('change', fitPlaceholder);
  function stop() {
    ++seq;
    clearTimeout(timer);
    controller?.abort();
    observer?.disconnect();
    loading = false;
  }
  function frame() {
    panel.hidden = false;
    panel.innerHTML = `<div class="result-heading"><h2>Matching items <small id="result-count" aria-live="polite"></small></h2><div class="result-tools">
    ${config.keys ? btn('pdf', 'Search PDFs', 'sparkles', 'compact', 'title="Look up this item in the PWD schedule using Gemini"') : ''}
    ${btn('dismiss', '', 'x', 'icon', 'aria-label="Close search results"')}</div></div>
    <div class="hits"><div class="result-data"></div><div class="more" aria-live="polite"></div></div>`;
    observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !done && !loading) load();
      },
      { root: $('.hits', panel), rootMargin: '120px' },
    );
  }
  function action(r) {
    const added = lines.has(r.id),
      pending = r.state === 'pending';
    return btn(
      added ? 'jump' : pending ? 'review' : 'add',
      added ? 'Added' : pending ? 'Verify' : 'Add',
      added ? 'check' : pending ? 'eye' : 'plus',
      'compact ' + (added ? 'added' : pending ? 'review' : 'primary'),
      'data-id="' + r.id + '"',
    );
  }
  function row(r) {
    const cells = [
      [
        'Item',
        itemLabel(r, 'detail') + (r.context ? `<small class="summary-scope">${esc(r.context)}</small>` : ''),
      ],
      ['Unit', esc(r.unit)],
      ...sizes.map((z, i) => [z, money(r.rates[i])]),
      ['Action', action(r)],
    ];
    return `<tr data-result="${r.id}">${cells.map(([label, value]) => `<td data-label="${label}">${value}</td>`).join('')}</tr>`;
  }
  function show(res, online = false) {
    const target = $('.result-data', panel),
      more = $('.more', panel);
    const initial = !cursor;
    total = res.total;
    done = res.next === null;
    cursor = res.next;
    $('#result-count').textContent = `${count(total)} ${online ? 'from PWD' : 'in library'}`;
    if (!total) {
      target.innerHTML = empty(
        'file-search',
        online ? 'No exact PDF entry found' : 'No matching library item',
        online
          ? 'Try a PWD code or a more specific model and unit.'
          : config.keys
            ? 'Search the PWD PDFs with Gemini or try fewer keywords.'
            : 'Try a different item or configure a Gemini key in Settings.',
        config.keys
          ? btn('pdf', online ? 'Try PDF search again' : 'Search PDFs', 'sparkles', 'compact')
          : '<a href="#settings">Settings</a>',
      );
      more.innerHTML = '';
      return;
    }
    if (initial)
      target.innerHTML = `<table class="find-table"><thead><tr>${['Item & specification', 'Unit', ...sizes, 'Action'].map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody></tbody></table>`;
    const rows = [];
    for (const r of res.items)
      if (!records.has(r.id)) {
        records.set(r.id, r);
        rows.push(row(r));
      }
    $('tbody', panel).insertAdjacentHTML('beforeend', rows.join(''));
    more.textContent = done ? 'All matches shown' : '';
    if (!done) observer.observe(more);
  }
  function skeleton() {
    return `<div class="rowskel">${'<div class="skeleton"></div>'.repeat(3)}</div>`;
  }
  async function load(pdf = false) {
    if (loading || (!pdf && done)) return;
    const expand = total > 0;
    if (pdf) {
      stop();
      cursor = 0;
      records.clear();
      frame();
    }
    const id = seq;
    loading = true;
    controller = new AbortController();
    observer.disconnect();
    const data = $('.result-data', panel),
      more = $('.more', panel);
    const pdfBtn = $('[data-act=pdf]', panel);
    if (pdfBtn) pdfBtn.disabled = true;
    if (!cursor)
      data.innerHTML = pdf
        ? `<div class="reading">${ic('loader-circle', 'spin')} Checking the official PWD schedule with Gemini…</div>` +
          skeleton()
        : skeleton();
    else more.innerHTML = ic('loader-circle', 'spin') + ' Loading matches…';
    try {
      const result = await api(
        pdf ? 'search/pdf' : 'search?' + new URLSearchParams({ q: query, edition, cursor }),
        pdf ? { q: query, edition, expand } : undefined,
        undefined,
        controller.signal,
      );
      if (id !== seq) return;
      show(result, pdf);
      if (!pdf && !result.total && submitted && config.keys) {
        loading = false;
        submitted = false;
        return load(true);
      }
    } catch (e) {
      if (id !== seq || e.name === 'AbortError') return;
      if (!cursor) data.innerHTML = '';
      more.innerHTML = `<span>${esc(e.message)}</span> <button type="button" class="compact">Retry</button>`;
      $('button', more).onclick = () => {
        done = false;
        load(pdf);
      };
    } finally {
      if (id === seq) {
        loading = false;
        if (pdfBtn) pdfBtn.disabled = false;
      }
    }
  }
  function reset(value, submit = false, delay = 0) {
    stop();
    input.value = value;
    query = value.trim();
    submitted = submit;
    records.clear();
    total = cursor = 0;
    done = false;
    $('#erase').hidden = !value;
    if (!query) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    frame();
    $('.result-data', panel).innerHTML = skeleton();
    timer = setTimeout(() => load(), delay);
  }
  function replace(r) {
    const current = `[data-result="${r.id}"]`;
    if (records.has(r.id)) {
      records.set(r.id, r);
      const tr = $(current, panel);
      if (tr) tr.outerHTML = row(r);
    }
  }
  input.oninput = () => reset(input.value, false, 240);
  $('#finder').onsubmit = (e) => {
    e.preventDefault();
    if (input.value.trim()) reset(input.value, true);
    else input.focus();
  };
  $('#erase').onclick = () => {
    reset('');
    input.focus();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Escape') reset('');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      $('tbody tr button.compact', panel)?.focus();
    }
  };
  panel.onkeydown = (e) => {
    if (e.key === 'Escape') {
      reset('');
      input.focus();
      return;
    }
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const a = $$('tbody tr button.compact', panel),
      i = a.indexOf(e.target);
    if (i >= 0) {
      e.preventDefault();
      (a[i + (e.key === 'ArrowDown' ? 1 : -1)] || input).focus();
    }
  };
  if (query) reset(query);
  return {
    reset,
    replace,
    records,
    destroy: () => {
      stop();
      smallScreen.removeEventListener('change', fitPlaceholder);
    },
    pdf: () => load(true),
  };
}
function detail(r) {
  if (!r) return;
  const pending = r.state === 'pending',
    added = lines.has(r.id);
  selectedRate = r;
  modal(
    pending ? 'Verify PWD suggestion' : 'Schedule entry',
    rateInfo(r) +
      (pending
        ? '<div class="alert">Check the code, unit and all four prices on the linked PDF page before approval.</div>'
        : ''),
    btn('close', 'Close') +
      (added
        ? ''
        : btn(
            pending ? 'verify-add' : 'detail-add',
            pending ? 'Review and edit' : 'Add to estimate',
            pending ? 'pencil' : 'plus',
            'primary',
          )),
  );
}
function addLine(r) {
  if (!r || r.state === 'pending') return;
  if (lines.has(r.id)) return jump(r.id);
  if (lines.size >= maxRows)
    return toast('This estimate has reached 3,000 items. Download it and start another.', true);
  lines.set(r.id, { r, qty: '1' });
  remember();
  searchFeed?.replace(r);
  if (lines.size === 1) renderLines();
  else {
    if (shown === lines.size - 1) appendLines();
    totals();
  }
  toast('Added ' + r.code + ' to the estimate.');
  if (shown === lines.size) jump(r.id);
}
function jump(id) {
  if (!lines.has(id)) return;
  const index = Array.from(lines.keys()).indexOf(id);
  if (index >= shown) appendLines(index - shown + 1);
  const input = $(`[data-qty="${id}"]`);
  input.scrollIntoView({ block: 'nearest' });
  input.focus({ preventScroll: true });
  input.select();
}
function lineHTML({ r, qty }) {
  let fields = [
    ['Item', itemLabel(r, 'line-detail')],
    ['Unit', esc(r.unit)],
    [
      'Quantity',
      `<input type="text" aria-invalid="${!valid(qty)}" value="${esc(qty)}" inputmode="decimal" maxlength="15" aria-label="Quantity for ${esc(r.code)}" data-qty="${r.id}" autocomplete="off">`,
    ],
  ];
  sizes.forEach((z, j) =>
    fields.push(
      [z + ' rate', money(r.rates[j])],
      [z + ' amount', valid(qty) ? cash(amount(r.rates[j], qty)) : '—', 'amt'],
    ),
  );
  fields.push([
    'Action',
    btn('remove', '', 'trash-2', 'icon remove', `data-id="${r.id}" aria-label="Remove ${esc(r.code)}"`),
  ]);
  return `<tr data-line="${r.id}">${fields.map(([label, val, cls]) => `<td data-label="${label}" class="${cls || ''}">${val}</td>`).join('')}</tr>`;
}
function renderLines() {
  lineObserver?.disconnect();
  shown = 0;
  const area = $('#bill-table');
  if (!lines.size) {
    area.innerHTML = `<div class="blank"><img width="116" height="90" src="/static/estimate.svg" alt=""><h3>Your estimate is empty</h3><p>Search for an item above and click <b>+ Add</b> to start pricing.</p></div>`;
    $('#line-end').textContent = '';
    totals();
    return;
  }
  area.innerHTML = `<table class="bill-grid"><thead><tr><th rowspan="2">Item &amp; code</th><th rowspan="2">Unit</th><th rowspan="2">Qty</th>${sizes.map((z, i) => `<th class="region-${i}" colspan="2">${z}</th>`).join('')}<th rowspan="2" aria-label="Remove">${ic('trash-2')}</th></tr>
    <tr>${'<th>Rate</th><th>Amount</th>'.repeat(4)}</tr></thead><tbody></tbody></table>`;
  lineObserver = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting && shown < lines.size) appendLines();
    },
    { rootMargin: '180px' },
  );
  appendLines();
  totals();
}
function appendLines(n = 35) {
  lineObserver?.disconnect();
  const next = Array.from(lines.values()).slice(shown, shown + n);
  $('#bill-table tbody').insertAdjacentHTML('beforeend', next.map(lineHTML).join(''));
  shown += next.length;
  const end = $('#line-end');
  end.textContent =
    shown === lines.size
      ? 'All ' + count(shown) + (shown === 1 ? ' item' : ' items') + ' shown'
      : 'Loading items…';
  if (shown < lines.size) lineObserver.observe(end);
}
function totals() {
  const sums = [0n, 0n, 0n, 0n];
  let bad = 0;
  for (const { r, qty } of lines.values()) {
    if (!valid(qty)) {
      bad++;
      continue;
    }
    r.rates.forEach((v, i) => {
      sums[i] += amount(v, qty);
    });
  }
  $$('[data-total]').forEach((el, i) => {
    const next = bad ? '—' : cash(sums[i]);
    el.classList.toggle('long', next.length > 13);
    if (next !== el.textContent) {
      el.textContent = next;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        el.animate(
          [
            { opacity: 0.5, transform: 'translateY(2px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 165 },
        );
    }
  });
  $('#item-count').textContent = count(lines.size) + (lines.size === 1 ? ' item' : ' items');
  $('[data-act=export]').disabled = !!bad || !lines.size;
  $('[data-act=ask-clear]').disabled = !lines.size;
  const errors = $('#errors');
  errors.hidden = !bad;
  if (bad)
    errors.textContent =
      'Enter a positive quantity for each item. Use up to eight digits and six decimal places.';
}
main.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset.qty) return;
  const line = lines.get(+el.dataset.qty);
  line.qty = el.value.trim();
  const ok = valid(line.qty);
  el.setAttribute('aria-invalid', String(!ok));
  $$('.amt', el.closest('tr')).forEach(
    (cell, i) => (cell.textContent = ok ? cash(amount(line.r.rates[i], line.qty)) : '—'),
  );
  totals();
  remember();
});
main.addEventListener('focusin', (e) => {
  if (e.target.dataset.qty) e.target.select();
});
async function exportFile() {
  const data = payload();
  try {
    const file = await api('estimate/export', data);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'RateDesk_Estimate.xlsx';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch (e) {
    if (e.status !== 409) throw e;
    modal(
      'Review changed prices',
      `<p>${esc(e.message)}</p>`,
      btn('close', 'Cancel') + btn('recover', 'Refresh rates', 'refresh-cw', 'primary'),
    );
  }
}
async function recover() {
  const stored = restored ? payload() : JSON.parse(sessionStorage.getItem(draftKey));
  const check = await api('estimate', {
    ...stored,
    items: stored.items.map((i) => ({ ...i, qty: '1' })),
    recover: true,
  });
  const missing = check.missing.length;
  if (
    missing &&
    !confirm(
      `${missing} item(s) are unavailable. Remove them from this draft and refresh the remaining rates?`,
    )
  )
    return;
  const map = new Map(stored.items.map((x) => [x.id, x.qty]));
  lines.clear();
  edition = stored.edition;
  check.items.forEach(({ rate: r }) => lines.set(r.id, { r, qty: map.get(r.id) }));
  restored = true;
  remember();
  await route();
  toast('Rates refreshed. Check all four totals.');
}
const handlers = {
  help,
  close: closeDialog,
  reload: () => location.reload(),
  recover,
  example: (el) => {
    searchFeed.reset(el.textContent);
    $('#query').focus();
  },
  dismiss: () => searchFeed.reset(''),
  pdf: () => searchFeed.pdf(),
  detail: (el) => detail(searchFeed.records.get(+el.dataset.id)),
  review: (el) => detail(searchFeed.records.get(+el.dataset.id)),
  'line-detail': (el) => detail(lines.get(+el.dataset.id).r),
  'verify-add': () => {
    editorFromSearch = true;
    rateForm(selectedRate);
  },
  'detail-add': () => {
    closeDialog();
    addLine(selectedRate);
  },
  add: (el) => addLine(searchFeed.records.get(+el.dataset.id)),
  jump: (el) => jump(+el.dataset.id),
  remove: (el) => {
    const id = +el.dataset.id;
    const r = lines.get(id).r;
    lines.delete(id);
    remember();
    searchFeed.replace(r);
    const oldShown = shown;
    renderLines();
    if (shown < oldShown - 1) appendLines(oldShown - shown - 1);
  },
  'ask-clear': () =>
    modal(
      'Clear estimate?',
      '<p>This removes every item from this draft. Saved rates stay in your library.</p>',
      btn('close', 'Cancel') + btn('clear', 'Clear estimate', 'trash-2', 'danger'),
    ),
  clear: resetDraft,
  export: exportFile,
  probe: async () => {
    const el = $('#probe');
    el.innerHTML = '<p class="para">Testing a public PWD light fitting against four known rates…</p>';
    try {
      const res = await api('probe', {});
      el.innerHTML = `<div class="alert success">${esc(res.message)}</div>`;
    } catch (e) {
      el.innerHTML = `<div class="alert">${esc(e.message)}</div>`;
    }
  },
  'view-rate': (el) => viewRate(feed.records.get(+el.dataset.id)),
  'new-rate': () => {
    editorFromSearch = false;
    rateForm({});
  },
  'edit-rate': () => rateForm(selectedRate),
  'save-rate': saveRate,
  'ask-delete': () =>
    modal(
      'Delete this rate?',
      `<p>Remove ${esc(selectedRate.code)} and its remembered matches? This will not change previously priced rows.</p>`,
      btn('close', 'Cancel') + btn('delete', 'Delete rate', 'trash-2', 'danger'),
    ),
  delete: async () => {
    await api('rates/' + selectedRate.id, { updated: selectedRate.updated }, 'DELETE');
    toast('Rate removed.');
    await route();
  },
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('button[data-act]');
  if (!el) return;
  const fn = handlers[el.dataset.act];
  if (fn) task(el, () => fn(el));
});
window.addEventListener('hashchange', route);
route();
