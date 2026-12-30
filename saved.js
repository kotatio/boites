'use strict';
// Vue Favoris (façon Raindrop), lecture plus tard, nettoyage des onglets rangés automatiquement.
// Partage les globales de dashboard.js et journal.js.

const ICON2 = {
  reader: '<svg viewBox="0 0 20 20"><path d="M3.5 5h5a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0-1.5-1.5h-5zM16.5 5h-5A1.5 1.5 0 0 0 10 6.5V16a1.5 1.5 0 0 1 1.5-1.5h5z"/></svg>',
  share: '<svg viewBox="0 0 20 20"><path d="M10 12.5V3.5M6.5 7 10 3.5 13.5 7M4.5 11v4a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-4"/></svg>',
  check: '<svg viewBox="0 0 20 20"><path d="m5 10.5 3.2 3L15 6.5"/></svg>',
  undo: '<svg viewBox="0 0 20 20"><path d="M7 6 4 9l3 3M4.5 9H12a3.5 3.5 0 0 1 0 7h-2"/></svg>',
  grid: '<svg viewBox="0 0 20 20"><rect x="3.5" y="3.5" width="5" height="5" rx="1.2"/><rect x="11.5" y="3.5" width="5" height="5" rx="1.2"/><rect x="3.5" y="11.5" width="5" height="5" rx="1.2"/><rect x="11.5" y="11.5" width="5" height="5" rx="1.2"/></svg>',
  list: '<svg viewBox="0 0 20 20"><path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01"/></svg>',
};

/* =========================================================================
   Favoris
   ========================================================================= */
let savedFilter = 'all';     // all | later | read
let savedBox = '';
let savedLayout = 'grid';
try { savedLayout = localStorage.getItem('boites-layout') || 'grid'; } catch {}

function collectItems() {
  const out = [];
  const visit = (boxes, path) => boxes.forEach((b) => {
    const p = path ? path + ' › ' + b.name : b.name;
    b.items.forEach((item) => out.push({ item, box: b, path: p }));
    visit(b.children, p);
  });
  visit(state.boxes, '');
  return out;
}
function boxAndKids(id) {
  const ids = new Set();
  const f = findBox(id);
  if (f) walk([f.box], (b) => ids.add(b.id));
  return ids;
}
function ago(t) {
  if (!t) return '';
  const d = Math.floor((startOfDay(Date.now()) - startOfDay(t)) / DAY);
  if (d <= 0) return "aujourd'hui";
  if (d === 1) return 'hier';
  if (d < 7) return `il y a ${d} jours`;
  return new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

function openReader(item) {
  const url = 'reader.html?url=' + encodeURIComponent(item.url);
  if (!HAS_CHROME) return window.open(url, '_blank');
  // la demande d'accès doit partir directement du clic
  Extract.requestAccess().then(() => chrome.tabs.create({ url: chrome.runtime.getURL(url) }));
}
function openItem(entry) {
  if (entry.item.later && !entry.item.readAt) openReader(entry.item);
  else openUrl(entry.item.url);
}
async function articleFor(item) {
  try {
    if (await Extract.hasAccess()) {
      const a = await Extract.fetchArticle(item.url);
      return { ...a, url: item.url, markdown: Extract.toMarkdown(a.content) };
    }
  } catch {}
  return { title: item.title, url: item.url };
}
function shareItem(btn, item) {
  Share.menu(btn, { title: item.title, url: item.url }, { onReader: () => openReader(item), getArticle: () => articleFor(item) });
}
function toggleRead(item) {
  item.readAt = item.readAt ? null : Date.now();
  if (!item.readAt) item.later = true;
  save();
  toast(item.readAt ? 'Marqué comme lu' : 'Remis dans « À lire »');
}
function removeEntry(entry) {
  entry.box.items = entry.box.items.filter((i) => i !== entry.item);
  save();
  toast('Retiré de « ' + entry.box.name + ' »');
}

function tools(entry) {
  const { item } = entry;
  const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };
  return [
    h('button', { class: 'icon-btn', title: 'Mode lecture', html: ICON2.reader, onclick: stop(() => openReader(item)) }),
    h('button', { class: 'icon-btn', title: 'Partager', html: ICON2.share, onclick: stop((e) => shareItem(e.currentTarget, item)) }),
    h('button', { class: 'icon-btn', title: item.readAt ? 'Marquer comme non lu' : 'Marquer comme lu', html: item.readAt ? ICON2.undo : ICON2.check, onclick: stop(() => toggleRead(item)) }),
    h('button', { class: 'icon-btn danger', title: 'Retirer', html: ICON.trash, onclick: stop(() => removeEntry(entry)) }),
  ];
}

