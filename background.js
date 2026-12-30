importScripts('shared.js');
const { DAY } = Shared;
const DASH = chrome.runtime.getURL('dashboard.html');
const SELF = chrome.runtime.getURL('');

/* =========================================================================
   Ouvrir le tableau de bord (icône, Alt+Shift+B, notification)
   ========================================================================= */
async function openDashboard(query = '') {
  const [existing] = await chrome.tabs.query({ url: DASH + '*' });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true, ...(query ? { url: DASH + query } : {}) });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: DASH + query });
  }
}
chrome.action.onClicked.addListener(() => openDashboard());

/* =========================================================================
   Clic droit : lire plus tard, favoris, mode lecture
   ========================================================================= */
function setupMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'later-link', title: 'Lire plus tard', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'fav-link', title: 'Ajouter aux favoris', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'reader-link', title: 'Ouvrir en mode lecture', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'later-page', title: 'Lire cette page plus tard', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'fav-page', title: 'Ajouter cette page aux favoris', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'reader-page', title: 'Lire cette page en mode lecture', contexts: ['page'] });
  });
}

async function flash(text) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: '#1d1d1f' });
    await chrome.action.setBadgeText({ text });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
  } catch {}
}

// Miniature de la page visible, réduite à 480 px de large (JPEG)
async function captureCover(tab) {
  try {
    if (!tab || !tab.active) return '';
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
    const bmp = await createImageBitmap(await (await fetch(shot)).blob());
    const w = 480;
    const hgt = Math.round((bmp.height / bmp.width) * w);
    const canvas = new OffscreenCanvas(w, Math.min(hgt, 300));
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, hgt);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return 'data:image/jpeg;base64,' + btoa(bin);
  } catch { return ''; }
}

// Titre d'un lien jamais ouvert : on lit la page si l'accès aux sites est autorisé
async function fetchTitle(url) {
  try {
    if (!(await chrome.permissions.contains({ origins: ['<all_urls>'] }))) return '';
    const res = await fetch(url, { credentials: 'include' });
    const html = (await res.text()).slice(0, 200000);
    const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i);
    const t = og ? og[1] : (html.match(/<title[^>]*>([^<]+)/i) || [])[1];
    return t ? t.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').trim() : '';
  } catch { return ''; }
}

async function saveLink({ url, title, favIconUrl, tab, kind }) {
  if (!url || !/^https?:/.test(url)) return;
  const cover = tab ? await captureCover(tab) : '';
  if (!title) title = await fetchTitle(url);
  const state = await Shared.getState();
  const box = Shared.ensureSystemBox(state, kind === 'later' ? 'later' : 'inbox');
  const extra = { savedFrom: tab ? 'page' : 'link' };
  if (kind === 'later') { extra.later = true; extra.readAt = null; }
  if (cover) extra.cover = cover;
  Shared.addItem(box, { url, title: title || Shared.host(url), favIconUrl }, extra);
  await Shared.setState(state);
  flash(kind === 'later' ? 'lire' : 'fav');
}

function openReader(url) {
  chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') + '?url=' + encodeURIComponent(url) });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  const onLink = id.endsWith('-link');
  const url = onLink ? info.linkUrl : tab && tab.url;
  if (id.startsWith('reader')) return openReader(url);
  const kind = id.startsWith('later') ? 'later' : 'fav';
  if (onLink) saveLink({ url, title: info.selectionText || '', kind });
  else saveLink({ url, title: tab.title, favIconUrl: tab.favIconUrl, tab, kind });
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'read-later') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) saveLink({ url: tab.url, title: tab.title, favIconUrl: tab.favIconUrl, tab, kind: 'later' });
});

/* =========================================================================
   Rangement automatique des onglets oubliés + nettoyage proposé
   ========================================================================= */
