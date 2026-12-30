'use strict';
// Mode lecture (extraction d'article), conversion Markdown et partage.
// Utilisé par le tableau de bord et par la page de lecture.

var Extract = (() => {
  const HAS = typeof chrome !== 'undefined' && !!chrome.permissions;
  const ORIGINS = { origins: ['<all_urls>'] };

  // À appeler directement dans un clic (Chrome exige un geste de l'utilisateur).
  function requestAccess() {
    if (!HAS) return Promise.resolve(true);
    return chrome.permissions.request(ORIGINS);
  }
  function hasAccess() {
    if (!HAS) return Promise.resolve(true);
    return chrome.permissions.contains(ORIGINS);
  }

  const KEEP = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'EM', 'STRONG', 'B', 'I', 'A', 'IMG', 'FIGURE', 'FIGCAPTION', 'BR', 'HR', 'SUP', 'SUB']);
  const DROP = 'script,style,noscript,iframe,form,nav,header,footer,aside,svg,canvas,button,input,select,textarea,template,dialog,[hidden],[aria-hidden="true"],[role="navigation"],[role="banner"],[role="complementary"],[role="dialog"],.ad,.ads,.advert,.advertisement,.share,.sharing,.social,.newsletter,.subscribe,.comments,#comments,.related,.recommended,.cookie,.cookies,.paywall,.promo';

  function textLen(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim().length; }
  function linkDensity(el) {
    const t = textLen(el) || 1;
    let l = 0;
    el.querySelectorAll('a').forEach((a) => { l += textLen(a); });
    return l / t;
  }

  // Heuristique classique : chaque paragraphe donne des points à son parent et à son grand-parent.
  function pickMain(doc) {
    const scores = new Map();
    doc.querySelectorAll('p, pre, blockquote').forEach((p) => {
      const len = textLen(p);
      if (len < 60) return;
      const pts = 1 + Math.min(len / 100, 3) + (p.textContent.split(/[,،]/).length - 1) * 0.3;
      const par = p.parentElement;
      const gp = par && par.parentElement;
      if (par) scores.set(par, (scores.get(par) || 0) + pts);
      if (gp) scores.set(gp, (scores.get(gp) || 0) + pts / 2);
    });
    let best = null;
    let top = 0;
    for (const [el, s] of scores) {
      const adj = s * (1 - linkDensity(el));
      if (adj > top) { top = adj; best = el; }
    }
    const art = doc.querySelector('article');
    if (art && (!best || (art.contains(best) && textLen(art) < textLen(best) * 1.6))) return art.contains(best) ? best : art;
    return best || art || doc.body;
  }

  function cleanInto(src, out, base, docOut) {
    for (const node of src.childNodes) {
      if (node.nodeType === 3) { out.append(docOut.createTextNode(node.textContent)); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName;
      if (!KEEP.has(tag)) {
        // conteneurs (div, section, span…) : on garde le contenu, pas la balise
        if (['DIV', 'SECTION', 'SPAN', 'ARTICLE', 'MAIN', 'PICTURE', 'TIME', 'SMALL', 'MARK', 'U', 'S', 'DL', 'DD', 'DT', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'CENTER', 'FONT', 'LABEL', 'CITE', 'ABBR'].includes(tag)) {
          if ((tag === 'DIV' || tag === 'SECTION') && textLen(node) < 200 && linkDensity(node) > 0.5) continue;
          const wrap = ['DIV', 'SECTION', 'TR', 'DL', 'TABLE'].includes(tag) ? docOut.createElement('div') : docOut.createDocumentFragment();
          cleanInto(node, wrap, base, docOut);
          out.append(wrap);
        }
        continue;
      }
      let el;
      if (tag === 'H1') el = docOut.createElement('h2');
      else if (tag === 'H5' || tag === 'H6') el = docOut.createElement('h4');
      else el = docOut.createElement(tag.toLowerCase());
      if (tag === 'A') {
        const href = node.getAttribute('href');
        try { const u = new URL(href, base); if (/^https?:$/.test(u.protocol)) { el.href = u.href; el.target = '_blank'; el.rel = 'noopener noreferrer'; } } catch {}
      }
      if (tag === 'IMG') {
        const raw = node.getAttribute('data-src') || node.getAttribute('data-lazy-src') || node.getAttribute('src') || (node.getAttribute('srcset') || '').split(/\s+/)[0];
        try { const u = new URL(raw, base); if (!/^https?:$/.test(u.protocol)) continue; el.src = u.href; } catch { continue; }
        el.alt = node.getAttribute('alt') || '';
        el.loading = 'lazy';
        el.referrerPolicy = 'no-referrer';
        out.append(el);
        continue;
      }
      cleanInto(node, el, base, docOut);
      if (!['BR', 'HR'].includes(tag) && !el.textContent.trim() && !el.querySelector('img')) continue;
      out.append(el);
    }
  }

  function meta(doc, n) {
    const m = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
    return m && m.getAttribute('content') ? m.getAttribute('content').trim() : '';
  }

  async function fetchArticle(url, docOut = document) {
    let res;
    try { res = await fetch(url, { credentials: 'include', redirect: 'follow' }); }
    catch { throw new Error('page inaccessible depuis l’extension'); }
    if (!res.ok) throw new Error('la page répond ' + res.status);
    const ct = res.headers.get('content-type') || '';
    if (ct && !ct.includes('html')) throw new Error('ce lien n’est pas un article (' + ct.split(';')[0] + ')');
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const base = res.url || url;
    const title = meta(doc, 'og:title') || (doc.querySelector('h1') && doc.querySelector('h1').textContent.trim()) || doc.title || url;
    const site = meta(doc, 'og:site_name') || Shared.host(base);
    const authorEl = doc.querySelector('[rel="author"], [itemprop="author"], .author, .byline');
    const byline = meta(doc, 'author') || (authorEl ? authorEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
    const published = meta(doc, 'article:published_time') || (doc.querySelector('time[datetime]') || {}).getAttribute?.('datetime') || '';
    let image = meta(doc, 'og:image');
    try { image = image ? new URL(image, base).href : ''; } catch { image = ''; }
    const lang = doc.documentElement.getAttribute('lang') || '';
    doc.querySelectorAll(DROP).forEach((n) => n.remove());
    const main = pickMain(doc);
    const content = docOut.createElement('div');
    cleanInto(main, content, base, docOut);
    // retire un titre en double en tête d'article
    const first = content.querySelector('h2');
    if (first && first.textContent.trim().toLowerCase() === title.toLowerCase()) first.remove();
    const text = content.textContent.replace(/\s+/g, ' ').trim();
    if (text.length < 200) throw new Error('pas d’article lisible sur cette page');
    const words = text.split(' ').length;
    return { url: base, title, site, byline, published, image, lang, content, text, excerpt: text.slice(0, 240), words, minutes: Math.max(1, Math.round(words / 230)) };
  }

  /* ---------------- HTML → Markdown ---------------- */
  function toMarkdown(root) {
    const out = [];
    const inline = (n) => {
      let s = '';
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { s += c.textContent.replace(/\s+/g, ' '); continue; }
        if (c.nodeType !== 1) continue;
        const t = c.tagName;
        const inner = inline(c);
        if (t === 'STRONG' || t === 'B') s += inner.trim() ? `**${inner.trim()}** ` : '';
        else if (t === 'EM' || t === 'I') s += inner.trim() ? `*${inner.trim()}* ` : '';
        else if (t === 'CODE') s += '`' + c.textContent + '`';
        else if (t === 'A') s += c.getAttribute('href') ? `[${inner.trim()}](${c.getAttribute('href')})` : inner;
        else if (t === 'BR') s += '  \n';
        else if (t === 'IMG') s += `![${c.getAttribute('alt') || ''}](${c.getAttribute('src')})`;
        else s += inner;
      }
      return s;
    };
    const block = (n, depth = 0) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { const t = c.textContent.trim(); if (t) out.push(t, ''); continue; }
        if (c.nodeType !== 1) continue;
        const t = c.tagName;
        if (/^H[1-6]$/.test(t)) out.push('#'.repeat(Math.min(+t[1] + 0, 4)) + ' ' + inline(c).trim(), '');
        else if (t === 'P' || t === 'FIGCAPTION') { const s = inline(c).trim(); if (s) out.push(s, ''); }
        else if (t === 'UL' || t === 'OL') {
          let k = 1;
          c.querySelectorAll(':scope > li').forEach((li) => { out.push('  '.repeat(depth) + (t === 'OL' ? `${k++}. ` : '- ') + inline(li).trim()); });
          out.push('');
        } else if (t === 'BLOCKQUOTE') out.push(inline(c).trim().split('\n').map((l) => '> ' + l).join('\n'), '');
        else if (t === 'PRE') out.push('```', c.textContent.replace(/\n+$/, ''), '```', '');
        else if (t === 'HR') out.push('---', '');
        else if (t === 'IMG') out.push(`![${c.getAttribute('alt') || ''}](${c.getAttribute('src')})`, '');
        else block(c, depth);
      }
    };
    block(root);
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  return { requestAccess, hasAccess, fetchArticle, toMarkdown };
})();