function card(entry) {
  const { item, box, path } = entry;
  return h('article', {
    class: 'bm' + (item.readAt ? ' read' : ''),
    style: `--c: var(--${box.color || 'slate'})`,
    title: item.url,
    onclick: () => openItem(entry),
  },
    h('div', { class: 'bm-cover' }, item.cover ? h('img', { class: 'shot', src: item.cover, alt: '', loading: 'lazy' }) : h('div', { class: 'bm-ph' }, fav(item, false))),
    h('div', { class: 'bm-body' },
      h('div', { class: 'bm-title' }, item.title || item.url),
      h('div', { class: 'bm-meta' }, fav(item, false), h('span', null, [host(item.url), ago(item.addedAt)].filter(Boolean).join(' · '))),
      h('div', { class: 'bm-foot' },
        h('span', { class: 'bm-box' }, h('i', { style: `background: var(--${box.color || 'slate'})` }), h('span', { class: 'title' }, path)),
        item.later && !item.readAt ? h('span', { class: 'chip later' }, 'À lire') : null,
      ),
    ),
    h('div', { class: 'bm-tools' }, tools(entry)),
  );
}

function line(entry) {
  const { item, path } = entry;
  return h('div', { class: 'row', title: item.url, onclick: () => openItem(entry) },
    fav(item, false),
    h('div', { class: 'meta' }, h('span', { class: 'title' }, item.title || item.url), h('span', { class: 'host' }, [host(item.url), path, ago(item.addedAt)].filter(Boolean).join(' · '))),
    item.later && !item.readAt ? h('span', { class: 'chip later' }, 'À lire') : null,
    h('div', { class: 'actions', style: 'opacity:1' }, tools(entry)),
  );
}

function renderSaved(board) {
  const all = collectItems();
  const inBox = savedBox ? boxAndKids(savedBox) : null;
  const scoped = all.filter((e) => !inBox || inBox.has(e.box.id));
  const counts = {
    all: scoped.length,
    later: scoped.filter((e) => e.item.later && !e.item.readAt).length,
    read: scoped.filter((e) => e.item.readAt).length,
  };
  const list = scoped
    .filter((e) => savedFilter === 'all' || (savedFilter === 'later' ? e.item.later && !e.item.readAt : !!e.item.readAt))
    .filter((e) => matchText(e.item.title, e.item.url, e.path))
    .sort((a, b) => (b.item.addedAt || 0) - (a.item.addedAt || 0));

  const filterSeg = h('div', { class: 'seg' }, [['all', 'Tout'], ['later', 'À lire'], ['read', 'Lus']].map(([k, label]) =>
    h('button', { 'aria-selected': String(savedFilter === k), onclick: () => { savedFilter = k; render(); } }, `${label} ${counts[k] || ''}`.trim())));
  const select = h('select', { class: 'pick', 'aria-label': 'Boîte', onchange: (e) => { savedBox = e.target.value; render(); } },
    h('option', { value: '' }, 'Toutes les boîtes'),
    boxOptions().map((o) => h('option', { value: o.id, selected: o.id === savedBox }, o.label)));
  const layout = h('div', { class: 'seg' },
    h('button', { 'aria-selected': String(savedLayout === 'grid'), title: 'Grille', html: ICON2.grid, onclick: () => setLayout('grid') }),
    h('button', { 'aria-selected': String(savedLayout === 'list'), title: 'Liste', html: ICON2.list, onclick: () => setLayout('list') }));

  const body = list.length
    ? (savedLayout === 'grid' ? h('div', { class: 'bm-grid' }, list.map(card)) : h('div', { class: 'bm-list' }, list.map(line)))
    : h('div', { class: 'welcome' },
        h('div', { class: 'stack' }, h('span'), h('span'), h('span')),
        h('h2', null, savedFilter === 'later' ? 'Rien à lire pour l’instant' : 'Aucun favori ici'),
        h('p', null, 'Clic droit sur un lien ou une page, puis « Lire plus tard » ou « Ajouter aux favoris ». Raccourci : Alt+Shift+L sur la page en cours.'));

  board.replaceChildren(h('div', { class: 'saved' }, h('div', { class: 'saved-bar' }, filterSeg, select, h('span', { class: 'spacer' }), layout), body));
}
function setLayout(v) {
  savedLayout = v;
  try { localStorage.setItem('boites-layout', v); } catch {}
  render();
}