async function parkStale() {
  const state = await Shared.getState();
  const s = state.settings;
  const now = Date.now();
  if (s.autoPark) {
    const limit = now - Math.max(1, Number(s.parkDays) || 3) * DAY;
    const tabs = await chrome.tabs.query({});
    const stale = tabs.filter((t) => !t.pinned && !t.active && !t.audible && t.lastAccessed && t.lastAccessed < limit && /^https?:/.test(t.url || '') && !t.url.startsWith(SELF));
    if (stale.length) {
      const box = Shared.ensureSystemBox(state, 'parked');
      stale.forEach((t) => Shared.addItem(box, { url: t.url, title: t.title, favIconUrl: t.favIconUrl }, { parkedAt: now, lastAccessed: t.lastAccessed }));
      await Shared.setState(state);
      await chrome.tabs.remove(stale.map((t) => t.id)).catch(() => {});
    }
  }
  const due = Shared.dueForCleanup(state).length;
  const { pings = {} } = await chrome.storage.local.get('pings');
  if (due && (!pings.cleanup || now - pings.cleanup > DAY)) {
    chrome.notifications.create('cleanup', {
      type: 'basic',
      iconUrl: 'icons/128.png',
      title: 'Boîtes : un peu de ménage ?',
      message: `${due} onglet${due > 1 ? 's' : ''} rangé${due > 1 ? 's' : ''} depuis plus de ${s.cleanupDays} jours. Je te propose quoi garder, archiver ou jeter.`,
      priority: 0,
    });
    await chrome.storage.local.set({ pings: { ...pings, cleanup: now } });
  }
}
chrome.notifications.onClicked.addListener((id) => {
  if (id === 'cleanup') { openDashboard('?cleanup=1'); chrome.notifications.clear(id); }
});

/* =========================================================================
   Synchronisation GitHub : on pousse 30 s après le dernier changement
   ========================================================================= */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.state) return;
  const v = changes.state.newValue;
  if (v && v._writer === 'sync') return;
  chrome.alarms.create('sync', { delayInMinutes: 0.5 });
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'park') parkStale();
  if (a.name === 'sync') Shared.pushSync();
  if (a.name === 'pull') Shared.pullSync();
});

/* =========================================================================
   Journal d'activité (temps passé sur la page au premier plan)
   ========================================================================= */
const MIN_SEGMENT_MS = 5000;
const KEEP_DAYS = 90;
chrome.idle.setDetectionInterval(120);

async function closeCurrent() {
  const { current } = await chrome.storage.session.get('current');
  if (!current) return;
  await chrome.storage.session.remove('current');
  const end = Date.now();
  if (end - current.start < MIN_SEGMENT_MS) return;
  const { activity = [] } = await chrome.storage.local.get('activity');
  const last = activity[activity.length - 1];
  if (last && last.url === current.url && current.start - last.end < 60000) {
    last.end = end;
    last.title = current.title || last.title;
  } else {
    activity.push({ url: current.url, title: current.title, start: current.start, end });
  }
  const cutoff = end - KEEP_DAYS * DAY;
  await chrome.storage.local.set({ activity: activity[0] && activity[0].end < cutoff ? activity.filter((x) => x.end >= cutoff) : activity });
}

async function startFor(tab) {
  if (!tab || !tab.url || !/^https?:/.test(tab.url) || tab.url.startsWith(SELF)) return;
  const state = await Shared.getState();
  if (state.settings.trackActivity === false) return;
  await chrome.storage.session.set({ current: { url: tab.url, title: tab.title || '', start: Date.now() } });
}

let queue = Promise.resolve();
function refresh() {
  queue = queue.then(async () => {
    await closeCurrent();
    if ((await chrome.idle.queryState(120)) !== 'active') return;
    const win = await chrome.windows.getLastFocused({ populate: false }).catch(() => null);
    if (!win || !win.focused) return;
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    await startFor(tab);
  }).catch(() => {});
}
chrome.tabs.onActivated.addListener(refresh);
chrome.windows.onFocusChanged.addListener(refresh);
chrome.idle.onStateChanged.addListener(refresh);
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (tab.active && (info.url || info.status === 'complete')) refresh();
});

/* =========================================================================
   Démarrage
   ========================================================================= */
function boot() {
  setupMenus();
  chrome.alarms.create('park', { delayInMinutes: 1, periodInMinutes: 60 });
  chrome.alarms.create('pull', { delayInMinutes: 0.2, periodInMinutes: 30 });
  refresh();
}
chrome.runtime.onInstalled.addListener(boot);
chrome.runtime.onStartup.addListener(boot);
