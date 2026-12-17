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
 <h3>Shared projects</h3><p>Projects, quantities and rate snapshots are stored in the workspace database. Everyone with access to this workspace can edit them. Excel downloads are generated in memory.</p>
 <h3>${postgres ? 'PostgreSQL' : 'SQLite'} rate library</h3><p>Stores rate entries, review status and keyed hashes for remembered matches. ${temporary ? 'Projects and rate changes can disappear when Render sleeps, restarts or redeploys. Set DATABASE_URL for persistent storage.' : 'The library survives an application restart.'}</p>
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
  return `<div class="rateinfo"><div class="between"><strong>${esc(r.code)} · ${esc(r.unit)}</strong>${badges(r.state)}</div><p>${esc(r.description)}</p>${r.context ? `<p class="scope">${esc(r.context)}</p>` : ''}${page === 'estimate' ? projectPrice(r) : miniRate(r)}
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

const lines = new Map(),
  maxRows = 3000;
let project,
  readOnly,
  edition,
  query,
  lineObserver,
  shown,
  projectQuery = '';
let dirty = false,
  saveTimer,
  saving,
  activeHash = '';
const unitPrice = (r) => r.price ?? r.rates[sizes.indexOf(project.region)];
const pathFor = (p) => 'projects/' + p.id;
const projectPrice = (r) =>
  `<div class="one-price">${ic('map-pin')} ${project.region} · BDT ${money(unitPrice(r))} / ${esc(r.unit)}</div>`;
const skeletonRows = () => '<div class="rowskel">' + '<div class="skeleton"></div>'.repeat(4) + '</div>';
function help() {
  modal(
    'Working with projects',
    `<div class="guide"><h3>1. Create a project</h3><p>Choose a region, name and schedule. Everyone using this workspace shares the same projects.</p><h3>2. Build the estimate</h3><p>Search by PWD code, item name or specification. Add a result and enter its quantity. Check PDF suggestions against the official schedule before saving them to the rate library.</p><h3>3. Save and export</h3><p>Wait for “Saved” before closing. Excel includes the selected region and source references. Library changes leave existing lines intact. To use an updated price, remove the old line, wait for the save, then add the item again.</p></div>`,
    btn('close', 'Got it', 'check', 'primary'),
  );
}
async function route() {
  const ticket = ++generation;
  if (dirty || saving) {
    try {
      await flush();
    } catch (e) {
      if (ticket !== generation) return;
      history.replaceState(null, '', activeHash);
      toast(e.message, true);
      return;
    }
  }
  if (ticket !== generation) return;
  feed?.destroy();
  searchFeed?.destroy();
  lineObserver?.disconnect();
  feed = searchFeed = project = null;
  closeDialog();
  lines.clear();
  query = '';
  editorFromSearch = false;
  activeHash = location.hash || '#projects';
  const match = /^#(project|view)\/([a-f0-9]{32})$/.exec(activeHash);
  readOnly = match?.[1] === 'view';
  page = match
    ? 'estimate'
    : activeHash === '#library'
      ? 'library'
      : activeHash === '#settings'
        ? 'settings'
        : 'projects';
  for (const a of $$('nav a')) a.classList.toggle('active', a.id === 'nav-' + (match ? 'projects' : page));
  main.dataset.page = page;
  window.scrollTo(0, 0);
  main.innerHTML = '<div class="skeleton" style="height:195px"></div>' + skeletonRows();
  try {
    const [data, p] = await Promise.all([api('config'), match ? api('projects/' + match[2]) : null]);
    if (ticket !== generation) return;
    config = data;
    if (page === 'settings') settings();
    else if (page === 'library') library();
    else if (!match) dashboard();
    else {
      project = p;
      edition = p.edition;
      for (const { rate, qty } of p.items) lines.set(rate.id, { r: rate, qty });
      delete project.items;
      estimate();
    }
    document.title =
      (project?.name || { projects: 'Projects', library: 'Rate library', settings: 'Settings' }[page]) +
      ' · RateDesk';
  } catch (e) {
    if (ticket !== generation) return;
    main.innerHTML = `<section class="card">${empty('circle-alert', 'Unable to open this page', e.message, btn('reload', 'Retry', 'refresh-cw') + ' <a href="#projects">Projects</a>')}</section>`;
  }
}
const regionLabel = (z) => `<span class="zone">${ic('map-pin')}${esc(z)}</span>`;
const cols = ['Project', 'Region', 'Items', 'Total (BDT)', 'Last updated', 'Actions'];
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Dhaka',
});
function projectRow(p) {
  const button = (key, title, icon) =>
    btn(key, '', icon, 'icon', `data-id="${p.id}" title="${title}" aria-label="${title} · ${esc(p.name)}"`);
  const fields = [
    `<a class="project-link" href="#view/${p.id}">${esc(p.name)}</a><small>${esc(config.editions[p.edition])}</small>`,
    regionLabel(p.region),
    count(p.item_count),
    `<b>${cash(BigInt(p.total.replace('.', '')))}</b>`,
    `<time datetime="${p.updated}">${dateFormat.format(new Date(p.updated))}</time>`,
    `<div class="project-actions">${button('view-project', 'View', 'eye')}${button('edit-project', 'Edit', 'pencil')}${button('download-project', 'Download Excel', 'download')}${button('delete-project', 'Delete', 'trash-2')}</div>`,
  ];
  return `<tr>${fields.map((v, i) => `<td data-label="${cols[i]}">${v}</td>`).join('')}</tr>`;
}
function dashboard() {
  main.innerHTML = `<section class="splash"><div><p class="kicker">${ic('layers')} PWD ESTIMATES</p><h1>Projects</h1><p>Manage your estimates and regional pricing.</p>${btn('create', 'Create project', 'plus', 'primary raised')}</div><img src="/static/campus.svg" alt="" width="480" height="240"></section>
 ${temporary ? '<p class="alert">Temporary storage. Set DATABASE_URL in Render before saving real projects. Local changes can disappear on restart.</p>' : ''}
 <section class="card project-list"><div class="project-tools">${smallTitle('folder-open', 'All projects')}${search('Search projects or regions')}</div>
 <div id="project-rows"></div><div id="more-projects" class="more" aria-live="polite"></div></section>`;
  const input = $('.project-tools input'),
    root = $('#project-rows'),
    more = $('#more-projects'),
    records = new Map();
  input.value = projectQuery;
  input.maxLength = 120;
  let timer,
    controller,
    seq = 0,
    next = null,
    busy = false,
    done = false;
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) load();
    },
    { rootMargin: '180px' },
  );
  function stop() {
    seq++;
    clearTimeout(timer);
    controller?.abort();
    observer.disconnect();
    busy = false;
  }
  async function load() {
    if (busy || done) return;
    busy = true;
    observer.disconnect();
    const id = seq;
    controller = new AbortController();
    if (next) more.textContent = 'Loading projects…';
    try {
      const res = await api(
        'projects?' + new URLSearchParams({ q: projectQuery, cursor: next || '' }),
        undefined,
        undefined,
        controller.signal,
      );
      if (id !== seq) return;
      if (!next)
        root.innerHTML = `<table class="projects-table"><thead><tr>${cols.map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody></tbody></table>`;
      const rows = [];
      for (const p of res.items)
        if (!records.has(p.id)) {
          records.set(p.id, p);
          rows.push(projectRow(p));
        }
      $('tbody', root).insertAdjacentHTML('beforeend', rows.join(''));
      next = res.next;
      done = !next;
      if (!records.size)
        root.innerHTML = projectQuery.trim()
          ? empty(
              'search',
              'No matching projects',
              'Try a different name or region.',
              btn('reset-projects', 'Clear search', 'x', 'compact'),
            )
          : `<div class="blank"><img src="/static/folder.svg" alt="" width="112" height="90"><h3>No projects yet</h3><p>Create a project to start your first estimate.</p>${btn('create', 'Create project', 'plus', 'compact')}</div>`;
      more.textContent =
        done && records.size
          ? count(records.size) + (records.size === 1 ? ' project' : ' projects') + ' shown'
          : '';
      if (!done) observer.observe(more);
    } catch (e) {
      if (id !== seq || e.name === 'AbortError') return;
      if (!next) root.replaceChildren();
      more.innerHTML = `<span>${esc(e.message)}</span> ${btn('retry-projects', 'Retry', 'refresh-cw', 'compact')}`;
    } finally {
      if (id === seq) busy = false;
    }
  }
  function reset(delay = 0) {
    stop();
    projectQuery = input.value;
    records.clear();
    next = null;
    done = false;
    root.innerHTML = skeletonRows();
    more.textContent = '';
    timer = setTimeout(load, delay);
  }
  input.oninput = () => reset(200);
  reset();
  feed = {
    destroy: stop,
    records,
    load,
    reset: () => {
      input.value = '';
      reset();
    },
  };
}
function projectForm(p) {
  const zones = sizes
    .map(
      (z) =>
        `<label><input type="radio" name="region" value="${z}" required ${p?.region === z ? 'checked' : ''}><span>${ic('map-pin')}${z}${ic('check')}</span></label>`,
    )
    .join('');
  const form = `<form id="project-form">
 <fieldset><legend>Project region</legend><div class="zone-options">${zones}</div></fieldset>
 ${p?.item_count ? '<small>Changing region recalculates every item using its saved regional rates.</small>' : ''}
 ${field('Project name', `<input name="name" maxlength="120" required pattern=".*\\S.*" placeholder="Enter project name" value="${esc(p?.name || '')}">`)}
 ${field('PWD schedule', p?.item_count ? `<input readonly value="${esc(config.editions[p.edition])}"><input type="hidden" name="edition" value="${p.edition}">` : select('edition', editionOptions(p?.edition || 'revised')))}
 ${field('Description (optional)', `<textarea name="description" rows="2" maxlength="500" placeholder="Location or scope of work">${esc(p?.description || '')}</textarea>`)}</form>`;
  modal(
    p ? 'Edit project' : 'Create project',
    form,
    btn('close', 'Cancel') +
      btn('submit-project', p ? 'Save changes' : 'Create & continue', p ? 'check' : 'arrow-right', 'primary'),
  );
  $('#project-form').onsubmit = (e) => {
    e.preventDefault();
    $('[data-act=submit-project]').click();
  };
}
async function submitProject() {
  const form = $('#project-form');
  if (!form.reportValidity()) return;
  const data = Object.fromEntries(new FormData(form));
  data.description = data.description.trim();
  const p = project,
    ticket = generation;
  if (p) {
    await flush();
    data.version = p.version;
  }
  const result = await api(p ? pathFor(p) : 'projects', data, p ? 'PUT' : 'POST');
  if (ticket !== generation) return;
  closeDialog();
  if (p) await route();
  else {
    projectQuery = '';
    location.hash = '#project/' + result.id;
  }
}

function finderHTML() {
  return `<form id="finder" role="search"><div class="lookup">${ic('search')}<input id="query" maxlength="240" type="text" autocomplete="off" aria-label="Search items by name, code or specification" placeholder="Search by item name, PWD code or specification" value="${esc(query)}" aria-controls="matches">
  <button id="erase" type="button" class="icon" aria-label="Clear search" ${query ? '' : 'hidden'}>${ic('x')}</button></div>
  <button id="search-submit" class="primary" type="submit" aria-label="Search">Search ${ic('arrow-right')}</button></form>
  <div class="examples"><span>Quick search</span>${['Fan point', 'LED light', 'Cable', 'Circuit breaker'].map((t) => btn('example', t, '', 'compact')).join('')}</div>
  `;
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
      [project.region + ' rate (BDT)', money(unitPrice(r))],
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
      target.innerHTML = `<table class="find-table"><thead><tr>${['Item & specification', 'Unit', project.region + ' rate (BDT)', 'Action'].map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody></tbody></table>`;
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
  // Focus the quantity immediately. The new row and save status confirm the addition.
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

function estimate() {
  const p = project;
  main.innerHTML = `<div class="project-nav"><a href="#projects">${ic('arrow-left')} All projects</a><div class="actions">
 ${readOnly ? btn('edit-project', 'Edit project', 'pencil', 'primary compact', `data-id="${p.id}"`) : `<span id="save-state" role="status"></span>${btn('edit-details', 'Project details', 'pencil', 'compact')}`}</div></div>
 <section class="hero project-banner">
 <div class="project-title"><div><div class="project-meta">${regionLabel(p.region)}<span>${esc(config.editions[p.edition])}</span></div>
 <h1>${esc(p.name)}</h1>${p.description ? `<p class="notes">${esc(p.description)}</p>` : ''}</div>
 <div class="total-block"><span>${p.region} total · BDT</span><strong id="project-total">0.00</strong></div></div>
 ${readOnly ? '' : finderHTML()}</section>
 <section class="card results" id="matches" hidden></section>
 <section class="card bill"><div class="bill-head"><h2>${ic('clipboard-list')}Bill of quantities <span id="item-count"></span></h2><div class="actions">${readOnly ? '' : btn('ask-clear', 'Clear', 'trash-2', '', 'disabled')}${btn('export', 'Download Excel', 'download', 'primary')}</div></div>
 <div id="save-error" role="alert" hidden></div><div id="errors" role="alert" hidden></div><div id="bill-table"></div><div id="line-end" aria-live="polite"></div></section>`;
  if (!readOnly) {
    searchFeed = searchController();
    saveState('Saved');
  }
  renderLines();
}
function saveState(label, error) {
  const status = $('#save-state');
  if (!status) return;
  status.innerHTML = ic(error ? 'circle-alert' : label === 'Saved' ? 'check-check' : 'history') + esc(label);
  const box = $('#save-error');
  box.hidden = !error;
  box.innerHTML = error
    ? `<span>${esc(error.message)}</span> ${btn('save-now', 'Retry', 'refresh-cw', 'compact')} ${btn('ask-reopen', 'Reopen saved', 'rotate-ccw', 'compact')}`
    : '';
}
function remember() {
  dirty = true;
  clearTimeout(saveTimer);
  saveState('Unsaved');
  saveTimer = setTimeout(() => flush().catch(() => {}), 450);
}
function flush() {
  clearTimeout(saveTimer);
  if (saving) return saving;
  if (!dirty) return Promise.resolve();
  saving = saveChanges()
    .catch((e) => {
      dirty = true;
      saveState('Unsaved', e);
      throw e;
    })
    .finally(() => {
      saving = null;
    });
  return saving;
}
async function saveChanges() {
  while (dirty) {
    const items = Array.from(lines.values(), ({ r, qty }) => ({ id: r.id, qty, updated: r.updated }));
    if (items.some((i) => !valid(i.qty)))
      throw new Error('Correct the quantities before leaving this project.');
    dirty = false;
    saveState('Saving…');
    const result = await api(pathFor(project), { version: project.version, items }, 'PUT');
    Object.assign(project, result);
  }
  saveState('Saved');
}
window.addEventListener('beforeunload', (e) => {
  if (dirty || saving) {
    e.preventDefault();
    e.returnValue = true;
  }
});
function lineHTML({ r, qty }) {
  const fields = [
    ['Item', itemLabel(r, 'line-detail')],
    ['Unit', esc(r.unit)],
    [
      'Quantity',
      readOnly
        ? esc(qty)
        : `<input type="text" aria-invalid="${!valid(qty)}" value="${esc(qty)}" inputmode="decimal" maxlength="15" aria-label="Quantity for ${esc(r.code)}" data-qty="${r.id}" autocomplete="off">`,
    ],
    [project.region + ' rate (BDT)', money(unitPrice(r))],
    ['Amount (BDT)', valid(qty) ? cash(amount(unitPrice(r), qty)) : '—', 'amt'],
  ];
  if (!readOnly)
    fields.push([
      'Remove',
      btn('remove', '', 'trash-2', 'icon remove', `data-id="${r.id}" aria-label="Remove ${esc(r.code)}"`),
    ]);
  return `<tr data-line="${r.id}">${fields.map(([label, val, cls]) => `<td data-label="${label}" class="${cls || ''}">${val}</td>`).join('')}</tr>`;
}
function renderLines() {
  lineObserver?.disconnect();
  shown = 0;
  const area = $('#bill-table');
  $('#line-end').textContent = '';
  if (!lines.size) {
    area.innerHTML = `<div class="blank"><img width="110" height="85" src="/static/estimate.svg" alt=""><h3>No items yet</h3><p>${readOnly ? 'Edit this project to add items.' : 'Search above and choose Add to start your estimate.'}</p></div>`;
    totals();
    return;
  }
  area.innerHTML = `<table class="project-lines"><thead><tr><th>Item &amp; code</th><th>Unit</th><th>Quantity</th><th>${project.region} rate (BDT)</th><th>Amount (BDT)</th>${readOnly ? '' : '<th>Remove</th>'}</tr></thead><tbody></tbody></table>`;
  lineObserver = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting && shown < lines.size) appendLines();
    },
    { rootMargin: '180px' },
  );
  appendLines();
  totals();
}
function totals() {
  let sum = 0n,
    bad = false;
  for (const { r, qty } of lines.values()) {
    if (!valid(qty)) bad = true;
    else sum += amount(unitPrice(r), qty);
  }
  const total = $('#project-total');
  total.textContent = bad ? '—' : cash(sum);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    total.animate(
      [
        { opacity: 0.6, transform: 'translateY(2px)' },
        { opacity: 1, transform: 'none' },
      ],
      165,
    );
  $('#item-count').textContent = count(lines.size) + (lines.size === 1 ? ' item' : ' items');
  $('[data-act=export]').disabled = bad || !lines.size;
  if (!readOnly) $('[data-act=ask-clear]').disabled = !lines.size;
  $('#errors').hidden = !bad;
  $('#errors').textContent = bad
    ? 'Enter a positive quantity with up to eight digits and six decimal places.'
    : '';
}
main.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset.qty) return;
  const line = lines.get(+el.dataset.qty);
  line.qty = el.value.trim();
  const ok = valid(line.qty);
  el.setAttribute('aria-invalid', String(!ok));
  $('.amt', el.closest('tr')).textContent = ok ? cash(amount(unitPrice(line.r), line.qty)) : '—';
  totals();
  remember();
});
main.addEventListener('focusin', (e) => {
  if (e.target.dataset.qty) e.target.select();
});
async function exportProject(p) {
  if (p === project) await flush();
  const file = await api(pathFor(p) + '/export?version=' + p.version);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = p.name.replace(/[\\/:*?"<>|]/g, '-') + ' - ' + p.region + '.xlsx';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
const handlers = {
  help,
  close: closeDialog,
  reload: route,
  create: () => projectForm(),
  'edit-details': async () => {
    await flush();
    projectForm(project);
  },
  'submit-project': submitProject,
  'view-project': (el) => (location.hash = '#view/' + el.dataset.id),
  'edit-project': (el) => (location.hash = '#project/' + el.dataset.id),
  'download-project': (el) => exportProject(feed.records.get(el.dataset.id)),
  'retry-projects': () => feed.load(),
  'reset-projects': () => feed.reset(),
  'delete-project': (el) => {
    const p = feed.records.get(el.dataset.id);
    modal(
      'Delete project?',
      `<p>Delete <strong>${esc(p.name)}</strong> and its ${p.item_count} saved items? This cannot be undone. The rate library will stay intact.</p>`,
      btn('close', 'Cancel') +
        btn(
          'confirm-delete',
          'Delete project',
          'trash-2',
          'danger',
          `data-id="${p.id}" data-version="${p.version}"`,
        ),
    );
  },
  'confirm-delete': async (el) => {
    await api(pathFor(el.dataset), { version: +el.dataset.version }, 'DELETE');
    closeDialog();
    toast('Project deleted.');
    await route();
  },
  'ask-reopen': () =>
    modal(
      'Discard unsaved changes?',
      '<p>This will reopen the most recently saved estimate.</p>',
      btn('close', 'Cancel') + btn('reopen', 'Discard changes', 'rotate-ccw', 'danger'),
    ),
  reopen: () => {
    if (!saving) {
      dirty = false;
      clearTimeout(saveTimer);
      return route();
    }
  },
  'save-now': flush,
  'ask-clear': () =>
    modal(
      'Clear estimate?',
      '<p>Remove every item from this project? The rate library will stay intact.</p>',
      btn('close', 'Cancel') + btn('clear', 'Clear estimate', 'trash-2', 'danger'),
    ),
  clear: () => {
    closeDialog();
    lines.clear();
    searchFeed.reset('');
    renderLines();
    remember();
  },
  export: () => exportProject(project),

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
    lines.delete(id);
    remember();
    if (searchFeed.records.has(id)) searchFeed.replace(searchFeed.records.get(id));
    const oldShown = shown;
    renderLines();
    if (shown < oldShown - 1) appendLines(oldShown - shown - 1);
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