/* =========================================================================
   Nettoyage : onglets rangés automatiquement depuis longtemps
   ========================================================================= */
let showCleanup = new URLSearchParams(location.search).has('cleanup');
let cleanupLoading = false;
const verdicts = new Map(); // itemId -> { v: 'keep'|'archive'|'drop', box: '', why: '' }

function renderCleanup() {
  if (!showCleanup || view !== 'boxes') return null;
  const due = Shared.dueForCleanup(state);
  if (!due.length) { showCleanup = false; return null; }
  due.forEach((i) => { if (!verdicts.has(i.id)) verdicts.set(i.id, { v: 'archive', box: suggestBox(i) || '', why: '' }); });
  const opts = boxOptions().filter((o) => !['parked', 'archive'].includes(o.id));
  const n = (v) => due.filter((i) => verdicts.get(i.id).v === v).length;

  const rows = due.map((i) => {
    const vd = verdicts.get(i.id);
    const days = Math.floor((Date.now() - (i.lastAccessed || i.parkedAt || i.addedAt)) / DAY);
    const seg = h('div', { class: 'verdict' }, [['keep', 'Garder'], ['archive', 'Archiver'], ['drop', 'Jeter']].map(([k, label]) =>
      h('button', { 'data-v': k, class: vd.v === k ? 'on' : '', onclick: () => { vd.v = k; render(); } }, label)));
    const pick = vd.v === 'keep' ? h('select', { class: 'pick', onchange: (e) => { vd.box = e.target.value; } },
      h('option', { value: '' }, 'À lire'),
      opts.map((o) => h('option', { value: o.id, selected: o.id === vd.box }, o.label))) : null;
    return h('div', { class: 'row', title: i.url },
      fav(i, false),
      h('div', { class: 'meta' },
        h('span', { class: 'title' }, i.title || i.url),
        h('span', { class: 'why' }, [host(i.url), `pas ouvert depuis ${days} j`, vd.why].filter(Boolean).join(' · '))),
      pick, seg);
  });

  return h('section', { class: 'cleanup' },
    h('div', { class: 'cleanup-head' },
      h('div', null,
        h('h2', null, `Nettoyage : ${due.length} onglet${due.length > 1 ? 's' : ''} oublié${due.length > 1 ? 's' : ''}`),
        h('p', null, `Rangés automatiquement il y a plus de ${state.settings.cleanupDays} jours. ${n('keep')} à garder, ${n('archive')} à archiver, ${n('drop')} à jeter.`)),
      h('div', { class: 'gen' },
        aiReady() ? h('button', { class: 'ghost bordered', disabled: cleanupLoading ? true : null, onclick: () => aiCleanup(due) },
          cleanupLoading ? h('span', { class: 'spinner' }) : null, cleanupLoading ? 'Claude trie…' : 'Trier avec Claude') : null,
        h('button', { class: 'ghost', onclick: () => { showCleanup = false; render(); } }, 'Plus tard'),
        h('button', { class: 'primary', onclick: () => applyCleanup(due) }, 'Appliquer'))),
    h('div', { class: 'cleanup-list' }, rows));
}

const CLEAN_SYSTEM = `Tu aides un entrepreneur français à faire le ménage dans des onglets de navigateur qu'il n'a pas rouverts depuis plusieurs jours.
Pour chacun, décide :
- "garder" s'il semble lié à un projet en cours ou à une lecture de fond qu'il voudra reprendre ; indique alors la boîte la plus adaptée parmi celles fournies (ou null pour « À lire ») ;
- "archiver" s'il peut resservir un jour mais n'est plus d'actualité (documentation, article déjà lu, page de référence) ;
- "jeter" s'il n'a plus de valeur (recherche ponctuelle, page de connexion, résultat de recherche, onglet ouvert par erreur, contenu éphémère).
Dans le doute entre jeter et archiver, archive. Donne une raison courte en français (8 mots maximum).
Réponds uniquement avec un objet JSON, sans texte autour.`;

