'use strict';

// Dans l'extension : API Chrome. Ouvert hors extension (test) : mode démo avec localStorage.
const HAS_CHROME = typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.tabs;
const INSTANCE = Math.random().toString(36).slice(2);
const COLORS = ['sage', 'sky', 'violet', 'rose', 'amber', 'teal', 'slate'];
const MIME = { tab: 'application/x-boites-tab', item: 'application/x-boites-item', box: 'application/x-boites-box' };

const ICON = {
  chev: '<svg viewBox="0 0 20 20"><path d="m5.5 8 4.5 4.5L14.5 8"/></svg>',
  plus: '<svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>',
  open: '<svg viewBox="0 0 20 20"><path d="M11.5 4.5h4v4M15.5 4.5 9 11M14 11.5v3a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3"/></svg>',
  rename: '<svg viewBox="0 0 20 20"><path d="M4.5 15.5h3l7.5-7.5-3-3-7.5 7.5z"/></svg>',
  trash: '<svg viewBox="0 0 20 20"><path d="M5 6.5h10M8.5 6.5V5h3v1.5M6.5 6.5l.6 8.5h5.8l.6-8.5"/></svg>',
  x: '<svg viewBox="0 0 20 20"><path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/></svg>',
};

let state = { boxes: [], notes: [], settings: { closeOnStore: false, trackActivity: true } };
let view = 'boxes'; // 'boxes' | 'journal'
let openTabs = [];
let query = '';

const $ = (s) => document.querySelector(s);

/* ---------------- Stockage ---------------- */
const store = {
  async get() {
    if (HAS_CHROME) return (await chrome.storage.local.get('state')).state || null;
    try { return JSON.parse(localStorage.getItem('boites-state')); } catch { return null; }
  },
  async set(s) {
    if (HAS_CHROME) return chrome.storage.local.set({ state: s });
    try { localStorage.setItem('boites-state', JSON.stringify(s)); } catch {}
  },
};

async function save() {
  state._writer = INSTANCE;
  state._at = Date.now();
  await store.set(state);
  render();
}

/* ---------------- Utilitaires ---------------- */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const uid = () => Math.random().toString(36).slice(2, 10);

function norm(u) {
  try { const x = new URL(u); x.hash = ''; return x.toString().replace(/\/$/, ''); } catch { return u; }
}
function host(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function walk(boxes, fn, parent = null) {
  for (const b of boxes) { fn(b, parent); walk(b.children, fn, b); }
}
function findBox(id) {
  let r = null;
  walk(state.boxes, (b, p) => { if (b.id === id) r = { box: b, parent: p }; });
  return r;
}
function detachBox(id) {
  const f = findBox(id);
  if (!f) return null;
  const arr = f.parent ? f.parent.children : state.boxes;
  arr.splice(arr.indexOf(f.box), 1);
  return f.box;
}
function contains(ancestor, id) {
  let hit = false;
  walk(ancestor.children, (b) => { if (b.id === id) hit = true; });
  return hit;
}
function countItems(box) {
  return box.items.length + box.children.reduce((n, c) => n + countItems(c), 0);
}
function storedSet() {
  const s = new Set();
  walk(state.boxes, (b) => b.items.forEach((i) => s.add(norm(i.url))));
  return s;
}
function openMap() {
  const m = new Map();
  for (const t of openTabs) m.set(norm(t.url), t);
  return m;
}

function faviconSrc(o, preferTab) {
  if (preferTab && o.favIconUrl && /^(https?|data):/.test(o.favIconUrl)) return o.favIconUrl;
  if (HAS_CHROME) return chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(o.url) + '&size=32';
  return o.favIconUrl || '';
}
function fav(o, preferTab) {
  const letter = (host(o.url)[0] || '•').toUpperCase();
  const wrap = h('span', { class: 'fav' });
  const src = faviconSrc(o, preferTab);
  if (src) {
    const img = h('img', { src, alt: '', loading: 'lazy', draggable: 'false' });
    img.addEventListener('error', () => { wrap.classList.add('letter'); wrap.textContent = letter; });
    wrap.append(img);
  } else {
    wrap.classList.add('letter');
    wrap.textContent = letter;
  }
  return wrap;
}

let toastTimer;
function toast(msg) {
  let el = $('.toast');
  if (!el) { el = h('div', { class: 'toast', role: 'status' }); document.body.append(el); }
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------------- Onglets ---------------- */
async function refreshTabs() {
  if (HAS_CHROME) {
    const self = chrome.runtime.getURL('');
    const tabs = await chrome.tabs.query({});
    openTabs = tabs
      .filter((t) => t.url && !t.url.startsWith(self))
      .sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  } else {
    openTabs = DEMO_TABS;
  }
  render();
}

let refreshTimer;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshTabs, 150);
}

