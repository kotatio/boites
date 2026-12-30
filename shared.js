'use strict';
// Socle commun au service d'arrière-plan et aux pages : données, boîtes système, GitHub, synchronisation.
// Tout est rangé sous « Shared » pour ne pas entrer en collision avec les noms des pages.

var Shared = (() => {
  const DAY = 86400000;

  // Boîtes créées par l'extension elle-même, à la demande
  const SYSTEM = {
    inbox: { name: 'Non classés', color: 'slate' },
    later: { name: 'À lire', color: 'violet' },
    parked: { name: 'Rangés automatiquement', color: 'amber' },
    archive: { name: 'Archives', color: 'slate' },
  };

  const SETTINGS = { closeOnStore: false, trackActivity: true, autoPark: true, parkDays: 3, cleanupDays: 7 };
  const SECRETS = { aiKey: '', aiModel: 'claude-opus-5-5', ghRepo: '', ghFolder: 'journal', ghBranch: 'main', ghToken: '', ghTargets: '' };

  const uid = () => Math.random().toString(36).slice(2, 10);
  function norm(u) { try { const x = new URL(u); x.hash = ''; return x.toString().replace(/\/$/, ''); } catch { return u; } }
  function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

  function normalize(s) {
    const out = s && Array.isArray(s.boxes) ? s : { boxes: [] };
    out.notes = Array.isArray(out.notes) ? out.notes : [];
    out.settings = { ...SETTINGS, ...(out.settings || {}) };
    return out;
  }
  function walk(boxes, fn, parent = null) { for (const b of boxes) { fn(b, parent); walk(b.children, fn, b); } }
  function findBox(state, id) { let r = null; walk(state.boxes, (b, p) => { if (b.id === id) r = { box: b, parent: p }; }); return r; }
  function ensureSystemBox(state, id) {
    const f = findBox(state, id);
    if (f) return f.box;
    const def = SYSTEM[id];
    const box = { id, name: def.name, color: def.color, system: true, collapsed: false, items: [], children: [] };
    state.boxes.push(box);
    return box;
  }
  function addItem(box, data, extra = {}) {
    if (!data.url) return null;
    const found = box.items.find((i) => norm(i.url) === norm(data.url));
    if (found) { Object.assign(found, extra); return found; }
    const it = { id: uid(), url: data.url, title: data.title || data.url, favIconUrl: data.favIconUrl || '', addedAt: Date.now(), ...extra };
    box.items.push(it);
    return it;
  }
  function dueForCleanup(state) {
    const f = findBox(state, 'parked');
    if (!f) return [];
    const limit = Date.now() - state.settings.cleanupDays * DAY;
    return f.box.items.filter((i) => (i.parkedAt || i.addedAt) < limit);
  }

  async function getState() { return normalize((await chrome.storage.local.get('state')).state); }
  async function setState(state, writer = 'bg') { state._writer = writer; state._at = Date.now(); await chrome.storage.local.set({ state }); }
  async function getSecrets() { return { ...SECRETS, ...((await chrome.storage.local.get('secrets')).secrets || {}) }; }

  /* ---------------- GitHub ---------------- */
  function b64utf8(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function fromB64utf8(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  async function gh(token, path, opts = {}) {
    let res;
    try {
      res = await fetch('https://api.github.com' + path, {
        ...opts,
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
      });
    } catch { return { ok: false, status: 0, data: {} }; }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  function ghError(r) {
    if (r.status === 0) return 'pas de connexion';
    if (r.status === 401) return 'jeton refusé';
    if (r.status === 403) return 'le jeton n’a pas le droit d’écrire';
    if (r.status === 404) return 'dépôt, branche ou dossier introuvable';
    if (r.status === 409) return 'conflit, réessaie';
    return (r.data && r.data.message) || 'erreur ' + r.status;
  }
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

  async function getFile(token, repo, path, branch) {
    const r = await gh(token, `/repos/${repo}/contents/${encPath(path)}?ref=${encodeURIComponent(branch || 'main')}`);
    if (!r.ok) return { ok: false, status: r.status, error: ghError(r) };
    return { ok: true, sha: r.data.sha, text: fromB64utf8(r.data.content || '') };
  }
  async function putFile(token, repo, path, text, message, branch) {
    const existing = await gh(token, `/repos/${repo}/contents/${encPath(path)}?ref=${encodeURIComponent(branch || 'main')}`);
    const body = { message, content: b64utf8(text), branch: branch || 'main' };
    if (existing.ok && existing.data.sha) body.sha = existing.data.sha;
    const r = await gh(token, `/repos/${repo}/contents/${encPath(path)}`, { method: 'PUT', body: JSON.stringify(body) });
    if (!r.ok) return { ok: false, error: ghError(r) };
    return { ok: true, url: r.data.content && r.data.content.html_url };
  }

  /* ---------------- Synchronisation des données ---------------- */
  const SYNC_PATH = 'data/boites.json';
  function hash(s) { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return String(x); }
  function stripCovers(boxes) {
    return boxes.map((b) => ({ ...b, items: b.items.map(({ cover, ...rest }) => rest), children: stripCovers(b.children) }));
  }
  function payload(state) {
    const { lastCleanupPing, ...settings } = state.settings;
    return { boxes: stripCovers(state.boxes), notes: state.notes, settings };
  }

  async function syncMeta(patch) {
    const { syncMeta: cur = {} } = await chrome.storage.local.get('syncMeta');
    if (!patch) return cur;
    const next = { ...cur, ...patch };
    await chrome.storage.local.set({ syncMeta: next });
    return next;
  }

  async function pushSync() {
    const s = await getSecrets();
    if (!s.ghRepo || !s.ghToken) return { skipped: true };
    const state = await getState();
    const body = payload(state);
    const h = hash(JSON.stringify(body));
    const meta = await syncMeta();
    if (meta.hash === h) return { unchanged: true };
    const text = JSON.stringify({ app: 'boites', version: 3, updatedAt: state._at || Date.now(), ...body }, null, 1);
    const r = await putFile(s.ghToken, s.ghRepo, SYNC_PATH, text, 'Boîtes : sauvegarde', s.ghBranch);
    if (r.ok) await syncMeta({ hash: h, at: Date.now(), error: null });
    else await syncMeta({ error: r.error, errorAt: Date.now() });
    return r;
  }

  async function pullSync() {
    const s = await getSecrets();
    if (!s.ghRepo || !s.ghToken) return { skipped: true };
    const f = await getFile(s.ghToken, s.ghRepo, SYNC_PATH, s.ghBranch);
    if (!f.ok) return f.status === 404 ? { empty: true } : { ok: false, error: f.error };
    let remote;
    try { remote = JSON.parse(f.text); } catch { return { ok: false, error: 'sauvegarde illisible' }; }
    if (!remote || !Array.isArray(remote.boxes)) return { ok: false, error: 'sauvegarde illisible' };
    const local = await getState();
    if ((remote.updatedAt || 0) <= (local._at || 0)) return { upToDate: true };
    // on garde les miniatures locales, qui ne sont pas envoyées sur GitHub
    const covers = new Map();
    walk(local.boxes, (b) => b.items.forEach((i) => { if (i.cover) covers.set(i.id, i.cover); }));
    walk(remote.boxes, (b) => b.items.forEach((i) => { if (covers.has(i.id)) i.cover = covers.get(i.id); }));
    const next = normalize({ boxes: remote.boxes, notes: remote.notes, settings: { ...local.settings, ...(remote.settings || {}) } });
    next._writer = 'sync';
    next._at = remote.updatedAt;
    await chrome.storage.local.set({ state: next });
    await syncMeta({ hash: hash(JSON.stringify(payload(next))), at: Date.now(), error: null });
    return { pulled: true };
  }

  return { DAY, SYSTEM, SETTINGS, SECRETS, uid, norm, host, normalize, walk, findBox, ensureSystemBox, addItem, dueForCleanup, getState, setState, getSecrets, b64utf8, gh, ghError, getFile, putFile, pushSync, pullSync, syncMeta };
})();
