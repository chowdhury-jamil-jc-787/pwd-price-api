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
  job,
  sheets = [],
  activeFile = '',
  page = '',
  generation = 0,
  watch,
  feed,
  subfeed,
  noticeTimer,
  selectedRow,
  selectedRate,
  mappingRequest = 0;
const filters = { library: {}, estimate: {} };
const defaults = { edition: 'revised', zone: 'all', online: true };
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
async function download(path, name) {
  const blob = await api(path),
    a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name + '.xlsx';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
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
  subfeed?.destroy();
  subfeed = null;
  dialog.className = wide ? 'wide' : '';
  dialog.innerHTML = `<div class="modalhead"><h2 id="dialog-title">${esc(title)}</h2>${btn('close', '', 'x', 'icon', 'aria-label="Close"')}</div><div class="dialogbody">${body}</div>${foot ? `<div class="modalfoot">${foot}</div>` : ''}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function closeDialog() {
  document.body.append(notice);
  subfeed?.destroy();
  subfeed = null;
  dialog.close();
  dialog.replaceChildren();
}
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) {
    let r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      closeDialog();
  }
});
dialog.addEventListener('cancel', () => subfeed?.destroy());
function help() {
  modal(
    'How to price a workbook',
    `<div class="guide">
 <h3>1. Choose your BOQ</h3><p>Upload an Excel file with a quantity and an item description or PWD code. Choose the correct header row and check your columns. Only visible sheets you select will be processed. Map PWD code only for schedule identifiers, never ordinary serial numbers.</p>
 <h3>2. Select a schedule</h3><p>Choose the edition required by your tender. The starter catalog covers selected second-revised E/M items. Original 2022 chapters are available by online lookup.</p>
 <h3>3. Verify the rates</h3><p>RateDesk checks your library first. Gemini can read the selected public PDF for missing prices. Verify the complete scope, unit and four rates before approving suggestions. Use the chapter selector to refine an online lookup.</p>
 <h3>4. Export and clear</h3><p>Download the new workbook with priced lines, a summary, references and review rows. Missing rates remain blank. Clear the estimate to release its contents from server memory.</p>
 <div class="alert">Keep confidential details out of descriptions sent to the free Gemini service. Disable online lookup to use only the rate library.</div></div>`,
    btn('close', 'Got it', 'check', 'primary'),
  );
}
async function route() {
  const token = ++generation;
  mappingRequest++;
  clearTimeout(watch);
  feed?.destroy();
  feed = null;
  closeDialog();
  page = location.hash === '#library' ? 'library' : location.hash === '#settings' ? 'settings' : 'estimate';
  for (const a of $$('nav a')) a.classList.toggle('active', a.id === 'nav-' + page);
  window.scrollTo(0, 0);
  try {
    const data = await api('config');
    if (token !== generation) return;
    selectedRow = selectedRate = null;
    config = data;
    job = data.job;
    $('#nav-title').textContent = job ? 'Estimate' : 'New estimate';
    if (page === 'settings') settings();
    else if (page === 'library') library();
    else if (job && job.state !== 'mapping') report();
    else {
      if (job) {
        sheets = (await api('mapping')).sheets;
        if (token !== generation) return;
        initMapping();
      } else {
        sheets = [];
        activeFile = '';
      }
      home();
    }
  } catch (e) {
    main.innerHTML = empty(
      'wifi-off',
      'Unable to load this workspace',
      e.message,
      btn('reload', 'Retry', 'refresh-cw'),
    );
  }
}
function home() {
  const ready = !!sheets.length;
  main.innerHTML =
    head(
      'New estimate',
      'Price your bill of quantities using Bangladesh PWD rates.',
      btn('template', 'Excel template', 'download'),
    ) +
    `<div class="workspace"><section class="card files">${smallTitle('file-spreadsheet', 'BOQ workbook')}
 <input id="file" type="file" accept=".xlsx,.xls" hidden>
 ${
   ready
     ? `<div class="fileline">${ic('file-check-2')}<div><strong>${esc(activeFile || 'Workbook in memory')}</strong><small>${sheets.length} visible worksheet${sheets.length === 1 ? '' : 's'}</small></div>${btn('clear', '', 'x', 'icon', 'aria-label="Remove workbook"')}</div>
 <div id="mapping"></div>`
     : `<div id="drop" class="drop">
 <img src="/static/upload.svg" alt="" width="176" height="124"><h3>Drop your Excel file here</h3><p>.xlsx or .xls &nbsp;·&nbsp; Up to 10 MB</p>
 ${btn('browse', 'Browse files', 'folder-open', 'primary')}</div>`
 }
 <div class="private">${ic('shield-check')}<span>RateDesk processes workbooks in server memory.</span></div>
 </section>
 <section class="card preferences">${smallTitle('sliders-horizontal', 'Pricing options')}
 ${field('PWD schedule', select('edition', editionOptions(defaults.edition)))}
 ${field('Rate region', select('zone', option('all', 'All four regions', defaults.zone) + sizes.map((z) => option(z, z, defaults.zone)).join('')))}
 <div class="switchrow"><div><strong>${ic('sparkles')}Gemini lookup</strong><p>${config.keys ? 'Look up missing rates in PWD PDFs. Only send non-confidential item details.' : `Add a key in <a href="#settings">Settings</a> for missing rates.`}</p></div>
 <label class="switch"><input id="online" type="checkbox" aria-label="Gemini lookup" ${config.keys ? (defaults.online ? 'checked' : '') : 'disabled'}><span></span></label></div>
 ${btn('start', `Start pricing ${ic('arrow-right')}`, '', 'primary full', ready ? 'id="start"' : 'id="start" disabled')}</section></div>
 <div class="librarystrip"><div class="cube">${ic('database')}</div><div><h3>${count(config.stats.total - config.stats.pending)} saved rates</h3><p>${temporary ? 'Temporary SQLite storage. New rates can be lost on sleep, restart or deployment.' : 'RateDesk checks the library before using Gemini.'}</p></div><a href="#library">View library ${ic('arrow-right')}</a></div>`;
  $('#file').onchange = (e) => {
    if (e.target.files.length) upload(e.target.files[0]);
  };
  const drop = $('#drop');
  if (drop) {
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add('over');
    };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      if (e.dataTransfer.files.length) upload(e.dataTransfer.files[0]);
    };
  } else showMapping();
  for (const key of ['zone', 'edition', 'online'])
    $('#' + key).onchange = (e) => (defaults[key] = key === 'online' ? e.target.checked : e.target.value);
}
function initMapping() {
  sheets.forEach((s) => (s.enabled = ('description' in s.map || 'code' in s.map) && 'qty' in s.map));
  if (!sheets.some((s) => s.enabled)) sheets[0].enabled = true;
}
async function upload(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['xlsx', 'xls'].includes(ext) || file.size > 10485760 || !file.size)
    return toast('Choose a non-empty .xlsx or .xls file up to 10 MB.', true);
  const area = $('#drop');
  if (!area || area.dataset.busy) return;
  area.dataset.busy = '1';
  area.innerHTML = empty('loader-circle', 'Reading workbook', 'Detecting sheets and columns…');
  const token = generation;
  try {
    const res = await api('inspect?format=' + ext, file);
    if (token !== generation) return;
    activeFile = file.name;
    sheets = res.sheets;
    initMapping();
    home();
  } catch (e) {
    if (token === generation) {
      home();
      toast(e.message, true);
    }
  }
}
function letters(n) {
  return n < 26 ? String.fromCharCode(65 + n) : letters(Math.floor(n / 26) - 1) + letters(n % 26);
}
function showMapping() {
  const labels = {
    description: 'Item description',
    qty: 'Quantity',
    unit: 'Unit',
    code: 'PWD code',
    spec: 'Specification',
  };
  $('#mapping').innerHTML = sheets
    .map(
      (
        s,
      ) => `<div class="sheet"><label class="check"><input type="checkbox" data-sheet="${s.id}" ${s.enabled ? 'checked' : ''}>${esc(s.name)}</label>
 ${
   s.enabled
     ? `<div class="mapgrid">${field('Header row', `<input type="number" min="1" max="${s.length}" value="${s.header + 1}" data-header="${s.id}">`)}${Object.entries(
         labels,
       )
         .map(([k, label]) =>
           field(
             label,
             `<select data-col="${k}" data-id="${s.id}">${option('', 'Select column', s.map[k])}${s.names.map((v, i) => option(i, letters(i) + (v ? ' · ' + v : ''), s.map[k])).join('')}</select>`,
           ),
         )
         .join('')}</div>`
     : ''
 }</div>`,
    )
    .join('');
  $('#mapping').onchange = async (e) => {
    const d = e.target.dataset;
    if (d.sheet !== undefined) {
      sheets[d.sheet].enabled = e.target.checked;
      showMapping();
    }
    if (d.col) {
      const m = sheets[d.id].map;
      if (e.target.value === '') delete m[d.col];
      else m[d.col] = +e.target.value;
    }
    if (d.header !== undefined) {
      const n = ++mappingRequest;
      $('#start').disabled = true;
      try {
        const s = await api(`mapping?sheet=${+d.header}&header=${Number(e.target.value) - 1}`);
        if (n === mappingRequest && $('#mapping')) {
          sheets[d.header] = { ...s, enabled: true };
          showMapping();
        }
      } catch (err) {
        if (n === mappingRequest && $('#mapping')) {
          toast(err.message, true);
          showMapping();
        }
      }
    }
  };
  $('#start').disabled = !sheets.some((s) => s.enabled);
}
async function start() {
  const cfg = sheets.filter((s) => s.enabled).map(({ id, header, map }) => ({ id, header, map }));
  job = await api('start', {
    sheets: cfg,
    edition: $('#edition').value,
    zone: $('#zone').value,
    online: $('#online').checked,
  });
  sheets = [];
  filters.estimate = {};
  activeFile = '';
  await route();
}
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
 <h3>In memory</h3><p>Workbook data stays in RAM. Clear it from the Estimate page, or let the inactive session expire after ${config.minutes} minutes. A server restart clears all open workbooks.</p>
 <h3>${postgres ? 'PostgreSQL' : 'SQLite'} rate library</h3><p>Stores rate entries, review status and keyed hashes for remembered matches. ${temporary ? 'New rates and edits can disappear when Render sleeps, restarts or redeploys. Set DATABASE_URL for persistent storage.' : 'The library survives an application restart.'}</p>
 <h3>Online lookups</h3><p>Only item descriptions, specifications, PWD codes, units and official source links go to Gemini. Remove private details before enabling lookup.</p>
 ${portal('https://aistudio.google.com/rate-limit', 'Check Gemini quota')}</div></section></div>`;
}
function setupFeed(root, params, kind = 'library', pick = false) {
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
    { root: pick ? $('.dialogbody') : null, rootMargin: '150px' },
  );
  const skeleton = () => `<div class="rowskel">${'<div class="skeleton"></div>'.repeat(4)}</div>`;
  const errorHTML = (err) =>
    `<span>${esc(err.message)}</span><button type="button" class="compact retry">Retry</button>`;
  function rowHTML(r) {
    const rates = kind === 'library' ? r : r.rate;
    const actions = pick
      ? btn('pick', 'Select', 'check', 'compact', 'data-id="' + r.id + '"')
      : kind === 'library'
        ? btn(
            'view-rate',
            r.state === 'pending' ? 'Verify' : 'View',
            'eye',
            'compact',
            'data-id="' + r.id + '"',
          )
        : btn(
            'view-item',
            r.rate ? 'Details' : 'Review',
            r.rate ? 'eye' : 'file-search',
            'compact',
            'data-id="' + r.id + '"',
          );
    const desc = kind === 'library' ? r.description : r.description || r.code || 'Unnamed row';
    const code = kind === 'library' ? r.code : r.rate?.code || r.code || 'No code';
    const meta =
      kind === 'library'
        ? config.editions[r.edition] + ' · ' + r.unit
        : `${r.sheet} · Row ${r.row} · Qty ${r.qty ?? '—'} ${r.unit || r.rate?.unit || ''}`;
    let cells = [
      [
        'Item',
        `<div class="desc"><strong>${esc(code)}</strong><span title="${esc(desc)}">${esc(desc)}</span><small>${esc(meta)}</small></div>`,
      ],
    ];
    sizes.forEach((z, i) => {
      if (kind === 'library' || job.zone === 'all' || job.zone === z)
        cells.push([z, rates ? money(rates.rates[i]) : '—']);
    });
    cells.push(
      ['Status', badges(r.state) + (r.candidate ? '<small>Suggested rate</small>' : '')],
      ['Action', actions],
    );
    return (
      '<tr>' + cells.map(([title, html]) => `<td data-label="${title}">${html}</td>`).join('') + '</tr>'
    );
  }
  function frame() {
    const names = [
      'Item',
      ...sizes.filter((z) => kind === 'library' || job.zone === 'all' || job.zone === z),
      'Status',
      'Action',
    ];
    return `<table><thead><tr>${names.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody></tbody></table>`;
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
        (kind === 'library' ? 'rates?' : 'items?') + new URLSearchParams({ ...params, cursor }),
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
function report() {
  feed?.destroy();
  feed = null;
  const busy = job.state !== 'done';
  if (!busy && filters.estimate.state && !job.counts[filters.estimate.state]) filters.estimate.state = '';
  const retryText = job.online ? 'Retry remaining' : 'Recheck library';
  main.innerHTML =
    head(
      busy ? 'Pricing workbook' : 'Estimate results',
      `${esc(config.editions[job.edition])} &nbsp; / &nbsp; ${esc(job.zone === 'all' ? 'All four regions' : job.zone)} &nbsp; / &nbsp; BDT`,
      busy
        ? btn('stop', 'Stop lookup', 'circle-stop')
        : btn('ask-clear', 'Clear', 'trash-2') + btn('export', 'Download Excel', 'download', 'primary'),
    ) +
    `<div class="progress card" id="status"></div><section class="card listing" ${busy ? 'hidden' : ''}><div class="filters">${search('Find a BOQ item')}
 <select data-filter="state" aria-label="Match status"><option value="">All matches</option>${opts({ review: 'Review', library: 'Library', gemini: 'Gemini', approved: 'Approved' })}</select>
 <span class="total"></span>${job.counts.review ? btn('retry', retryText, 'refresh-cw', 'compact') : ''}</div>${listBody}</section>`;
  renderStatus();
  if (busy) poll();
  else feed = setupFeed($('.listing'), filters.estimate, 'items');
}
function renderStatus() {
  const busy = job.state !== 'done',
    c = job.counts;
  const pct = job.total ? Math.round((job.processed / job.total) * 100) : 0;
  const wait =
    job.state === 'waiting' ? ` Retry in ${Math.max(0, Math.ceil(job.until - Date.now() / 1000))}s.` : '';
  $('#status').innerHTML =
    `<div class="between"><h2>${ic(busy ? 'loader-circle' : 'circle-check', busy ? 'spin' : '')} ${busy ? esc(job.message) + wait : `${count(job.total - (c.review || 0))} of ${count(job.total)} items priced`}</h2><strong>${busy ? pct + '%' : count(job.calls) + ' AI ' + (job.calls === 1 ? 'batch' : 'batches')}</strong></div>
 ${busy ? `<div class="track"><div style="transform:scaleX(${pct / 100})"></div></div>` : ''}
 <div class="numbers"><span>${count(c.library)} library</span><span>${count(c.gemini)} Gemini</span><span>${count(c.approved)} approved</span><span>${count(c.review)} to review</span>${busy ? `<span>${count(c.queued)} remaining</span>` : ''}</div>
 ${!busy && job.message ? `<div class="alert">${esc(job.message)}</div>` : ''}
 ${!busy && c.review ? '<p class="para">Review suggestions before using them. Unpriced rows stay blank in Excel and are excluded from totals.</p>' : ''}`;
}
function poll() {
  const token = generation;
  watch = setTimeout(async () => {
    try {
      let result = await api('status');
      if (token !== generation) return;
      job = result;
      if (job.state === 'done') report();
      else {
        renderStatus();
        poll();
      }
    } catch (e) {
      if (token === generation)
        $('#status').innerHTML = empty(
          'wifi-off',
          'Could not refresh progress',
          e.message,
          btn('reload', 'Reconnect', 'refresh-cw'),
        );
    }
  }, 900);
}
function rateInfo(r) {
  return `<div class="rateinfo"><div class="between"><strong>${esc(r.code)} · ${esc(r.unit)}</strong>${badges(r.state)}</div><p>${esc(r.description)}</p>${r.context ? `<p class="scope">${esc(r.context)}</p>` : ''}${miniRate(r)}
 <div class="between"><small>${esc(config.editions[r.edition])} · ${esc(r.section)}</small>${portal(r.url, 'PDF p. ' + r.page)}</div></div>`;
}
function viewRate(r) {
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
    btn('close', 'Cancel') + btn('save-rate', 'Save verified rate', 'check', 'primary'),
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
  await api(
    'rates' + (selectedRate.id ? '/' + selectedRate.id : ''),
    data,
    selectedRate.id ? 'PUT' : 'POST',
  );
  closeDialog();
  toast('Verified rate saved.');
  await route();
}
function inspectItem(r) {
  selectedRow = r;
  const rate = r.rate || r.candidate;
  const summary = `<div class="rq"><small>${esc(r.sheet)} • Row ${r.row} • Quantity ${esc(r.qty ?? r.original_qty)} ${esc(r.unit)}</small><h3>${esc(r.code)} ${esc(r.description)}</h3><p>${esc(r.note)}</p></div>`;
  const attempt =
    !r.invalid && config.keys && job.online
      ? `<div class="retrybar"><select id="retry-section" aria-label="Lookup chapter"><option value="">Auto-detect chapter</option>${sectionOptions()}</select>${btn('force', 'Refresh with Gemini', 'refresh-cw', 'compact')}</div>`
      : '';
  modal(
    'Review BOQ item',
    summary + (rate ? rateInfo(rate) : '') + attempt,
    `${r.rate ? btn('unselect', 'Clear match', 'x', 'danger') : ''}${!r.invalid ? btn('pick-search', 'Search library', 'search') : ''}${r.candidate ? btn('confirm-rate', 'Review suggestion', 'check', 'primary') : ''}` ||
      btn('close', 'Close'),
    true,
  );
}
function pickSearch() {
  const r = selectedRow;
  modal(
    'Find a rate',
    `<div class="rq"><small>Row ${r.row} • ${esc(config.editions[job.edition])}</small><h3>${esc(r.description || r.code)}</h3></div>
 <div class="picklist"><div class="filters">${search('Search the rate library')}<select data-filter="section" aria-label="Schedule chapter"><option value="">All chapters</option>${sectionOptions()}</select></div>${listBody}</div>`,
    btn('back-item', 'Back', 'arrow-left'),
    true,
  );
  subfeed = setupFeed($('.picklist'), { edition: job.edition, q: r.code || '' }, 'library', true);
  $('.picklist input').focus();
}
function confirmChoice(r) {
  if (!r) {
    toast('Rate unavailable. Reopen the item.', true);
    return;
  }
  selectedRate = r;
  modal(
    'Confirm unit rates',
    `<div class="rq"><small>BOQ row ${selectedRow.row}</small><h3>${esc(selectedRow.description || selectedRow.code)}</h3></div>${rateInfo(r)}
 <label class="check"><input type="checkbox" id="check-rate">I checked the source, specification, unit and all four prices.</label>
 <label class="check"><input type="checkbox" id="duplicates" checked>Apply to identical rows in this workbook</label>
 <label class="check"><input type="checkbox" id="remember" ${selectedRow.code || selectedRow.description.length >= 14 ? 'checked' : ''}>Remember this exact match for future estimates</label>`,
    btn('back-item', 'Back', 'arrow-left') + btn('choose', 'Approve rate', 'check', 'primary'),
  );
}
async function approve(clear = false) {
  if (!clear && !$('#check-rate').checked)
    return toast('Please verify the source and confirm the rates first.', true);
  job = await api(
    'choose',
    clear
      ? { id: selectedRow.id, clear: true }
      : {
          id: selectedRow.id,
          rate_id: selectedRate.id,
          updated: selectedRate.updated,
          remember: $('#remember').checked,
          duplicates: $('#duplicates').checked,
        },
  );
  closeDialog();
  renderStatus();
  const index = feed.records.size;
  if (!job.counts.review || clear) {
    report();
    toast(clear ? 'Match cleared.' : 'Rate approved.');
    return;
  }
  feed.reset();
  if (index > 30) $('#status').scrollIntoView({ block: 'center' });
  toast(clear ? 'Match cleared.' : 'Rate approved.');
}
async function clear() {
  mappingRequest++;
  selectedRow = selectedRate = null;
  await api('job', null, 'DELETE');
  closeDialog();
  activeFile = '';
  sheets = [];
  job = null;
  await route();
}
const handlers = {
  help,
  close: closeDialog,
  reload: () => location.reload(),
  template: () => download('template', 'RateDesk_Template'),
  browse: () => $('#file').click(),
  start,
  clear,
  'ask-clear': () =>
    modal(
      'Clear this estimate?',
      '<p>The workbook and results will be released from memory. Saved schedule rates will remain in the library.</p>',
      btn('close', 'Cancel') + btn('clear', 'Clear estimate', 'trash-2', 'danger'),
    ),
  stop: async () => {
    await api('stop', {});
    toast('Stopping after the current request…');
  },
  export: () => download('export', 'RateDesk_BOQ'),
  retry: async () => {
    job = await api('retry', {});
    await route();
  },
  force: async () => {
    job = await api('retry', { id: selectedRow.id, section: $('#retry-section').value });
    await route();
  },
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
  'view-item': (el) => inspectItem(feed.records.get(+el.dataset.id)),
  'new-rate': () => rateForm({}),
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
  'back-item': () => inspectItem(selectedRow),
  'pick-search': pickSearch,
  pick: (el) => confirmChoice(subfeed.records.get(+el.dataset.id)),
  'confirm-rate': () => confirmChoice(selectedRow.candidate),
  choose: () => approve(),
  unselect: () => approve(true),
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('button[data-act]');
  if (!el) return;
  const fn = handlers[el.dataset.act];
  if (fn) task(el, () => fn(el));
});
window.addEventListener('hashchange', route);
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
route();