async function focusTab(t) {
  if (!HAS_CHROME) return toast('Mode démo : ' + t.title);
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
}

async function openUrl(url) {
  const t = openMap().get(norm(url));
  if (t) return focusTab(t);
  if (!HAS_CHROME) return toast('Mode démo : ouverture de ' + host(url));
  await chrome.tabs.create({ url, active: true });
}

/* ---------------- Actions ---------------- */
function addItem(boxId, data) {
  const f = findBox(boxId);
  if (!f || !data.url) return false;
  if (f.box.items.some((i) => norm(i.url) === norm(data.url))) {
    toast('Déjà dans « ' + f.box.name + ' »');
    return false;
  }
  f.box.items.push({ id: uid(), url: data.url, title: data.title || data.url, favIconUrl: data.favIconUrl || '', addedAt: Date.now() });
  return true;
}

function newBox(parentId) {
  const box = { id: uid(), name: parentId ? 'Sous-boîte' : 'Nouvelle boîte', color: COLORS[Math.floor(Math.random() * COLORS.length)], collapsed: false, items: [], children: [] };
  if (parentId) {
    const p = findBox(parentId).box;
    p.collapsed = false;
    p.children.push(box);
  } else {
    state.boxes.unshift(box);
  }
  save().then(() => {
    const el = document.querySelector(`[data-id="${box.id}"] .name`);
    if (el) startRename(el, box);
  });
}

function startRename(el, box) {
  const before = box.name;
  el.contentEditable = 'true';
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    el.contentEditable = 'false';
    const v = el.textContent.trim();
    box.name = keep && v ? v : before;
    save();
  };
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    e.stopPropagation();
  });
  el.addEventListener('blur', () => finish(true), { once: true });
}

async function openAll(box) {
  const urls = [];
  walk([box], (b) => b.items.forEach((i) => urls.push(i.url)));
  if (!urls.length) return;
  if (urls.length > 12 && !confirm(`Ouvrir ${urls.length} onglets ?`)) return;
  const open = openMap();
  for (const u of urls) {
    if (open.has(norm(u))) continue;
    if (HAS_CHROME) await chrome.tabs.create({ url: u, active: false });
  }
  toast(HAS_CHROME ? `${urls.length} onglet(s) ouverts` : 'Mode démo');
}

function deleteBox(box) {
  const n = countItems(box);
  const msg = n ? `Supprimer « ${box.name} » et ses ${n} lien(s) ? Les onglets ouverts ne sont pas touchés.` : `Supprimer « ${box.name} » ?`;
  if (!confirm(msg)) return;
  detachBox(box.id);
  save();
}

/* ---------------- Glisser-déposer ---------------- */
function setDrag(e, kind, data, url) {
  e.dataTransfer.setData(MIME[kind], JSON.stringify(data));
  if (url) {
    e.dataTransfer.setData('text/uri-list', url);
    e.dataTransfer.setData('text/plain', url);
  }
  e.dataTransfer.effectAllowed = 'copyMove';
}

function acceptsBoxDrop(e) {
  const t = e.dataTransfer.types;
  return t.includes(MIME.tab) || t.includes(MIME.item) || t.includes(MIME.box) || t.includes('text/uri-list');
}

function clearOver() {
  document.querySelectorAll('.over').forEach((x) => x.classList.remove('over'));
  $('#board').classList.remove('over-root');
}

