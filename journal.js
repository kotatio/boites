'use strict';
// Journal, IA (Claude) et GitHub. Partage les globales de dashboard.js (state, save, h, toast…).

/* =========================================================================
   Réglages privés : clé API, jeton GitHub. Stockés à part, jamais exportés.
   ========================================================================= */
let secrets = { ...Shared.SECRETS };

async function loadSecrets() {
  let s = null;
  if (HAS_CHROME) s = (await chrome.storage.local.get('secrets')).secrets;
  else { try { s = JSON.parse(localStorage.getItem('boites-secrets')); } catch {} }
  secrets = { ...secrets, ...(s || {}) };
}
async function saveSecrets() {
  if (HAS_CHROME) await chrome.storage.local.set({ secrets });
  else { try { localStorage.setItem('boites-secrets', JSON.stringify(secrets)); } catch {} }
}

function aiReady() { return !!secrets.aiKey; }
function ghReady() { return !!(secrets.ghRepo && secrets.ghToken); }

/* =========================================================================
   Appel à Claude (API Messages, en direct depuis l'extension)
   ========================================================================= */
const API_VERSION = '2026-10-21';
const DEMO_MODE = !HAS_CHROME; // page ouverte hors extension : réponses simulées

async function callClaude({ system, prompt, effort = 'low', maxTokens = 16000, demo }) {
  if (!aiReady()) throw new Error('Claude n’est pas branché');
  if (DEMO_MODE) { await new Promise((r) => setTimeout(r, 900)); return demo ? demo() : 'OK'; }

  const withFallback = secrets.aiModel === 'claude-opus-5-5' || secrets.aiModel === 'claude-sonnet-5-5';
  const headers = {
    'content-type': 'application/json',
    'x-api-key': secrets.aiKey,
    'anthropic-version': API_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  const body = {
    model: secrets.aiModel,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort },
  };
  if (withFallback) {
    // si un filtre de sécurité refuse à tort, l'API bascule seule sur un autre modèle
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }

  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new Error('pas de connexion');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || ('erreur ' + res.status);
    if (res.status === 401) throw new Error('clé API refusée');
    if (res.status === 429) throw new Error('trop de demandes, réessaie dans une minute');
    if (res.status === 529 || res.status >= 500) throw new Error('Claude est surchargé, réessaie');
    throw new Error(msg);
  }
  if (data.stop_reason === 'refusal') throw new Error('Claude a refusé cette demande');
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) throw new Error('réponse vide');
  if (data.stop_reason === 'max_tokens') toast('Réponse coupée : elle était trop longue');
  return text;
}

function parseJSON(text) {
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('réponse illisible');
  return JSON.parse(text.slice(a, b + 1));
}

/* =========================================================================
   Rangement par l'IA
   ========================================================================= */
function boxCatalog() {
  const lines = [];
  const visit = (boxes, path) => boxes.forEach((b) => {
    const p = path ? path + ' › ' + b.name : b.name;
    const hosts = {};
    b.items.forEach((i) => { const k = host(i.url); hosts[k] = (hosts[k] || 0) + 1; });
    const sites = Object.entries(hosts).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k]) => k).join(', ');
    const examples = b.items.slice(0, 3).map((i) => '« ' + (i.title || '').slice(0, 60) + ' »').join(' ; ');
    lines.push(`- id=${b.id} | ${p}${sites ? ' | sites : ' + sites : ''}${examples ? ' | exemples : ' + examples : ''}`);
    visit(b.children, p);
  });
  visit(state.boxes, '');
  return lines.join('\n');
}

const SORT_SYSTEM = `Tu ranges les onglets ouverts d'un navigateur dans les boîtes (dossiers) de l'utilisateur, un entrepreneur français qui mène plusieurs projets en parallèle.
Pour chaque onglet, choisis la boîte la plus précise qui correspond à son sujet : une sous-boîte plutôt que sa parente quand elle convient. Les exemples et les sites déjà rangés dans une boîte indiquent ce qu'elle contient.
Propose une nouvelle boîte seulement si au moins deux onglets partagent un sujet clair qu'aucune boîte existante ne couvre. Donne-lui un nom court en français, et place-la dans une boîte existante si elle en est une sous-partie.
Laisse un onglet sans boîte (null) quand rien ne correspond clairement ou qu'il s'agit d'un outil généraliste (messagerie, agenda, page d'accueil, recherche) sans sujet identifiable.
Réponds uniquement avec un objet JSON, sans texte autour.`;

