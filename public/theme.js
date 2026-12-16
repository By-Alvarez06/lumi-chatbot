/* ==================================================================
 * Gestor de tema claro/oscuro (Lumi)
 * Se carga de forma síncrona en <head> para evitar destellos (FOUC).
 * ================================================================== */
(function () {
  'use strict';

  var STORAGE_KEY = 'lumi-theme';
  var root = document.documentElement;
  var buttons = [];
  var mediaQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  var SUN_ICON =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="4"/>' +
    '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>' +
    '</svg>';

  var MOON_ICON =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>' +
    '</svg>';

  function readStored() {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      return val === 'light' || val === 'dark' ? val : null;
    } catch {
      return null;
    }
  }

  function writeStored(theme) {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* almacenamiento no disponible (modo privado estricto, etc.) */
    }
  }

  function getEffective() {
    var attr = root.dataset.theme;
    if (attr === 'dark' || attr === 'light') return attr;
    return mediaQuery && mediaQuery.matches ? 'dark' : 'light';
  }

  function syncButton(btn) {
    if (!btn) return;
    var isDark = getEffective() === 'dark';
    btn.innerHTML = isDark ? SUN_ICON : MOON_ICON;
    var label = isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  }

  function syncAll() {
    for (var i = 0; i < buttons.length; i++) syncButton(buttons[i]);
  }

  function apply(theme) {
    var next = theme === 'dark' ? 'dark' : 'light';
    root.dataset.theme = next;
    writeStored(next);
    syncAll();
    return next;
  }

  function toggle() {
    return apply(getEffective() === 'dark' ? 'light' : 'dark');
  }

  function bindToggle(btn) {
    if (!btn) return;
    if (buttons.indexOf(btn) === -1) {
      buttons.push(btn);
      btn.addEventListener('click', toggle);
    }
    syncButton(btn);
  }

  // Aplicar tema guardado inmediatamente antes del primer pintado
  var initial = readStored();
  if (initial) {
    root.dataset.theme = initial;
  }

  if (mediaQuery) {
    var onMediaChange = function () {
      if (!readStored()) syncAll();
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onMediaChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(onMediaChange);
    }
  }

  window.LumiTheme = {
    getEffective: getEffective,
    apply: apply,
    toggle: toggle,
    bindToggle: bindToggle,
  };
})();