function attachDrop(el, boxId) {
  el.addEventListener('dragover', (e) => {
    if (!acceptsBoxDrop(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!el.classList.contains('over')) { clearOver(); el.classList.add('over'); }
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes(MIME.tab) ? 'copy' : 'move';
  });
  el.addEventListener('dragleave', (e) => {
    if (!el.contains(e.relatedTarget)) el.classList.remove('over');
  });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearOver();
    handleDrop(e, boxId);
  });
}

async function handleDrop(e, boxId) {
  const dt = e.dataTransfer;
  const target = findBox(boxId);
  if (!target) return;

  if (dt.types.includes(MIME.box)) {
    const { boxId: id } = JSON.parse(dt.getData(MIME.box));
    const src = findBox(id);
    if (!src || id === boxId || contains(src.box, boxId)) return;
    detachBox(id);
    target.box.children.push(src.box);
    target.box.collapsed = false;
    toast(`« ${src.box.name} » rangée dans « ${target.box.name} »`);
    return save();
  }

  if (dt.types.includes(MIME.item)) {
    const { fromBox, itemId } = JSON.parse(dt.getData(MIME.item));
    if (fromBox === boxId) return;
    const from = findBox(fromBox);
    const item = from && from.box.items.find((i) => i.id === itemId);
    if (!item) return;
    if (target.box.items.some((i) => norm(i.url) === norm(item.url))) {
      from.box.items = from.box.items.filter((i) => i !== item);
    } else {
      from.box.items = from.box.items.filter((i) => i !== item);
      target.box.items.push(item);
    }
    return save();
  }

  if (dt.types.includes(MIME.tab)) {
    const tab = JSON.parse(dt.getData(MIME.tab));
    if (addItem(boxId, tab)) {
      await save();
      if (state.settings.closeOnStore && HAS_CHROME) {
        try { await chrome.tabs.remove(tab.tabId); } catch {}
        toast(`Rangé et fermé dans « ${target.box.name} »`);
      } else {
        toast(`Rangé dans « ${target.box.name} »`);
      }
    }
    return;
  }

  // Lien glissé depuis ailleurs (barre latérale de Dia, autre page…)
  const raw = dt.getData('text/uri-list') || dt.getData('text/plain') || '';
  const url = raw.split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\//.test(l));
  if (url) {
    const tab = openMap().get(norm(url));
    if (addItem(boxId, { url, title: tab ? tab.title : host(url), favIconUrl: tab ? tab.favIconUrl : '' })) {
      await save();
      toast(`Rangé dans « ${target.box.name} »`);
    }
  }
}

function setupRootDrop() {
  const board = $('#board');
  board.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes(MIME.box)) return;
    e.preventDefault();
    clearOver();
    board.classList.add('over-root');
  });
  board.addEventListener('dragleave', (e) => {
    if (!board.contains(e.relatedTarget)) board.classList.remove('over-root');
  });
  board.addEventListener('drop', (e) => {
    clearOver();
    if (!e.dataTransfer.types.includes(MIME.box)) return;
    e.preventDefault();
    const { boxId } = JSON.parse(e.dataTransfer.getData(MIME.box));
    const f = findBox(boxId);
    if (!f || !f.parent) return;
    detachBox(boxId);
    state.boxes.push(f.box);
    save();
  });
}

/* ---------------- Rendu ---------------- */
function matchText(...parts) {
  return !query || parts.join(' ').toLowerCase().includes(query);
}
function boxVisible(box) {
  return !query || matchText(box.name) || box.items.some((i) => matchText(i.title, i.url)) || box.children.some(boxVisible);
}