async function aiSuggest(tabs) {
  const tabLines = tabs.map((t) => `- onglet=${t.id} | ${(t.title || '').slice(0, 120)} | ${t.url.slice(0, 160)}`).join('\n');
  const prompt = `Boîtes existantes :
${boxCatalog()}

Onglets à ranger :
${tabLines}

Format de réponse :
{"rangements": [
  {"onglet": 12, "boite": "<id d'une boîte existante>"},
  {"onglet": 13, "nouvelle": "<nom>", "dans": "<id de la boîte parente, ou null>"},
  {"onglet": 14, "boite": null}
]}
Un élément par onglet.`;

  const text = await callClaude({
    system: SORT_SYSTEM, prompt, effort: 'low', maxTokens: 8000,
    demo: () => JSON.stringify({ rangements: tabs.map((t, i) => {
      const s = suggestBox(t);
      if (s) return { onglet: t.id, boite: s };
      if (/claude|gartner|ia\b/i.test(t.title)) return { onglet: t.id, nouvelle: 'Veille IA', dans: null };
      return { onglet: t.id, boite: null };
    }) }),
  });
  const data = parseJSON(text);
  const picks = new Map(tabs.map((t) => [t.id, '']));
  const newBoxes = new Map();
  const newKeys = new Map();
  for (const r of data.rangements || []) {
    const id = Number(r.onglet);
    if (!picks.has(id)) continue;
    if (r.boite && findBox(String(r.boite))) picks.set(id, String(r.boite));
    else if (r.nouvelle && String(r.nouvelle).trim()) {
      const name = String(r.nouvelle).trim().slice(0, 60);
      const parentId = r.dans && findBox(String(r.dans)) ? String(r.dans) : null;
      const sig = name.toLowerCase() + '|' + parentId;
      if (!newKeys.has(sig)) { const key = 'new:' + newKeys.size; newKeys.set(sig, key); newBoxes.set(key, { name, parentId }); }
      picks.set(id, newKeys.get(sig));
    }
  }
  return { picks, newBoxes };
}

/* =========================================================================
   Activité
   ========================================================================= */
const DAY = 86400000;

async function loadActivity() {
  if (!HAS_CHROME) return demoActivity();
  const { activity = [] } = await chrome.storage.local.get('activity');
  let current = null;
  try { current = (await chrome.storage.session.get('current')).current; } catch {}
  return current ? [...activity, { ...current, end: Date.now() }] : activity;
}

function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); }
function startOfWeek(d) { const x = new Date(startOfDay(d)); const wd = (x.getDay() + 6) % 7; return x.getTime() - wd * DAY; }

function periods() {
  const now = Date.now();
  const today = startOfDay(now);
  const noon = today + 13 * 3600000;
  const week = startOfWeek(now);
  const dfmt = (t) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const short = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  return [
    { id: 'matin', label: 'Ce matin', kind: 'synthese', from: today, to: Math.min(noon, now), title: 'Matinée du ' + dfmt(today) },
    { id: 'aprem', label: 'Cet après-midi', kind: 'synthese', from: noon, to: Math.max(noon, now), title: 'Après-midi du ' + dfmt(today) },
    { id: 'jour', label: "Aujourd'hui", kind: 'synthese', from: today, to: now, title: 'Journée du ' + dfmt(today) },
    { id: 'hier', label: 'Hier', kind: 'synthese', from: today - DAY, to: today, title: 'Journée du ' + dfmt(today - DAY) },
    { id: 'semaine', label: 'Cette semaine', kind: 'revue', from: week, to: now, title: 'Semaine du ' + short(week) },
    { id: 'semaine-1', label: 'Semaine dernière', kind: 'revue', from: week - 7 * DAY, to: week, title: 'Semaine du ' + short(week - 7 * DAY) },
  ];
}

function boxIndex() {
  const byUrl = new Map();
  const byHost = new Map();
  const visit = (boxes, path, color) => boxes.forEach((b) => {
    const p = path ? path + ' › ' + b.name : b.name;
    b.items.forEach((i) => {
      byUrl.set(norm(i.url), { path: p, color: b.color });
      const hk = host(i.url);
      const cur = byHost.get(hk) || {};
      cur[p] = cur[p] || { n: 0, color: b.color };
      cur[p].n++;
      byHost.set(hk, cur);
    });
    visit(b.children, p, b.color);
  });
  visit(state.boxes, '', null);
  return (url) => {
    const exact = byUrl.get(norm(url));
    if (exact) return exact;
    const hc = byHost.get(host(url));
    if (!hc) return null;
    const [path, v] = Object.entries(hc).sort((a, b) => b[1].n - a[1].n)[0];
    // un site très généraliste (notion, google docs…) réparti sur plusieurs boîtes ne dit rien
    return Object.keys(hc).length === 1 ? { path, color: v.color, guess: true } : null;
  };
}

