/* =========================================================
   KAILAUNCHER — NOTIFICATION CENTER
   Local activity feed behind the Home toolbar bell:
   sessions, profile changes and launcher updates.
   Stored in localStorage ('kai_notifications_v1').
   ========================================================= */
(() => {
    'use strict';

    if (window.kaiNotifications) return;

    const STORAGE_KEY = 'kai_notifications_v1';
    const MAX_ITEMS = 60;
    const MAX_BODY_LENGTH = 220;
    const PROFILE_GRACE_MS = 5000;
    const SESSION_DEDUPE_MS = 2000;

    const api = window.kaiLauncher || {};
    const $ = id => document.getElementById(id);

    const TYPE_ICONS = {
        system: 'ki-zap',
        start: 'ki-play-circle',
        session: 'ki-play',
        warning: 'ki-info',
        update: 'ki-download',
        profile: 'ki-layers',
        info: 'ki-info'
    };

    let state = { items: [] };
    let panel = null;
    let listEl = null;
    let subtitleEl = null;
    let markReadBtn = null;
    let clearBtn = null;
    let badgeEl = null;
    let isOpen = false;
    let openTimer = null;

    let previousGameState = null;
    let runningSince = 0;
    let runningVersion = '';
    let lastUserStopAt = 0;
    let lastSessionRecordedAt = 0;

    let lastProfilesRaw = '';
    let profileMap = new Map();
    let profilesBaselineReady = false;
    let profileWatchStartedAt = 0;

    const seenUpdateKeys = new Set();

    // =====================================================
    // STORAGE
    // =====================================================
    function createWelcomeItem() {
        return {
            id: 'kai-welcome-v1',
            type: 'system',
            title: 'Welcome to KaiLauncher',
            body: 'Launches, new profiles and update news will appear here. Press Ctrl+K to open the command palette.',
            ts: Date.now(),
            read: false,
            action: null
        };
    }

    function sanitizeItem(raw) {
        if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string' || !raw.title.trim()) {
            return null;
        }
        const type = TYPE_ICONS[raw.type] ? raw.type : 'info';
        let action = null;
        if (raw.action && typeof raw.action === 'object' && raw.action.kind) {
            action = {
                kind: String(raw.action.kind),
                page: raw.action.page ? String(raw.action.page) : undefined,
                label: raw.action.label ? String(raw.action.label) : undefined
            };
        }
        return {
            id: typeof raw.id === 'string' && raw.id ? raw.id : `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            type,
            title: String(raw.title).slice(0, 120),
            body: typeof raw.body === 'string' ? raw.body.slice(0, MAX_BODY_LENGTH) : '',
            ts: Number(raw.ts) || Date.now(),
            read: Boolean(raw.read),
            action
        };
    }

    function readState() {
        let raw;
        try {
            raw = localStorage.getItem(STORAGE_KEY);
        } catch (error) {
            return null;
        }
        if (!raw) return null;
        try {
            const parsed = JSON.parse(raw);
            const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
            return {
                items: list.map(sanitizeItem).filter(Boolean).slice(0, MAX_ITEMS)
            };
        } catch (error) {
            return { items: [] };
        }
    }

    function saveState() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, items: state.items.slice(0, MAX_ITEMS) }));
        } catch (error) {
            /* storage unavailable — keep in-memory */
        }
    }

    // =====================================================
    // HELPERS
    // =====================================================
    function unreadCount() {
        return state.items.reduce((count, item) => count + (item.read ? 0 : 1), 0);
    }

    function formatRelative(ts) {
        const diff = Math.max(0, Date.now() - (Number(ts) || 0));
        const seconds = Math.floor(diff / 1000);
        if (seconds < 45) return 'Just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        if (days < 7) return `${days}d ago`;
        try {
            return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        } catch (error) {
            return `${days}d ago`;
        }
    }

    function formatDuration(ms) {
        const value = Number(ms) || 0;
        if (value <= 0) return '';
        const minutes = Math.floor(value / 60000);
        if (minutes < 1) return 'less than a minute';
        const hours = Math.floor(minutes / 60);
        return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
    }

    function openPage(page) {
        const target = document.querySelector(`.icon-rail [data-page="${page}"]`)
            || document.querySelector(`.profile-sidebar [data-page="${page}"]`)
            || document.querySelector(`[data-page="${page}"]`);
        if (target) {
            target.click();
            return;
        }
        document.querySelectorAll('.page').forEach(section => {
            section.classList.toggle('active', section.id === page);
        });
        document.querySelectorAll('[data-page]').forEach(button => {
            button.classList.toggle('active', button.dataset.page === page);
        });
    }

    function profileNameForVersion(versionId) {
        try {
            const profiles = window.kaiProfileStore?.getProfiles?.() || [];
            if (!Array.isArray(profiles)) return '';
            const activeId = window.kaiGameState?.activeProfileId
                || localStorage.getItem('kai_active_profile')
                || '';
            const version = String(versionId || '');
            const matchesVersion = profile => {
                const launchVersion = String(profile?.versionId || profile?.version || profile?.minecraftVersion || '');
                return !version || launchVersion === version || profile?.version === version;
            };
            const active = profiles.find(profile => profile?.id === activeId && matchesVersion(profile));
            if (active) return String(active.name || '');
            if (!version) {
                const selected = profiles.find(profile => profile?.id === activeId);
                if (selected) return String(selected.name || '');
            }
            const match = profiles.find(profile => matchesVersion(profile) && (profile?.versionId || profile?.version) === version)
                || (version ? profiles.find(matchesVersion) : null);
            return match ? String(match.name || '') : '';
        } catch (error) {
            return '';
        }
    }

    // =====================================================
    // PUBLIC ADD / READ / CLEAR
    // =====================================================
    function add(entry) {
        if (!entry || !entry.title) return null;
        const item = sanitizeItem({
            id: entry.id || `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            type: entry.type,
            title: entry.title,
            body: entry.body,
            ts: entry.ts || Date.now(),
            read: entry.read,
            action: entry.action
        });
        if (!item) return null;

        state.items.unshift(item);
        if (state.items.length > MAX_ITEMS) state.items.length = MAX_ITEMS;
        saveState();
        renderAll();
        window.dispatchEvent(new CustomEvent('kai-notification-added', {
            detail: { id: item.id, type: item.type }
        }));
        return item;
    }

    function markRead(id) {
        const item = state.items.find(entry => entry.id === id);
        if (!item || item.read) return;
        item.read = true;
        saveState();
        renderAll();
    }

    function markAllRead() {
        let changed = false;
        state.items.forEach(item => {
            if (!item.read) {
                item.read = true;
                changed = true;
            }
        });
        if (!changed) return;
        saveState();
        renderAll();
    }

    function removeItem(id) {
        const next = state.items.filter(item => item.id !== id);
        if (next.length === state.items.length) return;
        state.items = next;
        saveState();
        renderAll();
    }

    function clearAll() {
        if (!state.items.length) return;
        state.items = [];
        saveState();
        renderAll();
    }

    function runAction(item) {
        const action = item?.action;
        if (!action) return;
        if (action.kind === 'installUpdate') {
            try {
                api.installUpdate?.();
            } catch (error) {
                console.warn('[Notifications] Could not install update:', error);
            }
            return;
        }
        if (action.kind === 'openPage' && action.page) {
            openPage(action.page);
        }
    }

    // =====================================================
    // UI — BADGE
    // =====================================================
    function renderBadge() {
        const button = $('notificationsButton');
        if (!button) return;

        if (!badgeEl || !button.contains(badgeEl)) {
            badgeEl = document.createElement('span');
            badgeEl.id = 'kaiNotifBadge';
            badgeEl.className = 'kai-notif-badge';
            badgeEl.setAttribute('aria-hidden', 'true');
            button.appendChild(badgeEl);
        }

        const count = unreadCount();
        badgeEl.hidden = count === 0;
        badgeEl.textContent = count > 9 ? '9+' : String(count);
        button.classList.toggle('has-unread', count > 0);
        const label = count > 0 ? `Notifications (${count} unread)` : 'Notifications';
        button.title = label;
        button.setAttribute('aria-label', label);
    }

    // =====================================================
    // UI — PANEL
    // =====================================================
    function ensurePanel() {
        if (panel && panel.isConnected) return panel;

        panel = document.createElement('div');
        panel.id = 'kaiNotifPanel';
        panel.className = 'kai-notif-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Notifications');
        panel.hidden = true;

        const head = document.createElement('div');
        head.className = 'kai-notif-head';

        const heading = document.createElement('div');
        heading.className = 'kai-notif-heading';

        const headingIcon = document.createElement('span');
        headingIcon.className = 'kai-notif-heading-icon';
        headingIcon.setAttribute('aria-hidden', 'true');
        const headingGlyph = document.createElement('i');
        headingGlyph.className = 'ki ki-bell';
        headingIcon.appendChild(headingGlyph);

        const headingText = document.createElement('div');
        headingText.className = 'kai-notif-heading-text';
        const headingTitle = document.createElement('strong');
        headingTitle.textContent = 'Notifications';
        subtitleEl = document.createElement('span');
        subtitleEl.id = 'kaiNotifSubtitle';
        subtitleEl.textContent = 'All caught up';
        headingText.append(headingTitle, subtitleEl);
        heading.append(headingIcon, headingText);

        markReadBtn = document.createElement('button');
        markReadBtn.id = 'kaiNotifMarkRead';
        markReadBtn.type = 'button';
        markReadBtn.className = 'kai-notif-textbtn';
        markReadBtn.textContent = 'Mark all read';
        markReadBtn.addEventListener('click', markAllRead);

        head.append(heading, markReadBtn);

        listEl = document.createElement('div');
        listEl.id = 'kaiNotifList';
        listEl.className = 'kai-notif-list';
        listEl.setAttribute('role', 'log');
        listEl.setAttribute('aria-live', 'polite');

        listEl.addEventListener('click', event => {
            const actionButton = event.target?.closest?.('.kai-notif-item-action');
            if (actionButton) {
                event.stopPropagation();
                const itemEl = actionButton.closest('.kai-notif-item');
                const item = state.items.find(entry => entry.id === itemEl?.dataset.id);
                if (item) {
                    markRead(item.id);
                    close();
                    runAction(item);
                }
                return;
            }
            const itemEl = event.target?.closest?.('.kai-notif-item');
            if (itemEl?.dataset.id) markRead(itemEl.dataset.id);
        });

        const foot = document.createElement('div');
        foot.className = 'kai-notif-foot';
        const footNote = document.createElement('span');
        footNote.className = 'kai-notif-foot-note';
        footNote.textContent = 'Stored on this device';
        clearBtn = document.createElement('button');
        clearBtn.id = 'kaiNotifClear';
        clearBtn.type = 'button';
        clearBtn.className = 'kai-notif-textbtn kai-notif-textbtn-danger';
        clearBtn.textContent = 'Clear all';
        clearBtn.addEventListener('click', clearAll);
        foot.append(footNote, clearBtn);

        panel.append(head, listEl, foot);
        document.body.appendChild(panel);
        return panel;
    }

    function buildItemElement(item) {
        const element = document.createElement('article');
        element.className = `kai-notif-item type-${item.type}${item.read ? '' : ' is-unread'}`;
        element.dataset.id = item.id;

        const icon = document.createElement('span');
        icon.className = 'kai-notif-item-icon';
        icon.setAttribute('aria-hidden', 'true');
        const glyph = document.createElement('i');
        glyph.className = `ki ${TYPE_ICONS[item.type] || 'ki-info'}`;
        icon.appendChild(glyph);

        const body = document.createElement('div');
        body.className = 'kai-notif-item-body';

        const top = document.createElement('div');
        top.className = 'kai-notif-item-top';

        const title = document.createElement('strong');
        title.className = 'kai-notif-item-title';
        title.textContent = item.title;

        const time = document.createElement('time');
        time.className = 'kai-notif-item-time';
        time.dataset.ts = String(item.ts);
        time.textContent = formatRelative(item.ts);
        try {
            time.dateTime = new Date(item.ts).toISOString();
            time.title = new Date(item.ts).toLocaleString();
        } catch (error) {
            /* ignore */
        }

        top.append(title, time);
        body.appendChild(top);

        if (item.body) {
            const text = document.createElement('p');
            text.className = 'kai-notif-item-text';
            text.textContent = item.body;
            body.appendChild(text);
        }

        if (item.action?.kind) {
            const actionButton = document.createElement('button');
            actionButton.type = 'button';
            actionButton.className = 'kai-notif-item-action';
            actionButton.textContent = item.action.label
                || (item.action.kind === 'installUpdate' ? 'Restart & install' : 'Open');
            body.appendChild(actionButton);
        }

        const dot = document.createElement('span');
        dot.className = 'kai-notif-item-dot';
        dot.setAttribute('aria-hidden', 'true');

        element.append(icon, body, dot);
        return element;
    }

    function renderPanel() {
        if (!panel) return;
        const count = unreadCount();
        const total = state.items.length;

        if (subtitleEl) {
            if (count > 0) subtitleEl.textContent = `${count} unread · ${total} total`;
            else if (total > 0) subtitleEl.textContent = `All caught up · ${total} total`;
            else subtitleEl.textContent = 'No notifications yet';
        }

        if (markReadBtn) markReadBtn.hidden = count === 0;
        if (clearBtn) clearBtn.disabled = total === 0;

        listEl.replaceChildren();

        if (!total) {
            const empty = document.createElement('div');
            empty.className = 'kai-notif-empty';
            const emptyIcon = document.createElement('span');
            emptyIcon.className = 'kai-notif-empty-icon';
            emptyIcon.setAttribute('aria-hidden', 'true');
            const emptyGlyph = document.createElement('i');
            emptyGlyph.className = 'ki ki-bell';
            emptyIcon.appendChild(emptyGlyph);
            const emptyTitle = document.createElement('strong');
            emptyTitle.textContent = 'You’re all caught up';
            const emptyText = document.createElement('p');
            emptyText.textContent = 'Launches, new profiles and update news will show up here.';
            empty.append(emptyIcon, emptyTitle, emptyText);
            listEl.appendChild(empty);
            return;
        }

        const fragment = document.createDocumentFragment();
        state.items.forEach(item => fragment.appendChild(buildItemElement(item)));
        listEl.appendChild(fragment);
    }

    function refreshTimes() {
        if (!listEl) return;
        listEl.querySelectorAll('time[data-ts]').forEach(time => {
            time.textContent = formatRelative(Number(time.dataset.ts));
        });
    }

    function renderAll() {
        renderBadge();
        if (isOpen) renderPanel();
    }

    // =====================================================
    // PANEL POSITION + OPEN / CLOSE
    // =====================================================
    function positionPanel() {
        const button = $('notificationsButton');
        if (!panel || !isOpen) return;
        const rect = button?.getBoundingClientRect?.();
        if (!button || !rect || (rect.width === 0 && rect.height === 0)) {
            close();
            return;
        }

        const margin = 12;
        const width = Math.min(348, Math.max(240, window.innerWidth - margin * 2));
        let left = rect.right - width;
        left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
        const top = Math.max(margin, Math.round(rect.bottom + 10));
        const maxHeight = Math.max(190, Math.min(440, window.innerHeight - top - margin));

        panel.style.width = `${Math.round(width)}px`;
        panel.style.left = `${Math.round(left)}px`;
        panel.style.top = `${top}px`;
        panel.style.maxHeight = `${Math.round(maxHeight)}px`;
    }

    function onDocPointerDown(event) {
        if (!isOpen || !panel) return;
        if (panel.contains(event.target)) return;
        if ($('notificationsButton')?.contains(event.target)) return;
        close();
    }

    function onDocKeydown(event) {
        if (event.key !== 'Escape' || !isOpen) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        const button = $('notificationsButton');
        if (button) {
            try {
                button.focus({ preventScroll: true });
            } catch (error) {
                /* ignore */
            }
        }
    }

    function onWindowResize() {
        positionPanel();
    }

    function onWindowScroll(event) {
        if (!isOpen) return;
        if (event.target && panel && panel.contains(event.target)) return;
        positionPanel();
    }

    function open() {
        ensurePanel();
        if (isOpen) return;
        window.kaiCommandPalette?.close?.();
        isOpen = true;
        renderPanel();
        positionPanel();
        panel.hidden = false;
        document.addEventListener('pointerdown', onDocPointerDown, true);
        document.addEventListener('keydown', onDocKeydown, true);
        window.addEventListener('resize', onWindowResize);
        window.addEventListener('scroll', onWindowScroll, true);
        if (openTimer) clearInterval(openTimer);
        openTimer = setInterval(refreshTimes, 30000);
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        if (panel) panel.hidden = true;
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        document.removeEventListener('keydown', onDocKeydown, true);
        window.removeEventListener('resize', onWindowResize);
        window.removeEventListener('scroll', onWindowScroll, true);
        if (openTimer) {
            clearInterval(openTimer);
            openTimer = null;
        }
    }

    function toggle() {
        if (isOpen) close();
        else open();
    }

    // =====================================================
    // EVENT RECORDING — GAME SESSIONS
    // =====================================================
    function isUserStopInProgress() {
        const state = String(window.kaiGameState?.state || '');
        return state === 'stopping' || (lastUserStopAt > 0 && Date.now() - lastUserStopAt < 10000);
    }

    function finishSession({ version, durationMs, code, signal, userInitiated = false }) {
        const now = Date.now();
        if (now - lastSessionRecordedAt < SESSION_DEDUPE_MS) return;
        lastSessionRecordedAt = now;

        const cleanVersion = String(version || '').trim();
        const name = profileNameForVersion(cleanVersion);
        const durationText = formatDuration(durationMs);
        const unexpected = !userInitiated && !signal && code !== 0 && code !== null && code !== undefined;

        if (unexpected) {
            const subject = name || cleanVersion || 'Minecraft';
            add({
                type: 'warning',
                title: 'Minecraft closed unexpectedly',
                body: `${subject} exited with code ${code}${durationText ? ` after ${durationText}` : ''}.`
            });
            return;
        }

        const parts = [];
        if (name) parts.push(name);
        if (cleanVersion && cleanVersion !== name) parts.push(cleanVersion);
        if (durationText) parts.push(`Played for ${durationText}`);
        add({
            type: 'session',
            title: 'Session ended',
            body: parts.length ? parts.join(' · ') : 'Minecraft closed.'
        });
    }

    function handleMinecraftExit(info) {
        if (!info || typeof info !== 'object') return;

        if (info.launchFailed) {
            runningSince = 0;
            runningVersion = '';
            lastUserStopAt = 0;
            const version = String(info.version || info.versionId || '').trim();
            const name = profileNameForVersion(version);
            const errorText = String(info.error || '').trim().slice(0, 150);
            add({
                type: 'warning',
                title: 'Launch failed',
                body: `${name || version || 'Minecraft'} could not start.${errorText ? ` ${errorText}` : ''}`
            });
            return;
        }

        const version = String(info.version || info.versionId || window.kaiGameState?.activeVersion || runningVersion || '').trim();
        let durationMs = Number(info.durationMs) || 0;
        if (!durationMs && runningSince) durationMs = Date.now() - runningSince;
        runningSince = 0;
        runningVersion = '';
        const userInitiated = info.stoppedByUser === true || isUserStopInProgress();
        lastUserStopAt = 0;
        finishSession({ version, durationMs, code: info.code, signal: info.signal, userInitiated });
    }

    function syncGameState() {
        const game = window.kaiGameState;
        if (!game) return;
        const currentState = String(game.state || 'idle');
        if (currentState === previousGameState) return;
        const previousState = previousGameState;
        previousGameState = currentState;

        // Closing via the launcher passes through "stopping". Remember it so
        // the exit is not reported as a crash, and wait for "idle" (or the
        // exit event) before closing out the session.
        if (currentState === 'stopping') {
            lastUserStopAt = Date.now();
            return;
        }

        if (currentState === 'running' && previousState !== 'running' && previousState !== 'stopping') {
            runningSince = Date.now();
            lastUserStopAt = 0;
            const version = String(game.activeVersion || '').trim();
            runningVersion = version;
            const name = profileNameForVersion(version);
            const parts = [];
            if (name) parts.push(name);
            if (version && version !== name) parts.push(version);
            add({
                type: 'start',
                title: 'Minecraft is running',
                body: parts.length ? parts.join(' · ') : 'Your game session has started.',
                ts: runningSince
            });
            return;
        }

        if (currentState === 'idle' && (previousState === 'running' || previousState === 'stopping') && runningSince) {
            const version = runningVersion;
            const durationMs = Date.now() - runningSince;
            runningSince = 0;
            runningVersion = '';
            lastUserStopAt = 0;
            finishSession({ version, durationMs, code: 0, signal: null, userInitiated: true });
        }
    }

    // =====================================================
    // EVENT RECORDING — PROFILE LIBRARY
    // =====================================================
    function syncProfiles() {
        let raw = '[]';
        try {
            raw = localStorage.getItem('kai_profiles') || '[]';
        } catch (error) {
            return;
        }
        if (raw === lastProfilesRaw) return;

        const isBaseline = !profilesBaselineReady;
        lastProfilesRaw = raw;
        profilesBaselineReady = true;

        let profiles = [];
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) profiles = parsed.filter(profile => profile && profile.id);
        } catch (error) {
            return;
        }

        const nextMap = new Map();
        profiles.forEach(profile => {
            nextMap.set(String(profile.id), String(profile.name || profile.version || 'Profile'));
        });

        const inGraceWindow = Date.now() - profileWatchStartedAt < PROFILE_GRACE_MS;
        if (!isBaseline && !inGraceWindow) {
            for (const [id, name] of nextMap) {
                if (!profileMap.has(id)) {
                    add({
                        type: 'profile',
                        title: 'Profile created',
                        body: `${name} is ready in your library.`,
                        action: { kind: 'openPage', page: 'profiles', label: 'Open profiles' }
                    });
                }
            }
            for (const [id, name] of profileMap) {
                if (!nextMap.has(id)) {
                    add({
                        type: 'profile',
                        title: 'Profile removed',
                        body: `${name} was removed from your library.`
                    });
                }
            }
        }

        profileMap = nextMap;
    }

    // =====================================================
    // EVENT RECORDING — UPDATER
    // =====================================================
    function handleUpdateStatus(status) {
        if (!status || typeof status !== 'object') return;
        const updaterState = String(status.state || '').toLowerCase();
        const version = String(status.version || '').trim();

        if (updaterState === 'available') {
            const key = `available:${version}`;
            if (seenUpdateKeys.has(key)) return;
            seenUpdateKeys.add(key);
            add({
                type: 'update',
                title: 'Update available',
                body: `KaiLauncher ${version || 'update'} is available to download. Use the update popup to get it.`
            });
        } else if (updaterState === 'downloaded') {
            const key = `downloaded:${version}`;
            if (seenUpdateKeys.has(key)) return;
            seenUpdateKeys.add(key);
            add({
                type: 'update',
                title: 'Update ready to install',
                body: `KaiLauncher ${version || 'update'} has been downloaded. Restart to finish installing.`,
                action: { kind: 'installUpdate', label: 'Restart & install' }
            });
        }
    }

    // =====================================================
    // INIT
    // =====================================================
    function init() {
        const stored = readState();
        if (stored) {
            state = stored;
        } else {
            state = { items: [createWelcomeItem()] };
            saveState();
        }

        profileWatchStartedAt = Date.now();
        previousGameState = String(window.kaiGameState?.state || 'idle');
        if (previousGameState === 'running') {
            runningSince = Date.now();
            runningVersion = String(window.kaiGameState?.activeVersion || '').trim();
        }

        ensurePanel();
        renderAll();
        syncProfiles();

        api.onMinecraftExit?.(handleMinecraftExit);
        api.onUpdateStatus?.(handleUpdateStatus);

        window.addEventListener('storage', event => {
            if (event.key !== STORAGE_KEY && event.key !== null) return;
            const next = readState();
            if (!next) return;
            state = next;
            renderAll();
        });

        setInterval(() => {
            syncGameState();
            syncProfiles();
        }, 1000);
    }

    window.kaiNotifications = {
        open,
        close,
        toggle,
        add,
        list: () => state.items.slice(),
        unreadCount,
        markRead,
        markAllRead,
        remove: removeItem,
        clearAll
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