function renderItem(item, box, open) {
  const isOpen = open.has(norm(item.url));
  const row = h('div', {
    class: 'row item',
    draggable: 'true',
    title: item.url,
    onclick: () => openUrl(item.url),
    ondragstart: (e) => { e.stopPropagation(); setDrag(e, 'item', { fromBox: box.id, itemId: item.id }, item.url); row.classList.add('dragging'); },
    ondragend: () => row.classList.remove('dragging'),
  },
    fav(item, false),
    h('div', { class: 'meta' }, h('span', { class: 'title' }, item.title || item.url), h('span', { class: 'host' }, host(item.url))),
    isOpen ? h('span', { class: 'chip open', title: 'Cet onglet est ouvert : un clic t’y emmène' }, 'ouvert') : null,
    h('button', {
      class: 'x', title: 'Retirer de la boîte', html: ICON.x,
      onclick: (e) => { e.stopPropagation(); box.items = box.items.filter((x) => x !== item); save(); },
    }),
  );
  return row;
}

function renderBox(box, depth, open) {
  const nameMatch = query && matchText(box.name);
  const items = nameMatch ? box.items : box.items.filter((i) => matchText(i.title, i.url));
  const kids = box.children.filter(boxVisible);
  const collapsed = box.collapsed && !query;
  const total = countItems(box);

  const name = h('span', { class: 'name', title: 'Double-clic pour renommer' }, box.name);
  name.addEventListener('dblclick', (e) => { e.stopPropagation(); startRename(name, box); });

  const el = h('section', { class: `box${depth ? ' sub' : ''}${collapsed ? ' collapsed' : ''}${box.system ? ' system' : ''}`, 'data-color': box.color, 'data-id': box.id });
  const head = h('header', {
    class: 'box-head',
    draggable: 'true',
    ondragstart: (e) => {
      if (name.isContentEditable) return e.preventDefault();
      e.stopPropagation();
      setDrag(e, 'box', { boxId: box.id });
      el.classList.add('dragging');
    },
    ondragend: () => { el.classList.remove('dragging'); clearOver(); },
  },
    h('button', { class: 'icon-btn chev', title: collapsed ? 'Déplier' : 'Replier', html: ICON.chev, onclick: () => { box.collapsed = !box.collapsed; save(); } }),
    h('button', { class: 'dot', title: 'Changer la couleur', 'aria-label': 'Changer la couleur', onclick: () => { box.color = COLORS[(COLORS.indexOf(box.color) + 1) % COLORS.length]; save(); } }),
    name,
    total ? h('span', { class: 'count' }, total) : null,
    h('div', { class: 'actions' },
      h('button', { class: 'icon-btn', title: 'Ajouter une sous-boîte', html: ICON.plus, onclick: () => newBox(box.id) }),
      h('button', { class: 'icon-btn', title: 'Ouvrir tous les liens', html: ICON.open, onclick: () => openAll(box) }),
      h('button', { class: 'icon-btn', title: 'Renommer', html: ICON.rename, onclick: () => startRename(name, box) }),
      h('button', { class: 'icon-btn danger', title: 'Supprimer la boîte', html: ICON.trash, onclick: () => deleteBox(box) }),
    ),
  );
  el.append(head);

  if (!collapsed) {
    const body = h('div', { class: 'box-body' },
      items.map((i) => renderItem(i, box, open)),
      kids.map((k) => renderBox(k, depth + 1, open)),
      !items.length && !kids.length ? h('div', { class: 'empty' }, query ? 'Rien ici pour cette recherche' : 'Glisse un onglet ici') : null,
    );
    el.append(body);
  }
  attachDrop(el, box.id);
  return el;
}

/* ---------------- Rangement automatique ---------------- */
// Pour chaque onglet pas encore rangé, on propose la boîte la plus probable :
// mots du nom de la boîte retrouvés dans le titre ou l'adresse (+3 par mot),
// et liens du même site déjà rangés dans la boîte (+1 par lien).
let autoMode = false;
let autoLoading = false;
let autoPicks = new Map(); // tabId -> boxId | 'new:<n>' | '' (ne pas ranger)
let autoNew = new Map();   // 'new:<n>' -> { name, parentId } : boîtes proposées par Claude

const STOP = new Set(['the', 'les', 'des', 'une', 'and', 'pour', 'avec', 'dans', 'sur', 'www', 'com', 'http', 'https', 'html', 'boite', 'sous']);
function tokens(s) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
}

