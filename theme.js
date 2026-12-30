// Apparence : auto (comme le Mac), clair ou sombre. Appliquée avant l'affichage pour éviter un flash.
(function () {
  let t = 'auto';
  try { t = localStorage.getItem('boites-theme') || 'auto'; } catch {}
  if (t !== 'auto') document.documentElement.dataset.theme = t;
  window.setTheme = function (v) {
    if (v === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = v;
    try { localStorage.setItem('boites-theme', v); } catch {}
    document.querySelectorAll('[data-theme-set]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeSet === v)));
  };
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-theme-set]').forEach((b) => {
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(b.dataset.themeSet === t));
      b.addEventListener('click', () => window.setTheme(b.dataset.themeSet));
    });
  });
})();