function summarize(segments, from, to) {
  const clip = segments
    .map((s) => ({ ...s, start: Math.max(s.start, from), end: Math.min(s.end, to) }))
    .filter((s) => s.end - s.start >= 3000)
    .sort((a, b) => a.start - b.start);
  const boxOf = boxIndex();
  const pages = new Map();
  const sites = new Map();
  const projects = new Map();
  let total = 0;
  for (const s of clip) {
    const ms = s.end - s.start;
    total += ms;
    const k = norm(s.url);
    const p = pages.get(k) || { url: s.url, title: s.title, ms: 0, first: s.start, last: s.end, box: boxOf(s.url) };
    p.ms += ms; p.last = s.end; if (s.title) p.title = s.title;
    pages.set(k, p);
    const hk = host(s.url);
    sites.set(hk, (sites.get(hk) || 0) + ms);
    const proj = (p.box && p.box.path.split(' › ')[0]) || 'Hors boîtes';
    projects.set(proj, (projects.get(proj) || 0) + ms);
  }
  const byDay = new Map();
  for (const s of clip) {
    const d = startOfDay(s.start);
    byDay.set(d, (byDay.get(d) || 0) + (s.end - s.start));
  }
  return {
    from, to, total, segments: clip, boxOf,
    pages: [...pages.values()].sort((a, b) => b.ms - a.ms),
    sites: [...sites.entries()].sort((a, b) => b[1] - a[1]),
    projects: [...projects.entries()].sort((a, b) => b[1] - a[1]),
    days: [...byDay.entries()].sort((a, b) => a[0] - b[0]),
  };
}

function fmtDur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return '< 1 min';
  if (m < 60) return m + ' min';
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return hh + ' h' + (mm ? ' ' + String(mm).padStart(2, '0') : '');
}
const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayName = (t) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' });

/* =========================================================================
   Rédaction des notes
   ========================================================================= */
function activityDigest(sum, kind) {
  const pages = sum.pages.slice(0, kind === 'revue' ? 160 : 100).map((p) =>
    `- ${fmtDur(p.ms)} | ${hhmm(p.first)}–${hhmm(p.last)}${kind === 'revue' ? ' (' + dayName(p.first) + ')' : ''} | ${(p.title || '').slice(0, 110)} | ${host(p.url)}${new URL(p.url).pathname.slice(0, 60)} | boîte : ${p.box ? p.box.path + (p.box.guess ? ' (supposée)' : '') : 'aucune'}`);
  const projects = sum.projects.map(([n, ms]) => `- ${n} : ${fmtDur(ms)}`).join('\n');
  const days = sum.days.map(([d, ms]) => `- ${dayName(d)} : ${fmtDur(ms)}`).join('\n');
  // fil chronologique : blocs continus sur un même site
  const blocks = [];
  for (const s of sum.segments) {
    const last = blocks[blocks.length - 1];
    const hk = host(s.url);
    if (last && last.host === hk && s.start - last.end < 5 * 60000) { last.end = s.end; last.titles.add((s.title || '').slice(0, 70)); }
    else blocks.push({ host: hk, start: s.start, end: s.end, titles: new Set([(s.title || '').slice(0, 70)]) });
  }
  const timeline = blocks.filter((b) => b.end - b.start >= 2 * 60000).slice(0, 120)
    .map((b) => `- ${kind === 'revue' ? dayName(b.start) + ' ' : ''}${hhmm(b.start)}–${hhmm(b.end)} | ${b.host} | ${[...b.titles].slice(0, 3).join(' / ')}`).join('\n');
  return `Temps actif total : ${fmtDur(sum.total)}
Temps par projet (boîte principale) :
${projects || '- aucun'}
${kind === 'revue' ? 'Temps par jour :\n' + (days || '- aucun') + '\n' : ''}
Pages, de la plus longue à la plus courte :
${pages.join('\n')}

Fil chronologique :
${timeline || '- rien'}`;
}

const NOTE_SYSTEM = `Tu écris le journal de travail d'un entrepreneur français à partir de l'historique de son navigateur : titres des pages, temps passé sur chacune, et la boîte (projet) où il a rangé chaque page.
Écris en français, en tutoyant, avec des phrases simples et directes. Pas d'emoji, pas de formules creuses.
Appuie-toi uniquement sur ce que montrent les données. Les titres disent sur quoi il travaillait, pas ce qu'il a produit : quand tu déduis quelque chose, dis-le avec prudence (« visiblement », « semble »). N'invente ni chiffre, ni résultat, ni personne.
Regroupe par projet plutôt que de lister les pages. Ignore le bruit (pages de connexion, onglets ouverts quelques secondes) sauf s'il pèse dans le temps total.
Réponds uniquement avec la note en Markdown, sans texte avant ni après.`;