function suggestBox(tab) {
  const th = host(tab.url);
  const words = new Set(tokens(tab.title + ' ' + tab.url));
  let best = null;
  let bestScore = 0;
  walk(state.boxes, (b) => {
    let score = 0;
    for (const w of tokens(b.name)) if (words.has(w)) score += 3;
    score += b.items.filter((i) => host(i.url) === th).length;
    // à égalité, la sous-boîte (plus précise) l'emporte sur sa parente
    if (score > 0 && score >= bestScore) { best = b; bestScore = score; }
  });
  return best ? best.id : '';
}

function boxOptions() {
  const out = [];
  const visit = (boxes, prefix) => boxes.forEach((b) => {
    const label = prefix ? prefix + ' › ' + b.name : b.name;
    out.push({ id: b.id, label });
    visit(b.children, label);
  });
  visit(state.boxes, '');
  return out;
}

function pendingTabs() {
  const stored = storedSet();
  return openTabs.filter((t) => /^https?:/.test(t.url) && !stored.has(norm(t.url)));
}

async function startAuto() {
  if (!state.boxes.length) return toast('Crée d’abord une boîte');
  const tabs = pendingTabs();
  if (!tabs.length) return toast('Tous tes onglets sont déjà rangés');
  autoNew = new Map();
  autoMode = true;
  if (typeof aiReady === 'function' && aiReady()) {
    autoLoading = true;
    autoPicks = new Map(tabs.map((t) => [t.id, '']));
    render();
    try {
      const res = await aiSuggest(tabs);
      autoNew = res.newBoxes;
      autoPicks = res.picks;
    } catch (e) {
      toast('Claude n’a pas répondu (' + e.message + '). J’utilise les règles simples.');
      autoPicks = new Map(tabs.map((t) => [t.id, suggestBox(t)]));
    }
    autoLoading = false;
    if (autoMode) render();
    return;
  }
  autoPicks = new Map(tabs.map((t) => [t.id, suggestBox(t)]));
  render();
}

function stopAuto() {
  autoMode = false;
  autoLoading = false;
  autoPicks.clear();
  render();
}

async function applyAuto() {
  const toClose = [];
  const created = new Map();
  let n = 0;
  for (const t of openTabs) {
    let boxId = autoPicks.get(t.id);
    if (!boxId) continue;
    if (boxId.startsWith('new:')) {
      if (!created.has(boxId)) {
        const spec = autoNew.get(boxId);
        const parent = spec.parentId && findBox(spec.parentId);
        const box = { id: uid(), name: spec.name, color: COLORS[Math.floor(Math.random() * COLORS.length)], collapsed: false, items: [], children: [] };
        if (parent) parent.box.children.push(box); else state.boxes.push(box);
        created.set(boxId, box.id);
      }
      boxId = created.get(boxId);
    }
    if (addItem(boxId, { url: t.url, title: t.title, favIconUrl: t.favIconUrl })) { n++; toClose.push(t.id); }
  }
  autoMode = false;
  autoPicks.clear();
  await save();
  if (state.settings.closeOnStore && HAS_CHROME && toClose.length) {
    try { await chrome.tabs.remove(toClose); } catch {}
  }
  toast(n ? `${n} onglet(s) rangé(s)${state.settings.closeOnStore && HAS_CHROME ? ' et fermé(s)' : ''}` : 'Rien n’a été rangé');
}