async function aiCleanup(due) {
  cleanupLoading = true;
  render();
  const lines = due.map((i) => `- id=${i.id} | ${(i.title || '').slice(0, 110)} | ${i.url.slice(0, 150)} | pas ouvert depuis ${Math.floor((Date.now() - (i.lastAccessed || i.parkedAt || i.addedAt)) / DAY)} jours`).join('\n');
  try {
    const text = await callClaude({
      system: CLEAN_SYSTEM,
      prompt: `Boîtes existantes :\n${boxCatalog()}\n\nOnglets à trier :\n${lines}\n\nFormat :\n{"tri": [{"id": "<id>", "verdict": "garder|archiver|jeter", "boite": "<id de boîte ou null>", "raison": "<courte>"}]}`,
      effort: 'low',
      maxTokens: 8000,
      demo: () => JSON.stringify({ tri: due.map((i, k) => ({ id: i.id, verdict: ['garder', 'archiver', 'jeter'][k % 3], boite: suggestBox(i) || null, raison: ['lié à un projet en cours', 'référence utile, plus urgente', 'recherche ponctuelle'][k % 3] })) }),
    });
    const data = parseJSON(text);
    const map = { garder: 'keep', archiver: 'archive', jeter: 'drop' };
    (data.tri || []).forEach((t) => {
      const vd = verdicts.get(String(t.id));
      if (!vd) return;
      vd.v = map[t.verdict] || vd.v;
      vd.box = t.boite && findBox(String(t.boite)) ? String(t.boite) : vd.box;
      vd.why = String(t.raison || '').slice(0, 80);
    });
    toast('Propositions de Claude prêtes, vérifie avant d’appliquer');
  } catch (e) {
    toast('Claude n’a pas pu trier : ' + e.message);
  }
  cleanupLoading = false;
  render();
}

async function applyCleanup(due) {
  const parked = Shared.findBox(state, 'parked');
  if (!parked) return;
  let kept = 0, archived = 0, dropped = 0;
  for (const i of due) {
    const vd = verdicts.get(i.id) || { v: 'archive' };
    parked.box.items = parked.box.items.filter((x) => x !== i);
    const { parkedAt, lastAccessed, ...clean } = i;
    if (vd.v === 'keep') {
      const target = (vd.box && Shared.findBox(state, vd.box)) ? Shared.findBox(state, vd.box).box : Shared.ensureSystemBox(state, 'later');
      if (target.id === 'later') { clean.later = true; clean.readAt = null; }
      if (!target.items.some((x) => norm(x.url) === norm(clean.url))) target.items.push(clean);
      kept++;
    } else if (vd.v === 'archive') {
      const arch = Shared.ensureSystemBox(state, 'archive');
      if (!arch.items.some((x) => norm(x.url) === norm(clean.url))) arch.items.push({ ...clean, archivedAt: Date.now() });
      archived++;
    } else dropped++;
    verdicts.delete(i.id);
  }
  showCleanup = false;
  await save();
  toast(`${kept} gardé${kept > 1 ? 's' : ''}, ${archived} archivé${archived > 1 ? 's' : ''}, ${dropped} jeté${dropped > 1 ? 's' : ''}`);
}

/* =========================================================================
   Barre latérale : nettoyage en attente, état de la sauvegarde
   ========================================================================= */
function renderSideExtras() {
  const n = Shared.dueForCleanup(state).length;
  const entry = $('#cleanup-entry');
  if (entry) { entry.hidden = !n; $('#cleanup-count').textContent = n || ''; }
  updateSyncStatus();
}

async function updateSyncStatus() {
  const el = $('#sync-status');
  if (!el) return;
  if (!HAS_CHROME) { el.textContent = 'Mode démo'; return; }
  if (!ghReady()) { el.textContent = 'Sauvegarde GitHub non branchée'; el.title = 'Réglages > GitHub'; return; }
  const meta = await Shared.syncMeta();
  if (meta.error) { el.textContent = 'Sauvegarde : ' + meta.error; el.title = ''; return; }
  el.textContent = meta.at ? 'Sauvegardé sur GitHub à ' + hhmm(meta.at) : 'Pas encore sauvegardé';
  el.title = secrets.ghRepo;
}

document.addEventListener('DOMContentLoaded', () => {
  $('#cleanup-entry').addEventListener('click', () => { showCleanup = true; setView('boxes'); });
  if (HAS_CHROME) {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.syncMeta) updateSyncStatus(); });
    // au chargement : récupère la dernière sauvegarde GitHub si elle est plus récente
    setTimeout(async () => {
      const r = await Shared.pullSync().catch(() => ({}));
      if (r.pulled) toast('Boîtes mises à jour depuis GitHub');
      updateSyncStatus();
    }, 800);
  }
});
