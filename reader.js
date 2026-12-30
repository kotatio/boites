'use strict';
const HAS_CHROME = typeof chrome !== 'undefined' && !!chrome.storage;
const params = new URLSearchParams(location.search);
const url = params.get('url') || '';
const main = document.getElementById('main');
let article = null;

function toast(msg) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2400);
}
Share.setNotifier(toast);

/* ---------- préférences de lecture ---------- */
let prefs = { size: 19, font: 'serif' };
try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem('boites-reader') || '{}') }; } catch {}
function applyPrefs() {
  main.style.setProperty('--size', prefs.size + 'px');
  const body = main.querySelector('.rbody');
  if (body) body.className = 'rbody ' + prefs.font;
  document.getElementById('f-serif').setAttribute('aria-selected', String(prefs.font === 'serif'));
  document.getElementById('f-sans').setAttribute('aria-selected', String(prefs.font === 'sans'));
  try { localStorage.setItem('boites-reader', JSON.stringify(prefs)); } catch {}
}
document.getElementById('smaller').onclick = () => { prefs.size = Math.max(15, prefs.size - 1); applyPrefs(); };
document.getElementById('bigger').onclick = () => { prefs.size = Math.min(26, prefs.size + 1); applyPrefs(); };
document.getElementById('f-serif').onclick = () => { prefs.font = 'serif'; applyPrefs(); };
document.getElementById('f-sans').onclick = () => { prefs.font = 'sans'; applyPrefs(); };

/* ---------- état de l'élément dans les boîtes ---------- */
async function findSaved() {
  if (!HAS_CHROME) return null;
  const state = await Shared.getState();
  let hit = null;
  Shared.walk(state.boxes, (b) => b.items.forEach((i) => { if (!hit && Shared.norm(i.url) === Shared.norm(url)) hit = { state, item: i }; }));
  return hit;
}
async function markRead(on = true) {
  const f = await findSaved();
  if (!f) return;
  f.item.readAt = on ? Date.now() : null;
  await Shared.setState(f.state, 'reader');
  updateButtons();
}
async function updateButtons() {
  const f = await findSaved();
  const mark = document.getElementById('mark');
  document.getElementById('later').hidden = !!f || !HAS_CHROME;
  mark.hidden = !f;
  mark.textContent = f && f.item.readAt ? 'Marquer comme non lu' : 'Marquer comme lu';
  mark.onclick = () => markRead(!(f && f.item.readAt)).then(() => toast(f && f.item.readAt ? 'Remis dans « À lire »' : 'Marqué comme lu'));
}
document.getElementById('later').onclick = async () => {
  const state = await Shared.getState();
  const box = Shared.ensureSystemBox(state, 'later');
  Shared.addItem(box, { url, title: article ? article.title : url }, { later: true, readAt: null });
  await Shared.setState(state, 'reader');
  toast('Ajouté à « À lire »');
  updateButtons();
};

function articleForShare() {
  return {
    title: article ? article.title : url,
    url,
    site: article && article.site,
    byline: article && article.byline,
    excerpt: article && article.excerpt,
    markdown: article ? Extract.toMarkdown(article.content) : '',
  };
}
document.getElementById('share').onclick = (e) => {
  e.stopPropagation();
  const a = articleForShare();
  Share.menu(e.currentTarget, a, { getArticle: async () => a });
};
document.getElementById('original').href = url;

/* ---------- affichage ---------- */
function el(tag, cls, text) { const x = document.createElement(tag); if (cls) x.className = cls; if (text) x.textContent = text; return x; }

function showState(msg, button) {
  const box = el('div', 'rstate');
  box.append(el('p', null, msg));
  if (button) box.append(button);
  const orig = el('a', 'ghost', 'Ouvrir la page originale');
  orig.href = url; orig.target = '_blank'; orig.rel = 'noopener';
  box.append(orig);
  main.replaceChildren(box);
}

function render(a) {
  document.title = a.title;
  const head = el('div', 'rsite');
  const ic = el('img'); ic.alt = '';
  ic.src = HAS_CHROME ? chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32' : '';
  ic.onerror = () => ic.remove();
  head.append(ic, document.createTextNode(a.site));
  const h1 = el('h1', 'rtitle', a.title);
  const bits = [a.byline, a.published ? new Date(a.published).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '', a.minutes + ' min de lecture'].filter((x) => x && !/Invalid/.test(x));
  const meta = el('div', 'rmeta', bits.join(' · '));
  const parts = [head, h1, meta];
  if (a.image && !a.content.querySelector('img')) {
    const hero = el('img', 'rhero'); hero.src = a.image; hero.alt = ''; hero.referrerPolicy = 'no-referrer';
    hero.onerror = () => hero.remove();
    parts.push(hero);
  }
  const body = el('article', 'rbody ' + prefs.font);
  body.append(a.content);
  if (a.lang) body.lang = a.lang;
  parts.push(body);

  const end = el('div', 'rend');
  end.append(el('span', null, 'Fin de l’article.'));
  const share = el('button', 'primary', 'Partager');
  share.onclick = (e) => { e.stopPropagation(); const s = articleForShare(); Share.menu(share, s, { getArticle: async () => s }); };
  end.append(share);
  parts.push(end);
  main.replaceChildren(...parts);
  applyPrefs();
}

async function load() {
  if (!/^https?:\/\//.test(url)) return showState('Aucun article à afficher.');
  if (!(await Extract.hasAccess())) {
    const b = el('button', 'primary', 'Autoriser la lecture des pages');
    b.onclick = () => Extract.requestAccess().then((ok) => ok ? load() : toast('Accès refusé'));
    return showState('Pour afficher un article en mode lecture, Boîtes doit pouvoir lire la page. Chrome te demandera l’autorisation une seule fois.', b);
  }
  try {
    article = await Extract.fetchArticle(url);
    render(article);
  } catch (e) {
    showState('Impossible d’afficher cet article en mode lecture : ' + e.message + '.');
  }
  updateButtons();
}

// barre de progression + « lu » automatique en fin d'article
let autoMarked = false;
window.addEventListener('scroll', () => {
  const max = document.documentElement.scrollHeight - innerHeight;
  const p = max > 0 ? scrollY / max : 0;
  document.getElementById('progress').style.width = (p * 100).toFixed(1) + '%';
  if (p > 0.9 && article && !autoMarked) { autoMarked = true; findSaved().then((f) => { if (f && !f.item.readAt) markRead(true).then(() => toast('Marqué comme lu')); }); }
}, { passive: true });

applyPrefs();
load();