function notePrompt(p, sum) {
  const digest = activityDigest(sum, p.kind);
  if (p.kind === 'revue') {
    const daily = state.notes
      .filter((n) => n.kind === 'synthese' && n.from >= p.from && n.to <= p.to + DAY)
      .map((n) => `### ${n.title}\n${n.markdown}`).join('\n\n');
    return `Écris la revue hebdomadaire « ${p.title} ».

Structure attendue :
# Revue — ${p.title}
## La semaine en bref
(3 à 5 phrases : où est parti le temps, ce qui a avancé)
## Par projet
(un ### par projet : temps passé, sur quoi il a travaillé, ce qui semble avancé, ce qui reste ouvert)
## Temps par jour
(un tableau Markdown jour | temps actif | sujet dominant)
## Ce qui a mangé du temps
(ce qui a pris du temps sans être rangé dans un projet : mails, veille, réseaux…)
## Pistes pour la semaine prochaine
(2 à 4 pistes, présentées comme des suggestions déduites des données)

Données de la semaine :
${digest}
${daily ? '\nSynthèses quotidiennes déjà écrites cette semaine :\n' + daily : ''}`;
  }
  return `Écris la synthèse « ${p.title} ».

Structure attendue :
# ${p.title}
## En bref
(2 ou 3 phrases)
## Sur quoi tu as travaillé
(un ### par projet, avec le temps passé et ce qu'il a fait, en quelques puces)
## Ce qui reste ouvert
(ce qui semble en cours ou à reprendre, d'après les pages restées longtemps ou revisitées)
## Temps passé
(un tableau Markdown projet | temps)

Données :
${digest}`;
}

function plainNote(p, sum) {
  const lines = [`# ${p.kind === 'revue' ? 'Revue — ' : ''}${p.title}`, '', `Temps actif : **${fmtDur(sum.total)}**`, '', '## Par projet', ''];
  sum.projects.forEach(([n, ms]) => lines.push(`- **${n}** : ${fmtDur(ms)}`));
  if (p.kind === 'revue' && sum.days.length) {
    lines.push('', '## Par jour', '', '| Jour | Temps actif |', '|---|---|');
    sum.days.forEach(([d, ms]) => lines.push(`| ${dayName(d)} | ${fmtDur(ms)} |`));
  }
  lines.push('', '## Pages principales', '');
  sum.pages.slice(0, 20).forEach((pg) => lines.push(`- ${fmtDur(pg.ms)} · [${(pg.title || host(pg.url)).replace(/[[\]]/g, '')}](${pg.url})${pg.box ? ' · ' + pg.box.path : ''}`));
  return lines.join('\n');
}

let writing = false;
async function writeNote(p, useAI) {
  const sum = summarize(await loadActivity(), p.from, p.to);
  if (!sum.total) return toast('Pas d’activité notée sur cette période');
  let markdown;
  if (useAI) {
    writing = true;
    render();
    try {
      markdown = await callClaude({
        system: NOTE_SYSTEM, prompt: notePrompt(p, sum), effort: 'medium', maxTokens: 16000,
        demo: () => demoNote(p, sum),
      });
      markdown = markdown.replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/, '').trim();
    } catch (e) {
      writing = false;
      render();
      return toast('Claude n’a pas pu écrire la note : ' + e.message);
    }
    writing = false;
  } else {
    markdown = plainNote(p, sum);
  }
  state.notes.unshift({ id: uid(), kind: p.kind, period: p.id, title: p.title, from: p.from, to: p.to, createdAt: Date.now(), ai: useAI, markdown });
  openNoteId = state.notes[0].id;
  await save();
  toast('Note ajoutée au journal');
}

/* =========================================================================
   Export Markdown et GitHub
   ========================================================================= */
function slug(s) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}
function noteFile(n) {
  const d = new Date(n.from);
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${ymd}-${n.kind === 'revue' ? 'revue' : n.period}-${slug(n.title)}.md`;
}
function noteWithMeta(n) {
  return `---\ntitre: "${n.title.replace(/"/g, "'")}"\ntype: ${n.kind === 'revue' ? 'revue hebdomadaire' : 'synthèse'}\ndu: ${new Date(n.from).toISOString()}\nau: ${new Date(n.to).toISOString()}\nécrit: ${new Date(n.createdAt).toISOString()}\nsource: Boîtes${n.ai ? ' + Claude' : ''}\n---\n\n${n.markdown}\n`;
}
function download(name, text, type = 'text/markdown') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
}
function exportAllNotes() {
  if (!state.notes.length) return toast('Le journal est vide');
  const md = '# Journal\n\n' + state.notes.map((n) => n.markdown).join('\n\n---\n\n') + '\n';
  download(`journal-${new Date().toISOString().slice(0, 10)}.md`, md);
  toast('Journal exporté');
}