function renderAuto() {
  if (autoLoading) {
    $('#tabs').replaceChildren(h('div', { class: 'auto-head' },
      h('p', { class: 'thinking' }, h('span', { class: 'spinner' }), 'Claude lit tes onglets et cherche la bonne boîte…'),
      h('div', { class: 'auto-actions' }, h('button', { class: 'ghost', onclick: stopAuto }, 'Annuler')),
    ), ...openTabs.filter((t) => autoPicks.has(t.id)).map((t) => h('div', { class: 'row suggest skeleton' }, fav(t, true), h('div', { class: 'meta' }, h('span', { class: 'title' }, t.title || t.url), h('span', { class: 'host' }, host(t.url))))));
    return;
  }
  const opts = boxOptions();
  const nameOf = (id) => { const f = id && findBox(id); return f ? f.box.name : ''; };
  for (const [key, spec] of autoNew) opts.push({ id: key, label: '+ Nouvelle : ' + spec.name + (spec.parentId ? ' (dans ' + nameOf(spec.parentId) + ')' : '') });
  const tabs = openTabs.filter((t) => autoPicks.has(t.id));
  const row = (t) => {
    const pick = autoPicks.get(t.id) || '';
    const sel = h('select', { 'aria-label': 'Boîte pour ' + (t.title || t.url) },
      h('option', { value: '' }, 'Ne pas ranger'),
      opts.map((o) => h('option', { value: o.id, selected: o.id === pick }, o.label)),
    );
    const el = h('div', { class: 'row suggest' + (pick ? '' : ' skip'), title: t.url },
      fav(t, true),
      h('div', { class: 'meta' }, h('span', { class: 'title' }, t.title || t.url), h('span', { class: 'host' }, host(t.url))),
      sel,
    );
    sel.addEventListener('change', () => { autoPicks.set(t.id, sel.value); el.classList.toggle('skip', !sel.value); updateCount(); });
    return el;
  };
  const withPick = tabs.filter((t) => autoPicks.get(t.id));
  const without = tabs.filter((t) => !autoPicks.get(t.id));
  const validate = h('button', { class: 'primary', onclick: applyAuto });
  const updateCount = () => {
    const n = [...autoPicks.values()].filter(Boolean).length;
    validate.textContent = n ? `Ranger ${n} onglet${n > 1 ? 's' : ''}` : 'Rien à ranger';
    validate.disabled = !n;
  };
  updateCount();
  $('#tabs').replaceChildren(...[
    h('div', { class: 'auto-head' },
      h('p', null, (autoNew.size || aiReady()) ? 'Propositions de Claude. Change une boîte si besoin, puis valide.' : 'Vérifie mes propositions, change une boîte si besoin, puis valide.'),
      h('div', { class: 'auto-actions' }, validate, h('button', { class: 'ghost', onclick: stopAuto }, 'Annuler')),
    ),
    withPick.map(row),
    without.length ? h('div', { class: 'auto-sep' }, 'Sans proposition') : [],
    without.map(row),
  ].flat());
}

function renderTabs() {
  $('#auto').hidden = autoMode;
  $('.hint').hidden = autoMode;
  if (autoMode) {
    // les onglets fermés entre-temps disparaissent de la liste
    for (const id of [...autoPicks.keys()]) if (!openTabs.some((t) => t.id === id)) autoPicks.delete(id);
    $('#tab-count').textContent = openTabs.length || '';
    return renderAuto();
  }
  const stored = storedSet();
  const tabs = openTabs.filter((t) => matchText(t.title, t.url));
  $('#tab-count').textContent = openTabs.length || '';
  $('#tabs').replaceChildren(...tabs.map((t) => {
    const row = h('div', {
      class: 'row tab' + (t.active ? ' active' : ''),
      draggable: 'true',
      title: t.url,
      onclick: () => focusTab(t),
      ondragstart: (e) => { setDrag(e, 'tab', { tabId: t.id, url: t.url, title: t.title, favIconUrl: t.favIconUrl }, t.url); row.classList.add('dragging'); },
      ondragend: () => { row.classList.remove('dragging'); clearOver(); },
    },
      fav(t, true),
      h('div', { class: 'meta' }, h('span', { class: 'title' }, t.title || t.url), h('span', { class: 'host' }, host(t.url))),
      stored.has(norm(t.url)) ? h('span', { class: 'chip stored', title: 'Déjà dans une boîte' }, 'rangé') : null,
    );
    return row;
  }));
}

