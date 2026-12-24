(() => {
  'use strict';
  if (window.__kaiLaunchSyncInstalled) return;
  window.__kaiLaunchSyncInstalled = true;

  const $ = id => document.getElementById(id);
  const api = () => window.kaiLauncher || {};
  const SK = 'kai_profiles', AK = 'kai_active_profile';

  // Single source of truth for the renderer's running-game state.
  const game = {
    state: 'idle', // 'idle' | 'launching' | 'running' | 'stopping'
    isGameRunning: false,
    isLaunching: false,
    activePid: null,
    activeProfileId: null,
    activeVersion: null
  };

  let isSyncing = false;
  let pollTimer = null;
  let launchTimer = null;
  let homeDisabledBySync = false;
  const observers = [];

  const readProfiles = () => {
    try { const r = JSON.parse(localStorage.getItem(SK) || '[]'); return Array.isArray(r) ? r : []; }
    catch { return []; }
  };
  const findProfile = id => readProfiles().find(p => p.id === id) || null;

  const resolveProfileIdForVersion = versionId => {
    const profiles = readProfiles();
    const activeId = localStorage.getItem(AK);
    const active = activeId ? profiles.find(p => p.id === activeId) : null;

    if (!versionId) return active ? active.id : null;

    const matches = p => p.version === versionId || p.versionId === versionId;
    if (active && matches(active)) return active.id;

    const match = profiles.find(matches);
    return match ? match.id : null;
  };

  const injectStyles = () => {
    if ($('launch-sync-styles')) return;
    const s = document.createElement('style');
    s.id = 'launch-sync-styles';
    s.textContent = `
      .launch-sync-pending{background:#6b7280!important;color:#e5e7eb!important;opacity:.7!important;cursor:not-allowed!important;box-shadow:none!important;}
      .launch-sync-running{background:#dc2626!important;color:#fff!important;box-shadow:0 0 12px rgba(220,38,38,.5)!important;}
      .launch-sync-running:hover{background:#ef4444!important;}
    `;
    document.head.appendChild(s);
  };

  // Syncs the Home tab's single Launch/Close Game button with `game`.
  const syncHomeButton = () => {
    const hb = $('launchButton');
    if (!hb) return;

    hb.classList.remove('launch-sync-running', 'launch-sync-pending');

    if (game.state === 'launching') {
      hb.classList.add('launch-sync-pending');
      hb.textContent = 'Launching...';
      if (!hb.disabled) { hb.disabled = true; homeDisabledBySync = true; }
    } else if (game.state === 'stopping') {
      hb.classList.add('launch-sync-pending');
      hb.textContent = 'Closing...';
      if (!hb.disabled) { hb.disabled = true; homeDisabledBySync = true; }
    } else if (game.state === 'running') {
      hb.classList.add('launch-sync-running');
      hb.textContent = '■ Close Game';
      if (hb.disabled) hb.disabled = false;
      homeDisabledBySync = false;
    } else {
      hb.textContent = 'Launch Minecraft';
      // Only undo a disable that launch-sync itself applied; idle auth state
      // stays controlled by renderer.js.
      if (homeDisabledBySync) {
        hb.disabled = false;
        homeDisabledBySync = false;
      }
    }
  };

  const applyState = () => {
    if (isSyncing) return;
    isSyncing = true;
    observers.forEach(o => o.observer.disconnect());
    try {
      document.querySelectorAll('.managed-profile-card').forEach(card => {
        const id = card.getAttribute('data-profile-id');
        const btn = card.querySelector('.profile-launch-button');
        if (!btn) return;
        const isActive = Boolean(game.activeProfileId) && id === game.activeProfileId;
        btn.classList.remove('launch-sync-running', 'launch-sync-pending');

        if (game.state === 'idle') {
          btn.textContent = '▶ Launch';
          btn.disabled = false;
        } else if (game.state === 'launching') {
          btn.classList.add('launch-sync-pending');
          btn.textContent = isActive ? 'Launching...' : '▶ Launch';
          btn.disabled = true;
        } else if (game.state === 'stopping') {
          btn.classList.add('launch-sync-pending');
          btn.textContent = isActive ? 'Closing...' : '▶ Launch';
          btn.disabled = true;
        } else if (game.state === 'running') {
          if (isActive) {
            btn.classList.add('launch-sync-running');
            btn.textContent = '■ Close Game';
            btn.disabled = false;
          } else {
            btn.classList.add('launch-sync-pending');
            btn.textContent = '▶ Launch';
            btn.disabled = true;
          }
        }
      });

      syncHomeButton();

      if (game.state !== 'idle' && game.activeVersion) {
        const sv = $('selectedVersion'), vd = $('versionDisplay'), vs = $('version');
        if (sv) sv.textContent = game.activeVersion;
        if (vd) vd.textContent = game.activeVersion;
        if (vs && vs.value !== game.activeVersion && [...vs.options].some(o => o.value === game.activeVersion)) {
          vs.value = game.activeVersion;
        }
      }
    } finally {
      observers.forEach(o => { try { o.observer.observe(o.target, { childList: true, subtree: true }); } catch {} });
      isSyncing = false;
    }
  };

  const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
  const clearLaunchTimer = () => { if (launchTimer) { clearTimeout(launchTimer); launchTimer = null; } };

  const resetIdle = () => {
    game.state = 'idle';
    game.isGameRunning = false;
    game.isLaunching = false;
    game.activePid = null;
    game.activeProfileId = null;
    game.activeVersion = null;
    stopPoll();
    clearLaunchTimer();
    applyState();
  };

  const startPoll = () => {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      if (game.state !== 'launching' && game.state !== 'running') { stopPoll(); return; }
      if (!game.activeVersion) return;
      try {
        const running = await api().isMinecraftRunning?.(game.activeVersion);
        if (running && game.state === 'launching') {
          setRunningState({ versionId: game.activeVersion });
        } else if (!running && (game.state === 'launching' || game.state === 'running')) {
          // Confirm against the main process before resetting so a stale
          // version/profile id can never clear a live game button.
          const current = await api().getGameStatus?.();
          if (current && current.success !== false && (current.isGameRunning || current.running)) {
            applyMainStatus(current);
          } else if (game.state === 'running') {
            resetIdle();
          }
        }
      } catch {}
    }, 1000);
  };

  const setLaunchingState = details => {
    clearLaunchTimer();
    game.state = 'launching';
    game.isLaunching = true;
    game.isGameRunning = false;
    game.activePid = details.pid || null;
    if (details.profileId) game.activeProfileId = details.profileId;
    else if (!game.activeProfileId) game.activeProfileId = resolveProfileIdForVersion(details.versionId || game.activeVersion);
    if (details.versionId) game.activeVersion = details.versionId;
    applyState();
    startPoll();
    launchTimer = setTimeout(() => { if (game.state === 'launching') resetIdle(); }, 60000);
  };

  const setRunningState = details => {
    clearLaunchTimer();
    game.state = 'running';
    game.isGameRunning = true;
    game.isLaunching = false;
    if (details.pid !== undefined && details.pid !== null) game.activePid = details.pid;
    if (details.profileId) game.activeProfileId = details.profileId;
    else if (!game.activeProfileId) game.activeProfileId = resolveProfileIdForVersion(details.versionId || game.activeVersion);
    if (details.versionId) game.activeVersion = details.versionId;
    startPoll();
    applyState();
  };

  const applyMainStatus = status => {
    if (!status || typeof status !== 'object') return;

    let next = String(status.state || '').toLowerCase();
    if (!next) {
      if (status.isGameRunning || status.running) next = 'running';
      else if (status.launching) next = 'launching';
      else next = 'stopped';
    }

    const details = {
      versionId: status.versionId || status.version || null,
      profileId: status.profileId || null,
      pid: status.pid !== undefined && status.pid !== null ? status.pid : null
    };

    if (next === 'launching') {
      if (game.state === 'running') return; // never downgrade a live game
      setLaunchingState(details);
    } else if (next === 'running') {
      setRunningState(details);
    } else if (next === 'stopping') {
      clearLaunchTimer();
      game.state = 'stopping';
      game.isGameRunning = false;
      game.isLaunching = false;
      if (details.pid !== null) game.activePid = details.pid;
      if (details.versionId) game.activeVersion = details.versionId;
      applyState();
    } else if (next === 'stopped' || next === 'idle' || next === 'exited' || next === 'failed') {
      if (game.state === 'idle') return;
      // Ignore a late stop event for an older game if a different game is
      // currently launching/running.
      if (
        next !== 'idle' &&
        game.state !== 'stopping' &&
        details.versionId &&
        game.activeVersion &&
        details.versionId !== game.activeVersion &&
        !(details.pid && game.activePid && details.pid === game.activePid)
      ) {
        return;
      }
      resetIdle();
    }
  };

  const beginLaunch = details => {
    if (!details) return Promise.resolve({ success: false, error: 'Missing launch details.' });
    if (game.state === 'running' || game.state === 'stopping') return Promise.resolve({ success: false });

    const versionId = details.versionId || $('version')?.value || game.activeVersion || null;
    const profileId = details.profileId || resolveProfileIdForVersion(versionId);

    setLaunchingState({ versionId, profileId, pid: null });

    const home = document.querySelector('[data-page="home"]');
    if (home) home.click();

    setTimeout(() => {
      if (game.state === 'launching') {
        syncHomeButton();
        applyState();
      }
    }, 0);

    const migrate = api().migrateProfilesBeforeLaunch;
    if (typeof migrate !== 'function') return Promise.resolve({ success: true });

    return Promise.resolve(migrate({ profileId }))
      .then(result => {
        if (!result || result.success === false) {
          throw new Error(result?.error || 'Profile migration failed before launch.');
        }
        if (Array.isArray(result.profiles)) {
          const updates = new Map(result.profiles.map(profile => [String(profile.id), profile]));
          const profiles = readProfiles().map(profile => {
            const update = updates.get(String(profile.id));
            if (!update) return profile;
            if (update.loader) profile.loader = update.loader;
            if (update.minecraftVersion) profile.minecraftVersion = update.minecraftVersion;
            if (update.versionId) {
              profile.versionId = update.versionId;
              profile.version = update.versionId;
            }
            return profile;
          });
          try {
            localStorage.setItem(SK, JSON.stringify(profiles));
            window.dispatchEvent(new Event('kai-profiles-updated'));
          } catch (error) {
            console.warn('[LaunchSync] Could not sync migrated profile metadata:', error);
          }
        }
        return result;
      })
      .catch(error => {
        console.error('[LaunchSync] Pre-launch profile migration failed:', error);
        launchFailed();
        throw error;
      });
  };

  const launchFailed = () => {
    if (game.state !== 'idle') resetIdle();
  };

  const stopGame = async () => {
    if (game.state === 'idle' || game.state === 'stopping') return;

    const versionToStop = game.activeVersion || null;
    const previousState = game.state;

    clearLaunchTimer();
    game.state = 'stopping';
    game.isGameRunning = false;
    game.isLaunching = false;
    applyState();

    let result = null;
    try {
      result = await api().stopMinecraft?.(versionToStop);
    } catch (e) {
      console.error('[LaunchSync] stop:', e);
    }

    if (!result || result.success === false) {
      try {
        const closeResult = await api().closeMinecraft?.(versionToStop);
        if (closeResult && closeResult.success !== false) result = closeResult;
      } catch (e) {
        console.error('[LaunchSync] close:', e);
      }
    }

    // A status event may already have reset us (or a new launch may have
    // started); only finish the stop flow if we are still stopping.
    if (game.state !== 'stopping') return;

    if (result?.success) {
      resetIdle();
      return;
    }

    try {
      const versionToCheck = result?.version || versionToStop;
      const stillRunning = await api().isMinecraftRunning?.(versionToCheck);
      if (game.state !== 'stopping') return;
      if (!stillRunning) {
        resetIdle();
        return;
      }
    } catch {}

    if (game.state !== 'stopping') return;

    // Could not stop the process: restore the Close Game state so the user
    // can try again instead of showing Launch while the game is alive.
    if (previousState === 'running') {
      game.state = 'running';
      game.isGameRunning = true;
      applyState();
    } else {
      resetIdle();
    }
  };

  const refreshFromMain = async () => {
    try {
      const status = await api().getGameStatus?.();
      if (status && status.success !== false) applyMainStatus(status);
    } catch {}
  };

  const setupStatus = () => {
    const listen = api().onGameStatus;
    if (typeof listen !== 'function') return;
    try {
      listen(status => applyMainStatus(status));
    } catch (e) {
      console.warn('[LaunchSync] Could not subscribe to game status:', e);
    }
  };

  document.addEventListener('click', event => {
    const homeBtn = event.target?.closest?.('#launchButton');
    const profileBtn = event.target?.closest?.('.profile-launch-button');

    // RUNNING: only convert the active card + Home button into Close Game.
    if (game.state === 'running') {
      const activeCard = profileBtn?.closest('.managed-profile-card');
      const isActiveClose = homeBtn || (activeCard && activeCard.getAttribute('data-profile-id') === game.activeProfileId);
      if (isActiveClose) {
        event.preventDefault();
        event.stopPropagation();
        stopGame();
        return;
      }
      if (profileBtn) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      return;
    }

    if (game.state === 'stopping') {
      if (homeBtn || profileBtn) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    // IDLE / LAUNCHING: the renderer calls kaiGameState.beginLaunch() at the
    // exact moment a launch actually starts, so there is no stale guessing
    // here and no duplicate launch trigger.
  }, true);

  document.addEventListener('click', event => {
    const pageBtn = event.target?.closest?.('[data-page]');
    if (!pageBtn) return;
    const pg = pageBtn.getAttribute('data-page');
    if ((pg === 'home' || pg === 'profiles') && game.state !== 'idle') {
      syncHomeButton();
      setTimeout(() => { if (!isSyncing && game.state !== 'idle') applyState(); }, 0);
    }
  });

  const setupObservers = () => {
    ['managedProfilesList', 'recentProfilesList'].forEach(id => {
      const t = $(id);
      if (!t) return;
      const o = new MutationObserver(() => {
        if (isSyncing || game.state === 'idle') return;
        setTimeout(() => { if (!isSyncing) applyState(); }, 0);
      });
      o.observe(t, { childList: true, subtree: true });
      observers.push({ observer: o, target: t });
    });
  };

  const setupExit = () => {
    const fn = api().onMinecraftExit;
    if (typeof fn !== 'function') return;
    fn(info => {
      if (game.state === 'idle') return;
      // A failed/duplicate launch attempt must never clear a live game.
      if (info?.launchFailed && game.state === 'running') return;
      const sameVersion = !info || !info.versionId || !game.activeVersion || info.versionId === game.activeVersion;
      const samePid = info && info.pid && game.activePid && info.pid === game.activePid;
      if (sameVersion || samePid || game.state === 'stopping') {
        resetIdle();
      }
    });
  };

  const init = () => {
    injectStyles();
    setupObservers();
    setupExit();
    setupStatus();
    refreshFromMain();
  };

  window.kaiGameState = {
    get state() { return game.state; },
    get isGameRunning() { return game.isGameRunning; },
    get isLaunching() { return game.isLaunching; },
    get activePid() { return game.activePid; },
    get activeProfileId() { return game.activeProfileId; },
    get activeVersion() { return game.activeVersion; },
    beginLaunch,
    launchFailed,
    stop: stopGame,
    refresh: refreshFromMain,
    sync: () => { applyState(); }
  };

  window.kaiSyncGameUI = () => {
    syncHomeButton();
    applyState();
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