function b64utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function gh(path, opts = {}) {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + secrets.ghToken, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function pushNote(n) {
  if (!ghReady()) { openSettings(); return toast('Renseigne d’abord le dépôt et le jeton GitHub'); }
  if (DEMO_MODE) return toast('Mode démo : envoi simulé vers ' + secrets.ghRepo);
  const folder = (secrets.ghFolder || '').replace(/^\/|\/$/g, '');
  const path = (folder ? folder + '/' : '') + noteFile(n);
  const branch = secrets.ghBranch || 'main';
  const enc = path.split('/').map(encodeURIComponent).join('/');
  const existing = await gh(`/repos/${secrets.ghRepo}/contents/${enc}?ref=${encodeURIComponent(branch)}`);
  const body = { message: `Journal : ${n.title}`, content: b64utf8(noteWithMeta(n)), branch };
  if (existing.ok && existing.data.sha) body.sha = existing.data.sha;
  const r = await gh(`/repos/${secrets.ghRepo}/contents/${enc}`, { method: 'PUT', body: JSON.stringify(body) });
  if (!r.ok) {
    const why = r.status === 401 ? 'jeton refusé' : r.status === 403 ? 'le jeton n’a pas le droit d’écrire' : r.status === 404 ? 'dépôt ou branche introuvable' : (r.data.message || 'erreur ' + r.status);
    return toast('GitHub : ' + why);
  }
  n.pushedAt = Date.now();
  n.pushedUrl = r.data.content && r.data.content.html_url;
  await save();
  toast('Note poussée sur GitHub');
}

/* =========================================================================
   Markdown → HTML (sous-ensemble : titres, listes, tableaux, gras, liens)
   ========================================================================= */
function esc(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
function mdToHtml(md) {
  const out = [];
  const lines = md.replace(/\r/g, '').split('\n');
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      closeList();
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
      const head = cells(l);
      i++;
      const rows = [];
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) rows.push(cells(lines[++i]));
      out.push('<table><thead><tr>' + head.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
    } else if ((m = l.match(/^(#{1,4})\s+(.*)$/))) {
      closeList();
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    } else if ((m = l.match(/^\s*[-*]\s+(.*)$/))) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if (/^\s*---+\s*$/.test(l)) {
      closeList(); out.push('<hr>');
    } else if (l.trim()) {
      closeList(); out.push(`<p>${inline(l)}</p>`);
    } else closeList();
  }
  closeList();
  return out.join('');
}

/* =========================================================================
   Vue Journal
   ========================================================================= */
let periodId = 'jour';
let openNoteId = null;
let activityCache = null;

const COLOR_VAR = (c) => (c ? `var(--${c})` : 'var(--faint)');

function renderJournal(board) {
  if (!Array.isArray(state.notes)) state.notes = [];
  const ps = periods();
  const p = ps.find((x) => x.id === periodId) || ps[2];
  const wrap = h('div', { class: 'journal' });

  // --- période
  wrap.append(h('div', { class: 'periods' }, ps.map((x) =>
    h('button', { class: 'pchip' + (x.id === p.id ? ' on' : ''), onclick: () => { periodId = x.id; render(); } }, x.label))));

  const statsCard = h('section', { class: 'card stats' }, h('div', { class: 'loading-line' }));
  wrap.append(statsCard);

  // --- notes
  const q = query;
  const notes = state.notes.filter((n) => !q || (n.title + ' ' + n.markdown).toLowerCase().includes(q));
  wrap.append(h('div', { class: 'notes-head' },
    h('h2', null, 'Journal ', h('span', { class: 'count' }, state.notes.length || '')),
    state.notes.length ? h('button', { class: 'ghost', onclick: exportAllNotes }, 'Tout exporter en Markdown') : null,
  ));
  if (!notes.length) {
    wrap.append(h('p', { class: 'notes-empty' }, state.notes.length ? 'Aucune note ne correspond à ta recherche.' : 'Aucune note pour l’instant. Choisis une période et écris ta première synthèse.'));
  }
  notes.forEach((n) => wrap.append(renderNote(n)));

  board.replaceChildren(wrap);
  fillStats(statsCard, p);
}

async function fillStats(card, p) {
  const sum = summarize(await loadActivity(), p.from, p.to);
  const tracking = state.settings.trackActivity !== false;
  const kindLabel = p.kind === 'revue' ? 'la revue de la semaine' : 'la synthèse';

  const head = h('div', { class: 'stats-head' },
    h('div', null,
      h('div', { class: 'big' }, sum.total ? fmtDur(sum.total) : '—'),
      h('div', { class: 'sub' }, `temps actif · ${p.label.toLowerCase()} · ${sum.pages.length} page${sum.pages.length > 1 ? 's' : ''}`),
    ),
    h('div', { class: 'gen' },
      h('button', {
        class: 'primary', disabled: writing || !sum.total || !aiReady() ? true : null,
        title: aiReady() ? '' : 'Branche Claude dans les réglages',
        onclick: () => writeNote(p, true),
      }, writing ? h('span', { class: 'spinner light' }) : null, writing ? 'Claude écrit…' : `Écrire ${kindLabel}`),
      h('button', { class: 'ghost bordered', disabled: !sum.total ? true : null, onclick: () => writeNote(p, false), title: 'Une note simple avec les chiffres, sans IA' }, 'Note sans IA'),
    ),
  );
  const parts = [head];

  if (!aiReady()) parts.push(h('p', { class: 'hint-line' }, 'Pour des synthèses rédigées, ', h('button', { class: 'linklike', onclick: openSettings }, 'branche Claude'), '.'));
  if (!tracking) parts.push(h('p', { class: 'hint-line' }, 'Le journal d’activité est en pause. ', h('button', { class: 'linklike', onclick: openSettings }, 'Le réactiver'), '.'));

  if (sum.total) {
    // ruban du temps
    // le ruban commence à l'heure pleine de la première activité (pas à minuit)
    const rFrom = p.kind === 'revue' ? p.from : Math.min(new Date(sum.segments[0].start).setMinutes(0, 0, 0), p.to - 3600000);
    const span = Math.max(p.to - rFrom, 1);
    const ribbon = h('div', { class: 'ribbon', title: 'Chaque trait est un moment de travail, coloré selon sa boîte' });
    sum.segments.forEach((s) => {
      const b = sum.boxOf(s.url);
      ribbon.append(h('span', { style: `left:${((s.start - rFrom) / span) * 100}%;width:${Math.max(((s.end - s.start) / span) * 100, 0.25)}%;background:${COLOR_VAR(b && b.color)}`, title: `${hhmm(s.start)}–${hhmm(s.end)} · ${s.title || host(s.url)}` }));
    });
    const ticks = p.kind === 'revue'
      ? Array.from({ length: Math.ceil(span / DAY) }, (_, i) => new Date(p.from + i * DAY).toLocaleDateString('fr-FR', { weekday: 'short' }))
      : [hhmm(rFrom), hhmm(rFrom + span / 2), hhmm(p.to)];
    parts.push(h('div', { class: 'ribbon-wrap' }, ribbon, h('div', { class: 'ticks' }, ticks.map((t) => h('span', null, t)))));

    // projets + pages
    const max = sum.projects[0][1];
    const projects = h('div', { class: 'col' }, h('h3', null, 'Par projet'), sum.projects.slice(0, 8).map(([n, ms]) => {
      const f = state.boxes.find((b) => b.name === n);
      return h('div', { class: 'bar-row' },
        h('span', { class: 'bar-label' }, h('i', { style: `background:${COLOR_VAR(f && f.color)}` }), n),
        h('span', { class: 'bar' }, h('span', { style: `width:${(ms / max) * 100}%;background:${COLOR_VAR(f && f.color)}` })),
        h('span', { class: 'bar-val' }, fmtDur(ms)));
    }));
    const pages = h('div', { class: 'col' }, h('h3', null, 'Pages où tu as passé le plus de temps'), sum.pages.slice(0, 7).map((pg) =>
      h('div', { class: 'row page', title: pg.url, onclick: () => openUrl(pg.url) },
        fav(pg, false),
        h('div', { class: 'meta' }, h('span', { class: 'title' }, pg.title || pg.url), h('span', { class: 'host' }, host(pg.url) + (pg.box ? ' · ' + pg.box.path : ''))),
        h('span', { class: 'dur' }, fmtDur(pg.ms)))));
    parts.push(h('div', { class: 'stats-grid' }, projects, pages));
  } else {
    parts.push(h('p', { class: 'hint-line' }, tracking ? 'Rien de noté sur cette période pour l’instant. Le journal se remplit au fil de ta navigation.' : ''));
  }
  card.replaceChildren(...parts);
}

function renderNote(n) {
  const open = openNoteId === n.id;
  const body = h('div', { class: 'md' + (open ? '' : ' clipped'), html: mdToHtml(n.markdown) });
  const created = new Date(n.createdAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return h('article', { class: 'card note' + (n.kind === 'revue' ? ' revue' : '') },
    h('header', { class: 'note-head' },
      h('span', { class: 'chip kind' }, n.kind === 'revue' ? 'Revue hebdo' : 'Synthèse'),
      n.ai ? h('span', { class: 'chip stored' }, 'Claude') : null,
      n.pushedAt ? h('span', { class: 'chip open', title: n.pushedUrl || '' }, 'sur GitHub') : null,
      h('span', { class: 'note-date' }, 'écrite le ' + created),
      h('div', { class: 'note-actions' },
        h('button', { class: 'ghost sm', onclick: async () => { try { await navigator.clipboard.writeText(n.markdown); toast('Markdown copié'); } catch { toast('Copie impossible'); } } }, 'Copier'),
        h('button', { class: 'ghost sm', onclick: () => download(noteFile(n), noteWithMeta(n)) }, '.md'),
        h('button', { class: 'ghost sm', onclick: () => pushNote(n) }, 'GitHub'),
        h('button', { class: 'icon-btn danger', title: 'Supprimer la note', html: ICON.trash, onclick: () => { if (confirm('Supprimer cette note du journal ?')) { state.notes = state.notes.filter((x) => x !== n); save(); } } }),
      ),
    ),
    body,
    h('button', { class: 'more', onclick: () => { openNoteId = open ? null : n.id; render(); } }, open ? 'Replier' : 'Lire la note'),
  );
}

/* =========================================================================
   Réglages
   ========================================================================= */
function refreshBadges() {
  const dot = $('#ai-dot');
  if (dot) dot.hidden = !aiReady();
  const autoBtn = $('#auto');
  if (autoBtn) autoBtn.classList.toggle('ai', aiReady());
}

function openSettings() {
  const d = $('#settings');
  $('#ai-key').value = secrets.aiKey;
  $('#ai-model').value = secrets.aiModel;
  $('#gh-repo').value = secrets.ghRepo;
  $('#gh-folder').value = secrets.ghFolder;
  $('#gh-branch').value = secrets.ghBranch;
  $('#gh-token').value = secrets.ghToken;
  $('#gh-targets').value = secrets.ghTargets || '';
  $('#track').checked = state.settings.trackActivity !== false;
  $('#autopark').checked = state.settings.autoPark !== false;
  $('#park-days').value = state.settings.parkDays;
  $('#cleanup-days').value = state.settings.cleanupDays;
  setStatus('#ai-status', aiReady() ? ['branché', 'open'] : ['non branché', 'stored']);
  setStatus('#gh-status', ghReady() ? ['configuré', 'open'] : ['non configuré', 'stored']);
  d.showModal();
}

function setStatus(sel, [text, cls]) {
  const el = $(sel);
  el.textContent = text;
  el.className = 'chip ' + cls;
}

function readForm() {
  return {
    aiKey: $('#ai-key').value.trim(),
    aiModel: $('#ai-model').value,
    ghRepo: $('#gh-repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, ''),
    ghFolder: $('#gh-folder').value.trim() || 'journal',
    ghBranch: $('#gh-branch').value.trim() || 'main',
    ghToken: $('#gh-token').value.trim(),
    ghTargets: $('#gh-targets').value.trim(),
  };
}

function setupSettings() {
  const d = $('#settings');
  $('#open-settings').addEventListener('click', openSettings);
  d.addEventListener('close', async () => {
    if (d.returnValue !== 'save') return;
    secrets = { ...secrets, ...readForm() };
    await saveSecrets();
    state.settings.trackActivity = $('#track').checked;
    state.settings.autoPark = $('#autopark').checked;
    state.settings.parkDays = Math.min(60, Math.max(1, parseInt($('#park-days').value, 10) || 3));
    state.settings.cleanupDays = Math.min(90, Math.max(1, parseInt($('#cleanup-days').value, 10) || 7));
    await save();
    refreshBadges();
    toast('Réglages enregistrés');
  });
  d.addEventListener('click', (e) => { if (e.target === d) d.close('cancel'); });

  $('#ai-test').addEventListener('click', async () => {
    const f = readForm();
    if (!f.aiKey) return setStatus('#ai-status', ['clé manquante', 'stored']);
    setStatus('#ai-status', ['test…', 'stored']);
    const before = { ...secrets };
    secrets = { ...secrets, aiKey: f.aiKey, aiModel: f.aiModel };
    try {
      await callClaude({ system: 'Réponds par un seul mot.', prompt: 'Dis OK.', effort: 'low', maxTokens: 2000 });
      setStatus('#ai-status', ['ça marche', 'open']);
    } catch (e) {
      setStatus('#ai-status', [e.message, 'stored']);
    }
    secrets = before;
  });

  $('#gh-test').addEventListener('click', async () => {
    const f = readForm();
    if (!f.ghRepo || !f.ghToken) return setStatus('#gh-status', ['dépôt ou jeton manquant', 'stored']);
    if (DEMO_MODE) return setStatus('#gh-status', ['mode démo', 'stored']);
    setStatus('#gh-status', ['test…', 'stored']);
    const before = { ...secrets };
    secrets = { ...secrets, ...f };
    const r = await gh(`/repos/${f.ghRepo}`).catch(() => ({ ok: false, status: 0, data: {} }));
    secrets = before;
    if (!r.ok) return setStatus('#gh-status', [r.status === 404 ? 'dépôt introuvable' : r.status === 401 ? 'jeton refusé' : 'erreur ' + r.status, 'stored']);
    const canPush = r.data.permissions ? r.data.permissions.push : true;
    setStatus('#gh-status', canPush ? ['accès OK', 'open'] : ['lecture seule', 'stored']);
  });

  $('#gh-sync').addEventListener('click', async () => {
    if (DEMO_MODE) return setStatus('#gh-status', ['mode démo', 'stored']);
    secrets = { ...secrets, ...readForm() };
    await saveSecrets();
    setStatus('#gh-status', ['synchro…', 'stored']);
    const pulled = await Shared.pullSync().catch(() => ({}));
    const r = await Shared.pushSync().catch((e) => ({ ok: false, error: e.message }));
    if (r.skipped) return setStatus('#gh-status', ['dépôt ou jeton manquant', 'stored']);
    if (r.ok === false) return setStatus('#gh-status', [r.error, 'stored']);
    setStatus('#gh-status', [pulled.pulled ? 'récupéré et à jour' : 'à jour', 'open']);
  });

  $('#clear-activity').addEventListener('click', async () => {
    if (!confirm('Effacer tout l’historique d’activité ? Les notes déjà écrites sont conservées. Impossible d’annuler.')) return;
    if (HAS_CHROME) { await chrome.storage.local.remove('activity'); try { await chrome.storage.session.remove('current'); } catch {} }
    toast('Historique effacé');
    render();
  });
}

function setView(v) {
  view = v;
  ['boxes', 'saved', 'journal'].forEach((k) => $('#view-' + k).setAttribute('aria-selected', String(v === k)));
  $('#search').placeholder = { boxes: 'Chercher un onglet, une boîte…', saved: 'Chercher dans les favoris…', journal: 'Chercher dans le journal…' }[v];
  $('#new-box').hidden = v !== 'boxes';
  try { localStorage.setItem('boites-view', v); } catch {}
  render();
}

document.addEventListener('DOMContentLoaded', async () => {
  await loadSecrets();
  setupSettings();
  refreshBadges();
  $('#view-boxes').addEventListener('click', () => setView('boxes'));
  $('#view-journal').addEventListener('click', () => setView('journal'));
  $('#view-saved').addEventListener('click', () => setView('saved'));
  let saved = 'boxes';
  try { saved = localStorage.getItem('boites-view') || 'boxes'; } catch {}
  if (new URLSearchParams(location.search).has('cleanup')) saved = 'boxes';
  if (saved !== 'boxes') setView(saved);
  if (HAS_CHROME) {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch.secrets) { secrets = { ...secrets, ...ch.secrets.newValue }; refreshBadges(); }
    });
  }
});

/* =========================================================================
   Démo (page ouverte hors extension uniquement)
   ========================================================================= */
function demoActivity() {
  const t0 = startOfDay(Date.now());
  const plan = [
    [8.8, 25, 'Gmail - Boîte de réception', 'https://mail.google.com/mail/u/0/'],
    [9.3, 70, 'Questions onboarding pertinentes', 'https://notion.so/onboarding'],
    [10.5, 40, 'Demo Day · The Super Assistant', 'https://notion.so/demo-day'],
    [11.2, 35, 'Ta base d’hôtels, Madame Hôtels', 'https://notion.so/base-hotels'],
    [11.8, 20, 'Gartner prévoit que plus de 40 % des projets…', 'https://www.gartner.com/en/newsroom'],
    [14.1, 55, 'Les audits d’INSA France & Monaco', 'https://notion.so/audits-insa'],
    [15.1, 30, 'Compte rendu stratégique', 'https://docs.google.com/document/d/cr'],
    [15.7, 45, 'Vidéo avec Higgsfield', 'https://higgsfield.ai/create'],
    [16.6, 25, 'LinkedIn', 'https://www.linkedin.com/feed/'],
  ];
  const out = [];
  for (let d = 0; d < 5; d++) {
    plan.forEach(([hr, min, title, url], i) => {
      if ((d + i) % 4 === 3) return;
      const start = t0 - d * DAY + hr * 3600000;
      out.push({ url, title, start, end: start + min * 60000 * (0.6 + ((d * 7 + i) % 5) / 6) });
    });
  }
  return out.filter((s) => s.start < Date.now()).sort((a, b) => a.start - b.start);
}

function demoNote(p, sum) {
  const projects = sum.projects.map(([n, ms]) => `### ${n}\n- ${fmtDur(ms)} passées, visiblement sur ${sum.pages.filter((pg) => (pg.box ? pg.box.path.split(' › ')[0] : 'Hors boîtes') === n).slice(0, 2).map((pg) => '« ' + pg.title + ' »').join(' et ')}.`).join('\n\n');
  return `# ${p.kind === 'revue' ? 'Revue — ' : ''}${p.title}\n\n## En bref\nNote de démonstration : dans l'extension, c'est Claude qui l'écrit à partir de ton activité réelle. ${fmtDur(sum.total)} de travail actif, surtout sur ${sum.projects[0][0]}.\n\n## Sur quoi tu as travaillé\n${projects}\n\n## Temps passé\n| Projet | Temps |\n|---|---|\n${sum.projects.map(([n, ms]) => `| ${n} | ${fmtDur(ms)} |`).join('\n')}`;
}