/* =========================================================================
   Partage : WhatsApp, e-mail, Slack, Discord, GitHub, copie
   ========================================================================= */
var Share = (() => {
  const enc = encodeURIComponent;
  let notify = (m) => console.log(m);
  function setNotifier(fn) { notify = fn; }

  function openUrl(u) { window.open(u, '_blank', 'noopener'); }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
  function message(item) { return `${item.title}\n${item.url}`; }

  const actions = {
    whatsapp: (item) => openUrl('https://wa.me/?text=' + enc(message(item))),
    mail: (item) => {
      const a = document.createElement('a');
      a.href = `mailto:?subject=${enc(item.title)}&body=${enc((item.excerpt ? item.excerpt + '…\n\n' : '') + item.url)}`;
      a.click();
    },
    slack: async (item) => { await copy(message(item)); notify('Lien copié : colle-le dans Slack'); openUrl('https://app.slack.com/client'); },
    discord: async (item) => { await copy(message(item)); notify('Lien copié : colle-le dans Discord'); openUrl('https://discord.com/channels/@me'); },
    copy: async (item) => notify((await copy(item.url)) ? 'Lien copié' : 'Copie impossible'),
  };

  // Destinations GitHub : le dépôt Boîtes + celles listées dans les réglages
  // (une par ligne : « Libellé | propriétaire/dépôt | dossier | branche »)
  function targets(secrets) {
    const list = [];
    if (secrets.ghRepo) list.push({ label: 'Dépôt Boîtes', repo: secrets.ghRepo, folder: 'liens', branch: secrets.ghBranch || 'main' });
    (secrets.ghTargets || '').split('\n').forEach((line) => {
      const [label, repo, folder, branch] = line.split('|').map((x) => (x || '').trim());
      if (label && /^[\w.-]+\/[\w.-]+$/.test(repo || '')) list.push({ label, repo, folder: folder || '', branch: branch || 'main' });
    });
    return list;
  }

  function slug(s) { return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'lien'; }

  // article : { title, url, site, byline, markdown?, excerpt? }
  async function toGitHub(target, article) {
    const secrets = await Shared.getSecrets();
    if (!secrets.ghToken) return notify('Ajoute ton jeton GitHub dans les réglages');
    const d = new Date();
    const ymd = d.toISOString().slice(0, 10);
    const path = (target.folder ? target.folder.replace(/^\/|\/$/g, '') + '/' : '') + `${ymd}-${slug(article.title)}.md`;
    const front = ['---', `titre: "${(article.title || '').replace(/"/g, "'")}"`, `source: ${article.url}`, article.site ? `site: ${article.site}` : '', article.byline ? `auteur: "${article.byline.replace(/"/g, "'")}"` : '', `enregistré: ${d.toISOString()}`, 'via: Boîtes', '---', ''].filter((l) => l !== '').join('\n');
    const body = article.markdown ? `\n# ${article.title}\n\n${article.markdown}\n` : `\n# ${article.title}\n\n${article.excerpt ? article.excerpt + '…\n\n' : ''}[Lire l'original](${article.url})\n`;
    notify('Envoi vers ' + target.label + '…');
    const r = await Shared.putFile(secrets.ghToken, target.repo, path, front + '\n' + body, `Boîtes : ${article.title}`, target.branch);
    notify(r.ok ? 'Envoyé dans ' + target.label : 'GitHub : ' + r.error);
    return r;
  }

  /* --------- Menu de partage (petit menu flottant) --------- */
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  const ICONS = {
    reader: '<svg viewBox="0 0 20 20"><path d="M3.5 5h5a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0-1.5-1.5h-5zM16.5 5h-5A1.5 1.5 0 0 0 10 6.5V16a1.5 1.5 0 0 1 1.5-1.5h5z"/></svg>',
    whatsapp: '<svg viewBox="0 0 20 20"><path d="M4 16l1-3.2A6.5 6.5 0 1 1 7.4 15z"/><path d="M8 7.5c0 2.5 2 4.5 4.5 4.5l.8-1.2-1.6-.8-.6.6c-.8-.3-1.5-1-1.8-1.8l.6-.6-.8-1.6z" fill="currentColor" stroke="none"/></svg>',
    mail: '<svg viewBox="0 0 20 20"><rect x="3" y="5" width="14" height="10" rx="2"/><path d="m3.5 6 6.5 5 6.5-5"/></svg>',
    slack: '<svg viewBox="0 0 20 20"><path d="M8 3.5v6M12 10.5v6M3.5 12h6M10.5 8h6"/></svg>',
    discord: '<svg viewBox="0 0 20 20"><path d="M5 6.5c3-1.5 7-1.5 10 0l1.5 6.5c-1.5 1.2-3 1.8-4 2l-.8-1.4M5 6.5 3.5 13c1.5 1.2 3 1.8 4 2l.8-1.4M6.5 12.5c2.3 1 4.7 1 7 0"/><circle cx="8" cy="10" r=".8" fill="currentColor"/><circle cx="12" cy="10" r=".8" fill="currentColor"/></svg>',
    github: '<svg viewBox="0 0 20 20"><path d="M7.5 15.5c-3 1-3-1.5-4.2-2M12.5 17v-2.3c0-.7 0-1.3-.4-1.7 1.9-.2 3.9-.9 3.9-4.2 0-.9-.3-1.7-.9-2.3.2-.6.2-1.4-.1-2.1 0 0-.7-.2-2.4.9a8 8 0 0 0-4.2 0C6.7 4.2 6 4.4 6 4.4c-.3.7-.3 1.5-.1 2.1-.6.6-.9 1.4-.9 2.3 0 3.3 2 4 3.9 4.2-.4.4-.4 1-.4 1.7V17"/></svg>',
    copy: '<svg viewBox="0 0 20 20"><rect x="6.5" y="6.5" width="9" height="9" rx="2"/><path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5"/></svg>',
  };

  // getArticle() renvoie l'article à envoyer (avec son texte si on l'a), appelé au clic.
  async function menu(anchor, item, { onReader, getArticle } = {}) {
    closeMenu();
    const secrets = typeof chrome !== 'undefined' && chrome.storage ? await Shared.getSecrets() : {};
    const m = document.createElement('div');
    m.className = 'menu';
    const add = (icon, label, fn, extraClass) => {
      const b = document.createElement('button');
      b.className = 'menu-item' + (extraClass ? ' ' + extraClass : '');
      b.innerHTML = ICONS[icon] || '';
      b.append(document.createTextNode(label));
      b.addEventListener('click', async (e) => { e.stopPropagation(); closeMenu(); await fn(); });
      m.append(b);
    };
    const sep = (label) => { const d = document.createElement('div'); d.className = 'menu-sep'; d.textContent = label || ''; m.append(d); };
    if (onReader) add('reader', 'Mode lecture', onReader);
    add('whatsapp', 'Ouvrir dans WhatsApp', () => actions.whatsapp(item));
    add('mail', 'Envoyer par e-mail', () => actions.mail(item));
    add('slack', 'Partager sur Slack', () => actions.slack(item));
    add('discord', 'Partager sur Discord', () => actions.discord(item));
    add('copy', 'Copier le lien', () => actions.copy(item));
    const ts = targets(secrets);
    sep('GitHub');
    if (!ts.length) add('github', 'Configurer GitHub…', () => notify('Renseigne GitHub dans les réglages (roue crantée)'));
    ts.forEach((t) => add('github', t.label, async () => toGitHub(t, getArticle ? await getArticle() : item)));
    document.body.append(m);
    const r = anchor.getBoundingClientRect();
    const w = 230;
    m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    const below = r.bottom + 6;
    m.style.top = (below + m.offsetHeight > window.innerHeight - 8 ? Math.max(8, r.top - m.offsetHeight - 6) : below) + 'px';
    openMenu = m;
  }

  return { actions, targets, toGitHub, menu, closeMenu, setNotifier, copy };
})();
