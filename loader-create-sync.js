(() => {
  'use strict';
  if (window.__kaiLoaderCreateSyncInstalled) return;
  window.__kaiLoaderCreateSyncInstalled = true;

  const $ = id => document.getElementById(id);
  const api = () => window.kaiLauncher || {};
  const LOADER_ALIASES = {
    vanilla: 'vanilla', forge: 'forge', fabric: 'fabric',
    quilt: 'quilt', neoforge: 'neoforge', neoforged: 'neoforge',
    optifine: 'optifine', labymod: 'labymod'
  };
  const LOADER_ICONS = {
    vanilla: './assets/loaders/vanilla.png',
    forge: './assets/loaders/images (1).png',
    fabric: './assets/loaders/636829723898798601.png',
    quilt: './assets/loaders/images.png',
    neoforge: './assets/loaders/173360952.png',
    optifine: './assets/loaders/4V3EDj0x_400x400.png',
    labymod: './assets/loaders/51895430-6193cf00-23aa-11e9-9ca5-eecb7904fb41.png'
  };
  const OPTIFINE_LIKE = new Set(['optifine', 'labymod']);

  let isInstalling = false;
  let progressUnsub = null;

  const hideWarnings = () => {
    const modal = $('createGameModal');
    if (!modal) return;
    modal.querySelectorAll('.helper-text, p, span, small, div').forEach(el => {
      if (el.children.length) return;
      const t = (el.textContent || '').toLowerCase();
      if (t.includes('not connected') || t.includes('only vanilla') ||
          t.includes('not supported') || t.includes('unsupported') ||
          t.includes('not yet')) {
        el.style.display = 'none';
        el.textContent = '';
      }
    });
  };

  const showProgress = text => {
    const msg = $('createGameMessage');
    if (!msg) return;
    msg.style.display = 'block';
    msg.style.visibility = 'visible';
    msg.textContent = text;
  };

  const readForm = () => {
    const selected = document.querySelector(
      '#createGameModal .loader-tile.selected, #createGameModal [data-loader].selected, #createGameModal [data-loader].active'
    );
    const rawLoader = (selected?.dataset.loader || 'vanilla').toLowerCase();
    const loader = LOADER_ALIASES[rawLoader] || rawLoader;
    return {
      name: ($('gameName')?.value || '').trim() || 'New Profile',
      description: ($('gameDescription')?.value || '').trim(),
      mcVersion: $('createMinecraftVersion')?.value || '',
      loader
    };
  };

  const closeModal = () => {
    const modal = $('createGameModal');
    if (!modal) return;
    modal.classList.remove('modal-visible');
    modal.classList.add('hidden');
  };

  const addProfile = async (form, result) => {
    const versionId = (result && (result.versionId || result.id || result.version)) || form.mcVersion;
    const iconPath = LOADER_ICONS[form.loader] || LOADER_ICONS.vanilla;
    const store = window.kaiProfileStore;
    let mainProfile = null;

    // Persist the profile in the main-process profiles.json as well, with
    // versionId pointing at the actual installed loader version JSON.
    const a = api();
    if (typeof a.createProfile === 'function') {
      try {
        const created = await a.createProfile({
          name: form.name,
          description: form.description || '',
          minecraftVersion: form.mcVersion,
          versionId,
          loader: form.loader,
          loaderVersion: result?.loaderVersion || null,
          icon: iconPath,
          source: 'manual'
        });
        if (created?.success) {
          mainProfile = created.profile || null;
        } else {
          console.warn('[LoaderCreate] Main profile creation failed:', created?.error || 'Unknown error');
        }
      } catch (error) {
        console.warn('[LoaderCreate] Main profile creation failed:', error);
      }
    }

    if (store && typeof store.addProfile === 'function') {
      const saved = store.addProfile({
        id: mainProfile?.id || undefined,
        name: form.name,
        description: form.description,
        // `version`/`versionId` MUST be the actual installed loader version
        // id (e.g. fabric-loader-0.16.9-1.21.1), not the base Minecraft
        // version, otherwise launching runs vanilla.
        version: versionId,
        versionId,
        minecraftVersion: form.mcVersion,
        loader: form.loader,
        icon: iconPath,
        isolated: true,
        unique: true
      });
      if (saved && saved.id && form.description) {
        try {
          const all = JSON.parse(localStorage.getItem('kai_profiles') || '[]');
          const idx = all.findIndex(p => String(p.id) === String(saved.id));
          if (idx >= 0) {
            all[idx].description = form.description;
            localStorage.setItem('kai_profiles', JSON.stringify(all));
            window.dispatchEvent(new Event('kai-profiles-updated'));
          }
        } catch (e) { console.error('[LoaderCreate] Description patch failed:', e); }
      }
      return saved;
    }

    const profileId = mainProfile?.id || ('profile-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
    const profile = {
      id: profileId, instance: mainProfile?.instance || profileId,
      name: form.name, description: form.description,
      version: versionId, versionId, minecraftVersion: form.mcVersion,
      loader: form.loader,
      type: /^\d+\.\d+(\.\d+)?$/.test(form.mcVersion || versionId) ? 'release' : 'snapshot',
      icon: iconPath, isolated: true, lastPlayed: null
    };
    try {
      const existing = JSON.parse(localStorage.getItem('kai_profiles') || '[]');
      existing.push(profile);
      localStorage.setItem('kai_profiles', JSON.stringify(existing));
    } catch (e) { console.error('[LoaderCreate] Save failed:', e); return null; }
    window.dispatchEvent(new Event('kai-profiles-updated'));
    if (typeof window.renderProfiles === 'function') window.renderProfiles();
    return profile;
  };

  async function installLoaderViaAPI(loader, mcVersion) {
    const a = api();

    // 1. Preferred: createGameInstall (only if the user has added it to preload.js)
    if (typeof a.createGameInstall === 'function') {
      return a.createGameInstall({
        mcVersion,
        minecraftVersion: mcVersion,
        loader
      });
    }

    // 2. OptiFine / LabyMod fallback when createGameInstall is unavailable.
    // Never report success pointing at vanilla if the loader itself failed:
    // propagate the real error so the user sees why.
    if (OPTIFINE_LIKE.has(loader)) {
      if (typeof a.installLoader === 'function') {
        showProgress('Installing ' + loader + ' for Minecraft ' + mcVersion + '...');
        const loaderResult = await a.installLoader({
          loader,
          gameVersion: mcVersion,
          loaderVersion: null
        });
        if (!loaderResult || loaderResult.success === false) {
          throw new Error((loaderResult && loaderResult.error) || (loader + ' installation failed.'));
        }
        const installedId = loaderResult.versionId || loaderResult.id || loaderResult.version;
        if (!installedId) {
          throw new Error(loader + ' installation did not return a launchable version.');
        }
        return {
          success: true,
          versionId: installedId,
          minecraftVersion: mcVersion,
          loader,
          loaderVersion: loaderResult.loaderVersion || null
        };
      }
    }

    // 3. Standard loaders via installLoader (vanilla, forge, neoforge, fabric, quilt)
    if (typeof a.installLoader === 'function') {
      return a.installLoader({
        loader,
        gameVersion: mcVersion,
        loaderVersion: null
      });
    }

    // 4. Last resort: vanilla only. Never install vanilla as a stand-in for a
    // requested mod loader — that would create a profile that cannot launch
    // the loader the user picked.
    if (loader === 'vanilla' && typeof a.installMinecraftVersion === 'function') {
      const vanillaResult = await a.installMinecraftVersion(mcVersion);
      if (!vanillaResult || vanillaResult.success === false) {
        throw new Error((vanillaResult && vanillaResult.error) || 'Minecraft installation failed.');
      }
      return {
        success: true,
        versionId: vanillaResult.version || vanillaResult.versionId || mcVersion,
        minecraftVersion: mcVersion,
        loader: 'vanilla'
      };
    }

    throw new Error('No installation method is available in preload.js for ' + loader + '.');
  }

  const doInstall = async () => {
    if (isInstalling) return;
    const form = readForm();
    if (!form.mcVersion) {
      showProgress('Please select a Minecraft version.');
      return;
    }

    isInstalling = true;
    const btn = $('createGameButton');
    const originalLabel = btn ? btn.textContent : 'Create';
    if (btn) { btn.disabled = true; btn.textContent = 'Creating...'; }

    showProgress('Preparing to install ' + form.loader + ' for Minecraft ' + form.mcVersion + '...');

    if (typeof api().onInstallProgress === 'function') {
      progressUnsub = api().onInstallProgress(p => {
        const pct = Math.max(0, Math.min(100, Number(p?.percent) || 0));
        const st = p?.status || ('Installing... ' + pct + '%');
        showProgress(st);
      });
    }

    try {
      const result = await installLoaderViaAPI(form.loader, form.mcVersion);
      if (!result || result.success === false) {
        throw new Error((result && result.error) || 'Installation failed.');
      }

      const warning = result.fallback
        ? ' (vanilla installed — ' + form.loader + ' may need a manual step)'
        : '';
      showProgress('✓ Installed ' + form.loader + ' for ' + form.mcVersion + warning + '.');

      await addProfile(form, result);

      setTimeout(() => {
        closeModal();
        if ($('gameName')) $('gameName').value = '';
        if ($('gameDescription')) $('gameDescription').value = '';
      }, 800);
    } catch (err) {
      console.error('[LoaderCreate] Install failed:', err);
      showProgress('Install failed: ' + ((err && err.message) || 'Unknown error'));
    } finally {
      isInstalling = false;
      if (btn) { btn.disabled = false; btn.textContent = originalLabel || 'Create'; }
      if (typeof progressUnsub === 'function') {
        try { progressUnsub(); } catch {}
        progressUnsub = null;
      }
    }
  };

  // Capture-phase interceptor — fires BEFORE renderer.js's own handler.
  document.addEventListener('click', event => {
    const btn = event.target.closest('#createGameButton');
    if (!btn) return;
    const modal = $('createGameModal');
    if (!modal || !modal.contains(btn)) return;

    // Always handle the Create click ourselves.
    event.preventDefault();
    event.stopImmediatePropagation();
    doInstall();
  }, true);

  const init = () => {
    const modal = $('createGameModal');
    if (modal) {
      const obs = new MutationObserver(() => {
        if (!modal.classList.contains('hidden')) hideWarnings();
      });
      obs.observe(modal, { attributes: true, attributeFilter: ['class'] });
    }
    hideWarnings();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();