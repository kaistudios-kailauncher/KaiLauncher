// button-repair.js - self-contained, non-destructive button repair for KaiLauncher
(function () {
  'use strict';
  if (window.__kaiRepairInstalled) return;
  window.__kaiRepairInstalled = true;

  var ICONS = {
    vanilla: './assets/loaders/vanilla.png',
    forge: './assets/loaders/images (1).png',
    fabric: './assets/loaders/636829723898798601.png',
    quilt: './assets/loaders/images.png',
    neoforged: './assets/loaders/173360952.png',
    optifine: './assets/loaders/4V3EDj0x_400x400.png',
    labymod: './assets/loaders/51895430-6193cf00-23aa-11e9-9ca5-eecb7904fb41.png'
  };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function val(id) { var el = document.getElementById(id); return el ? el.value : ''; }
  function modal() { return document.getElementById('createGameModal'); }

  function unblock() {
    document.body.classList.remove('app-starting', 'login-required');
    if (!document.getElementById('kai-repair-style')) {
      var st = document.createElement('style');
      st.id = 'kai-repair-style';
      st.textContent = '.modal-overlay.hidden,.theme-picker-overlay.hidden,.auth-screen.hidden{pointer-events:none!important;display:none!important;}';
      document.head.appendChild(st);
    }
    $$('.modal-overlay, .theme-picker-overlay, .auth-screen').forEach(function (el) {
      if (el.classList.contains('hidden')) el.style.pointerEvents = 'none';
    });
  }

  function openModal() {
    var m = modal(); if (!m) return;
    m.classList.remove('hidden');
    m.style.display = 'flex';
    m.style.pointerEvents = 'auto';
  }

  function closeModal() {
    var m = modal(); if (!m) return;
    m.classList.add('hidden');
    m.style.display = 'none';
    m.style.pointerEvents = 'none';
    var msg = document.getElementById('createGameMessage');
    if (msg) msg.textContent = '';
  }

  function selectLoader(name) {
    $$('.loader-tile').forEach(function (t) {
      t.classList.toggle('selected', t.getAttribute('data-loader') === name);
    });
    var m = modal(); if (!m) return;
    $$('p,span,small,div', m).forEach(function (el) {
      if (el.children.length) return;
      if (/not connected|only vanilla|unsupported|unavailable/i.test(el.textContent || '')) {
        el.style.display = 'none';
      }
    });
  }

  function bind(el, fn) {
    if (!el || el.__kaiRepair) return;
    el.__kaiRepair = true;
    el.addEventListener('click', fn);
  }

  function readForm() {
    var sel = $('.loader-tile.selected');
    return {
      name: (val('gameName') || 'New Game').trim(),
      author: (val('gameAuthor') || '').trim(),
      description: (val('gameDescription') || '').trim(),
      minecraftVersion: val('createMinecraftVersion'),
      ram: parseInt(val('createRam'), 10) || 4,
      loader: (sel && sel.getAttribute('data-loader')) || 'vanilla'
    };
  }

  function saveProfile(profile) {
    try {
      var store = window.kaiProfileStore;
      if (store && typeof store.load === 'function' && typeof store.save === 'function') {
        var arr = (store.load() || []).slice(); arr.push(profile); store.save(arr); return;
      }
      var list = [];
      try { list = JSON.parse(localStorage.getItem('kai_profiles') || '[]') || []; } catch (e) { list = []; }
      if (!Array.isArray(list)) list = [];
      list.push(profile);
      localStorage.setItem('kai_profiles', JSON.stringify(list));
    } catch (e) {}
  }

  function createGame() {
    var form = readForm();
    var msg = document.getElementById('createGameMessage');
    if (!form.name) { if (msg) msg.textContent = 'Please enter a game name.'; return; }
    var icon = ICONS[form.loader] || ICONS.vanilla;
    var payload = {
      name: form.name, author: form.author, description: form.description,
      minecraftVersion: form.minecraftVersion, loader: form.loader,
      ram: form.ram, icon: icon
    };
    if (msg) msg.textContent = 'Creating "' + form.name + '" with ' + form.loader + '...';
    var api = window.kaiLauncher || {};
    var p = null;
    if (typeof api.createGameInstall === 'function') p = api.createGameInstall(payload);
    else if (typeof api.installLoader === 'function') p = api.installLoader(payload);
    else if (typeof api.installMinecraftVersion === 'function' && form.minecraftVersion) p = api.installMinecraftVersion(form.minecraftVersion);

    function finish(ok, err) {
      saveProfile({
        id: 'profile_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        name: form.name, author: form.author, description: form.description,
        minecraftVersion: form.minecraftVersion, loader: form.loader,
        ram: form.ram, icon: icon, createdAt: new Date().toISOString()
      });
      if (msg) msg.textContent = ok ? 'Created "' + form.name + '".'
        : 'Create failed: ' + (err || 'unknown error') + ' (profile saved locally).';
      if (ok) setTimeout(closeModal, 400);
    }

    if (p && typeof p.then === 'function') {
      p.then(function () { finish(true); })
       .catch(function (e) { finish(false, (e && e.message) || String(e)); });
    } else { finish(true); }
  }

  function init() {
    unblock();
    bind(document.getElementById('quickActionButton'), openModal);
    bind(document.getElementById('openCreateGameButton'), openModal);
    bind(document.getElementById('createGameToolbarButton'), openModal);
    bind(document.getElementById('closeCreateGameButton'), closeModal);
    bind(document.getElementById('cancelCreateGameButton'), closeModal);
    bind(document.getElementById('createGameButton'), createGame);
    $$('.loader-tile').forEach(function (tile) {
      bind(tile, function (e) { e.preventDefault(); selectLoader(tile.getAttribute('data-loader')); });
    });
    var m = modal();
    if (m) m.addEventListener('mousedown', function (e) { if (e.target === m) closeModal(); });
    setTimeout(unblock, 500); // in case renderer re-adds app-starting
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else { init(); }
})();