function renderBoard() {
  const board = $('#board');
  board.classList.toggle('journal-mode', view === 'journal');
  board.classList.toggle('flow-mode', view === 'saved');
  if (view === 'journal') return renderJournal(board);
  if (view === 'saved') return renderSaved(board);
  const open = openMap();
  if (!state.boxes.length) {
    board.replaceChildren(h('div', { class: 'welcome' },
      h('div', { class: 'stack' }, h('span'), h('span'), h('span')),
      h('h2', null, 'Range tes onglets dans des boîtes'),
      h('p', null, 'Une boîte par projet, des sous-boîtes dedans. Glisse les onglets de gauche, tout reste sur ton Mac.'),
      h('button', { class: 'primary', html: ICON.plus + 'Créer ma première boîte', onclick: () => newBox() }),
    ));
    return;
  }
  const boxes = state.boxes.filter(boxVisible);
  const cleanup = typeof renderCleanup === 'function' ? renderCleanup() : null;
  board.replaceChildren(...(cleanup ? [cleanup] : []), ...(boxes.length ? boxes.map((b) => renderBox(b, 0, open)) : [h('p', { class: 'no-result' }, 'Aucun résultat pour « ' + query + ' »')]));
}

function render() {
  renderTabs();
  renderBoard();
  if (typeof renderSideExtras === 'function') renderSideExtras();
  $('#close-on-store').checked = !!state.settings.closeOnStore;
}

/* ---------------- Export / import ---------------- */
function exportState() {
  const data = JSON.stringify({ app: 'boites', version: 2, exportedAt: new Date().toISOString(), boxes: state.boxes, notes: state.notes }, null, 2);
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: `boites-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  toast('Sauvegarde téléchargée');
}

function validBoxes(list) {
  return Array.isArray(list) && list.every((b) => b && typeof b.name === 'string' && Array.isArray(b.items) && Array.isArray(b.children) && validBoxes(b.children));
}

async function importState(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!validBoxes(data.boxes)) throw new Error();
    if (!confirm('Remplacer tes boîtes actuelles par celles du fichier ?')) return;
    state.boxes = data.boxes;
    if (Array.isArray(data.notes)) state.notes = data.notes;
    await save();
    toast('Boîtes restaurées');
  } catch {
    toast('Ce fichier n’est pas une sauvegarde de Boîtes');
  }
}

/* ---------------- Démarrage ---------------- */
async function init() {
  const saved = await store.get();
  if (saved && Array.isArray(saved.boxes)) state = Shared.normalize(saved);
  else if (!HAS_CHROME) state = Shared.normalize(DEMO_STATE());
  else state = Shared.normalize(null);
  Share.setNotifier(toast);

  $('#new-box').addEventListener('click', () => newBox());
  $('#auto').addEventListener('click', startAuto);
  $('#export').addEventListener('click', exportState);
  $('#import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => { if (e.target.files[0]) importState(e.target.files[0]); e.target.value = ''; });
  $('#close-on-store').addEventListener('change', (e) => { state.settings.closeOnStore = e.target.checked; save(); });

  const search = $('#search');
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); render(); });
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { search.value = ''; query = ''; render(); search.blur(); } });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); search.focus(); }
  });

  setupRootDrop();

  if (HAS_CHROME) {
    chrome.tabs.onCreated.addListener(scheduleRefresh);
    chrome.tabs.onRemoved.addListener(scheduleRefresh);
    chrome.tabs.onUpdated.addListener(scheduleRefresh);
    chrome.tabs.onActivated.addListener(scheduleRefresh);
    chrome.tabs.onMoved.addListener(scheduleRefresh);
    chrome.storage.onChanged.addListener((changes, area) => {
      const next = area === 'local' && changes.state && changes.state.newValue;
      if (next && next._writer !== INSTANCE) { state = Shared.normalize(next); render(); }
    });
  }
  await refreshTabs();
}

/* ---------------- Données de démo (hors extension uniquement) ---------------- */
const DEMO_TABS = [
  { id: 1, windowId: 1, index: 0, active: true, title: 'Analyse demandée - Claude', url: 'https://claude.ai/chat/1' },
  { id: 2, windowId: 1, index: 1, title: 'Gmail - Boîte de réception', url: 'https://mail.google.com/mail/u/0/' },
  { id: 3, windowId: 1, index: 2, title: 'The Super Assistant - Accueil', url: 'https://thesuperassistant.app/' },
  { id: 4, windowId: 1, index: 3, title: 'Paul Graham evaluates YC startups', url: 'https://www.youtube.com/watch?v=abc' },
  { id: 5, windowId: 1, index: 4, title: 'Ta base d’hôtels, Madame Hôtels', url: 'https://notion.so/base-hotels' },
  { id: 6, windowId: 1, index: 5, title: 'Les audits d’INSA France & Monaco', url: 'https://notion.so/audits-insa' },
  { id: 7, windowId: 1, index: 6, title: 'Gartner prévoit que plus de 40 % des projets…', url: 'https://www.gartner.com/en/newsroom' },
  { id: 8, windowId: 1, index: 7, title: 'LinkedIn', url: 'https://www.linkedin.com/feed/' },
  { id: 9, windowId: 1, index: 8, title: 'Vidéo avec Higgsfield', url: 'https://higgsfield.ai/create' },
];
function DEMO_STATE() {
  const it = (title, url) => ({ id: uid(), title, url, favIconUrl: '' });
  return {
    settings: { closeOnStore: false, trackActivity: true },
    notes: [],
    boxes: [
      { id: uid(), name: 'The Super Assistant', color: 'sage', collapsed: false, items: [it('The Super Assistant - Accueil', 'https://thesuperassistant.app/')], children: [
        { id: uid(), name: 'Demo Day', color: 'amber', collapsed: false, items: [it('Questions onboarding pertinentes', 'https://notion.so/onboarding'), it('Demo Day · The Super Assistant', 'https://notion.so/demo-day')], children: [] },
        { id: uid(), name: 'Admin holding', color: 'slate', collapsed: false, items: [it('Compte rendu stratégique', 'https://docs.google.com/document/d/cr')], children: [] },
      ] },
      { id: uid(), name: 'Humee', color: 'violet', collapsed: false, items: [], children: [
        { id: uid(), name: 'Hôtels', color: 'rose', collapsed: false, items: [it('Ta base d’hôtels, Madame Hôtels', 'https://notion.so/base-hotels'), it('Les audits d’INSA France & Monaco', 'https://notion.so/audits-insa')], children: [] },
      ] },
      { id: uid(), name: 'LinkedIn & IA', color: 'sky', collapsed: false, items: [it('Gartner prévoit que plus de 40 % des projets…', 'https://www.gartner.com/en/newsroom'), it('LinkedIn', 'https://www.linkedin.com/feed/')], children: [] },
      { id: uid(), name: 'Vidéo', color: 'teal', collapsed: false, items: [], children: [] },
      { id: 'later', name: 'À lire', color: 'violet', system: true, collapsed: false, children: [], items: [
        { ...it('Why AI agents need a memory layer', 'https://www.anthropic.com/research'), later: true, addedAt: Date.now() - 3600000 },
        { ...it('Le futur du travail hôtelier', 'https://www.lemonde.fr/economie/'), later: true, addedAt: Date.now() - 86400000 },
        { ...it('How Stripe builds internal tools', 'https://stripe.com/blog'), later: true, readAt: Date.now() - 7200000, addedAt: Date.now() - 3 * 86400000 },
      ] },
      { id: 'parked', name: 'Rangés automatiquement', color: 'amber', system: true, collapsed: true, children: [], items: [
        { ...it('Recherche Google : tarif chambre Nice', 'https://www.google.com/search?q=tarif'), parkedAt: Date.now() - 9 * 86400000, lastAccessed: Date.now() - 12 * 86400000 },
        { ...it('Docs Hermes : adapters', 'https://hermes.example.com/docs/adapters'), parkedAt: Date.now() - 8 * 86400000, lastAccessed: Date.now() - 11 * 86400000 },
        { ...it('Connexion - Qonto', 'https://app.qonto.com/login'), parkedAt: Date.now() - 10 * 86400000, lastAccessed: Date.now() - 13 * 86400000 },
      ] },
    ],
  };
}

document.addEventListener('DOMContentLoaded', init);
