/* =========================================================
   KAILAUNCHER — COMMAND PALETTE (Ctrl+K)
   Quick search over pages, profiles, installed versions,
   settings categories and launcher actions. Purely additive:
   every entry calls the same DOM controls the UI already uses.
   ========================================================= */
(() => {
    'use strict';

    if (window.kaiCommandPalette) return;

    const $ = id => document.getElementById(id);

    const MAX_RESULTS = 50;

    const PAGE_INFO = {
        home: { label: 'Home', subtitle: 'Hero launch, recently played and activity', icon: 'ki-home' },
        versions: { label: 'Versions', subtitle: 'Browse and install Minecraft versions', icon: 'ki-layers' },
        java: { label: 'Java', subtitle: 'Check your Java runtime setup', icon: 'ki-coffee' },
        skins: { label: 'Skins', subtitle: 'Manage skins and the character preview', icon: 'ki-shirt' },
        modrinth: { label: 'Modrinth', subtitle: 'Discover mods and modpacks', icon: 'ki-package' },
        settings: { label: 'Settings', subtitle: 'Launcher, Java, appearance and game options', icon: 'ki-sliders' },
        friends: { label: 'Friends', subtitle: 'Friends list and multiplayer invites', icon: 'ki-users' },
        profiles: { label: 'Profiles', subtitle: 'All of your game profiles', icon: 'ki-grid' }
    };

    const GROUP_TAGS = {
        action: 'Action',
        page: 'Page',
        profile: 'Profile',
        setting: 'Setting',
        version: 'Version'
    };

    let overlay = null;
    let panel = null;
    let input = null;
    let listEl = null;
    let emptyEl = null;
    let emptyQueryEl = null;
    let countEl = null;

    let isOpen = false;
    let results = [];
    let activeIndex = 0;
    let previousFocus = null;

    // =====================================================
    // SMALL HELPERS
    // =====================================================
    function normalize(value) {
        return String(value ?? '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function formatLoaderName(loader) {
        const value = String(loader || '').trim().toLowerCase();
        if (!value || value === 'vanilla') return 'Vanilla';
        if (value === 'neoforge') return 'NeoForge';
        if (value === 'optifine') return 'OptiFine';
        if (value === 'labymod') return 'LabyMod';
        if (value === 'modpack' || value === 'mrpack' || value === 'modrinth') return 'Modpack';
        return value.charAt(0).toUpperCase() + value.slice(1);
    }

    function fuzzyScore(query, text) {
        if (!query) return 0;
        const hay = normalize(text);
        const needle = normalize(query);
        if (!hay || !needle) return -1;

        const direct = hay.indexOf(needle);
        if (direct !== -1) {
            let score = 140 - Math.min(direct, 40);
            if (direct === 0) score += 42;
            else if (/[\s\-_/·:]/.test(hay.charAt(direct - 1))) score += 26;
            if (hay.length === needle.length) score += 30;
            return score + needle.length;
        }

        let hayIndex = 0;
        let needleIndex = 0;
        let score = 0;
        let streak = 0;
        let first = -1;
        let previous = -2;

        while (hayIndex < hay.length && needleIndex < needle.length) {
            if (hay[hayIndex] === needle[needleIndex]) {
                if (first < 0) first = hayIndex;
                if (hayIndex === previous + 1) {
                    streak += 1;
                    score += 6 + streak * 2;
                } else {
                    streak = 0;
                    score += 2;
                }
                if (hayIndex === 0 || /[\s\-_/·:]/.test(hay.charAt(hayIndex - 1))) {
                    score += 5;
                }
                previous = hayIndex;
                needleIndex += 1;
            }
            hayIndex += 1;
        }

        if (needleIndex < needle.length) return -1;

        // Reject loose "letters scattered somewhere in the text" matches.
        // Without this, long descriptions and keywords match almost any query.
        const span = previous - first + 1;
        const maxSlack = Math.max(2, Math.ceil(needle.length * 0.8));
        if (span - needle.length > maxSlack) return -1;

        score -= Math.min(first, 24) * 0.5;
        return Math.max(1, score);
    }

    function scoreItem(query, item) {
        const q = normalize(query).trim();
        if (!q) return 100000 - (item.priority || 0);

        const label = normalize(item.label);
        const subtitle = item.subtitle ? normalize(item.subtitle) : '';
        const keywords = (item.keywords || []).map(normalize).filter(Boolean);
        const tokens = q.split(/\s+/).filter(Boolean);
        let total = 0;

        for (const token of tokens) {
            let best = -1;

            // Score each field on its own so a token can't match by picking
            // letters across a label/subtitle/keyword boundary.
            const labelScore = fuzzyScore(token, label);
            if (labelScore >= 0) best = labelScore + 30;

            if (subtitle) {
                const subtitleScore = fuzzyScore(token, subtitle);
                if (subtitleScore >= 0) best = Math.max(best, subtitleScore * 0.72);
            }

            for (const keyword of keywords) {
                const keywordScore = fuzzyScore(token, keyword);
                if (keywordScore >= 0) best = Math.max(best, keywordScore * 0.8);
            }

            if (best < 0) return -1;
            total += best;
        }

        if (label === q) total += 90;
        else if (label.startsWith(q)) total += 45;

        return total;
    }

    // =====================================================
    // NAVIGATION ACTIONS (reuse existing click handlers)
    // =====================================================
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

    function openSettingsCategory(categoryId) {
        openPage('settings');
        const buttons = Array.from(document.querySelectorAll('#settingsNav [data-settings-category]'));
        const target = buttons.find(button => button.dataset.settingsCategory === categoryId);
        if (target) target.click();
    }

    function applyVersionToMainSelect(versionId, addIfMissing = false) {
        if (!versionId) return false;
        const select = $('version');
        if (!select) return false;
        const exists = Array.from(select.options).some(option => option.value === versionId);
        if (!exists) {
            if (!addIfMissing) return false;
            const option = document.createElement('option');
            option.value = versionId;
            option.textContent = versionId;
            select.appendChild(option);
        }
        if (select.value !== versionId) {
            select.value = versionId;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return true;
    }

    function selectProfileFromPalette(profile) {
        if (!profile) return;
        const store = window.kaiProfileStore;
        try {
            if (store && typeof store.selectProfile === 'function') {
                store.selectProfile(profile.id);
            }
        } catch (error) {
            console.warn('[CommandPalette] Could not select profile:', error);
        }
        const launchVersion = String(
            profile.versionId || profile.version || profile.minecraftVersion || ''
        ).trim();
        applyVersionToMainSelect(launchVersion, true);
        openPage('home');
    }

    function homeMessage(text) {
        const message = $('message');
        if (message) message.textContent = text;
    }

    // =====================================================
    // ITEM COLLECTION (fresh on every render so state is current)
    // =====================================================
    function collectActions() {
        const items = [];
        const launchButton = $('launchButton');
        const gameState = String(window.kaiGameState?.state || 'idle');

        if (gameState === 'running') {
            items.push({
                group: 'action',
                icon: 'ki-square',
                label: 'Close Game',
                subtitle: 'Stop the running Minecraft session',
                keywords: ['stop', 'close', 'quit', 'kill', 'minecraft', 'game'],
                priority: 1,
                run: () => window.kaiGameState?.stop?.()
            });
        } else {
            const launching = gameState === 'launching' || gameState === 'stopping';
            const disabled = !launchButton || launchButton.disabled || launching;
            items.push({
                group: 'action',
                icon: 'ki-play',
                label: launching ? (gameState === 'stopping' ? 'Closing Game...' : 'Launching Minecraft...') : 'Launch Minecraft',
                subtitle: disabled && !launching ? 'Sign in with Microsoft to launch' : 'Start the selected version',
                keywords: ['play', 'start', 'run', 'game', 'minecraft', 'launch'],
                priority: 1,
                run: () => {
                    if (!launchButton) return;
                    if (!launchButton.disabled) {
                        launchButton.click();
                    } else {
                        openPage('home');
                        homeMessage('Sign in with Microsoft to launch Minecraft.');
                    }
                }
            });
        }

        items.push({
            group: 'action',
            icon: 'ki-plus',
            label: 'Create Game',
            subtitle: 'Create a new profile with its own folder and settings',
            keywords: ['new', 'profile', 'instance', 'add', 'game'],
            priority: 2,
            run: () => ($('createGameToolbarButton') || $('openCreateGameButton'))?.click()
        });

        items.push({
            group: 'action',
            icon: 'ki-bell',
            label: 'Open Notifications',
            subtitle: 'Recent launches, profile changes and updates',
            keywords: ['alerts', 'feed', 'activity', 'bell'],
            priority: 3,
            run: () => window.kaiNotifications?.open?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-palette',
            label: 'Change Theme',
            subtitle: 'Open the theme picker',
            keywords: ['appearance', 'color', 'style', 'skin', 'look'],
            priority: 4,
            run: () => {
                const button = $('openThemePicker');
                if (button) button.click();
                else openPage('settings');
            }
        });

        items.push({
            group: 'action',
            icon: 'ki-layout',
            label: 'Accent Color',
            subtitle: 'Pick a highlight color for buttons and icons',
            keywords: ['theme', 'color', 'highlight', 'accent'],
            priority: 5,
            run: () => window.kaiExtras?.showTheme?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-refresh',
            label: 'Refresh Skin Preview',
            subtitle: 'Reload your Minecraft skin in the hero preview',
            keywords: ['skin', 'character', 'preview', 'reload', 'render'],
            priority: 6,
            run: () => window.kaiRefreshSkinProfile?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-zap',
            label: 'Show Another Tip',
            subtitle: 'Cycle the Tip of the Day in the sidebar',
            keywords: ['tip', 'hint', 'sidebar', 'daily'],
            priority: 7,
            run: () => $('sidebarTipNextButton')?.click()
        });

        items.push({
            group: 'action',
            icon: 'ki-plug',
            label: 'Manage Mods',
            subtitle: 'View, enable or remove mods for the selected profile',
            keywords: ['mod', 'mods', 'plug', 'addon', 'fabric', 'forge'],
            priority: 8,
            run: () => window.kaiExtras?.showMods?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-image',
            label: 'Screenshots',
            subtitle: 'Browse screenshots captured in game',
            keywords: ['capture', 'photos', 'gallery', 'f2'],
            priority: 9,
            run: () => window.kaiExtras?.showScreenshots?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-globe',
            label: 'Servers — Quick Join',
            subtitle: 'Save servers and join them right after launch',
            keywords: ['server', 'multiplayer', 'ip', 'address', 'join'],
            priority: 10,
            run: () => window.kaiExtras?.showServers?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-terminal',
            label: 'Launch Log',
            subtitle: 'Read the latest Minecraft launch output',
            keywords: ['log', 'debug', 'console', 'output', 'error'],
            priority: 11,
            run: () => window.kaiExtras?.showLog?.()
        });

        items.push({
            group: 'action',
            icon: 'ki-download',
            label: 'Check for Updates',
            subtitle: 'See if a newer KaiLauncher version is available',
            keywords: ['update', 'upgrade', 'version', 'new'],
            priority: 12,
            run: () => window.kaiExtras?.checkUpdates?.()
        });

        return items;
    }

    function collectPages() {
        const items = [];
        const seen = new Set();

        document.querySelectorAll('[data-page]').forEach(button => {
            const page = String(button.dataset.page || '').trim();
            if (!page || seen.has(page)) return;
            if (!document.getElementById(page) && !PAGE_INFO[page]) return;
            seen.add(page);

            const info = PAGE_INFO[page] || {
                label: String(button.dataset.label || page).trim() || page,
                subtitle: 'Open page',
                icon: 'ki-grid'
            };

            items.push({
                group: 'page',
                icon: info.icon,
                label: info.label,
                subtitle: info.subtitle,
                keywords: ['page', 'tab', 'go', 'open', page, info.label],
                priority: 20,
                run: () => openPage(page)
            });
        });

        return items;
    }

    function collectProfiles() {
        const items = [];
        let profiles = [];
        try {
            const list = window.kaiProfileStore?.getProfiles?.();
            if (Array.isArray(list)) profiles = list;
        } catch (error) {
            profiles = [];
        }
        if (!profiles.length) return items;

        let selectedId = '';
        try {
            selectedId = localStorage.getItem('kai_active_profile') || '';
            const selected = window.kaiProfileStore?.getSelectedProfile?.(profiles);
            if (selected?.id) selectedId = selected.id;
        } catch (error) {
            /* ignore */
        }

        profiles.forEach(profile => {
            if (!profile || !profile.id) return;
            const isActive = profile.id === selectedId;
            const loader = formatLoaderName(profile.loader);
            const version = String(profile.minecraftVersion || profile.version || profile.versionId || '').trim();
            const meta = [loader, version].filter(Boolean).join(' · ');

            items.push({
                group: 'profile',
                icon: 'ki-layers',
                label: String(profile.name || 'Profile'),
                subtitle: meta ? `${meta} · ${isActive ? 'Current profile' : 'Switch profile'}` : (isActive ? 'Current profile' : 'Switch profile'),
                keywords: ['profile', 'instance', 'game', profile.loader || '', profile.minecraftVersion || '', profile.version || '', profile.versionId || ''],
                priority: 30,
                run: () => selectProfileFromPalette(profile)
            });
        });

        return items;
    }

    function collectSettingsCategories() {
        const items = [];
        document.querySelectorAll('#settingsNav [data-settings-category]').forEach(button => {
            const category = String(button.dataset.settingsCategory || '').trim();
            if (!category) return;

            const label = String(button.textContent || '').replace(/\s+/g, ' ').trim() || category;
            const groupHeading = String(
                button.closest('.settings-nav-group')?.querySelector('.settings-nav-heading')?.textContent || ''
            ).trim();
            const iconEl = button.querySelector('.settings-nav-icon .ki');
            const iconClass = iconEl
                ? Array.from(iconEl.classList).find(name => name.startsWith('ki-')) || 'ki-sliders'
                : 'ki-sliders';

            items.push({
                group: 'setting',
                icon: iconClass,
                label,
                subtitle: groupHeading ? `Settings · ${groupHeading}` : 'Settings category',
                keywords: ['settings', 'preferences', 'option', 'category', category],
                priority: 40,
                run: () => openSettingsCategory(category)
            });
        });
        return items;
    }

    function collectVersions() {
        const items = [];
        const select = $('version');
        if (!select) return items;

        Array.from(select.options).forEach(option => {
            const value = String(option.value || '').trim();
            if (!value) return;
            const label = String(option.textContent || value).trim() || value;
            items.push({
                group: 'version',
                icon: 'ki-layers',
                label,
                subtitle: 'Switch the selected version',
                keywords: ['version', 'minecraft', 'select', value],
                priority: 50,
                run: () => {
                    applyVersionToMainSelect(value, false);
                    openPage('home');
                }
            });
        });

        return items;
    }

    function collectItems() {
        return [
            ...collectActions(),
            ...collectPages(),
            ...collectProfiles(),
            ...collectSettingsCategories(),
            ...collectVersions()
        ];
    }

    // =====================================================
    // RENDERING
    // =====================================================
    function ensureDom() {
        if (overlay || !document.body) return;

        overlay = document.createElement('div');
        overlay.id = 'kaiCommandPalette';
        overlay.className = 'kai-cmdk-overlay';
        overlay.hidden = true;

        panel = document.createElement('div');
        panel.className = 'kai-cmdk-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', 'Command palette');

        const search = document.createElement('div');
        search.className = 'kai-cmdk-search';

        const searchIcon = document.createElement('span');
        searchIcon.className = 'kai-cmdk-search-icon';
        searchIcon.setAttribute('aria-hidden', 'true');
        const searchIconGlyph = document.createElement('i');
        searchIconGlyph.className = 'ki ki-search';
        searchIcon.appendChild(searchIconGlyph);

        input = document.createElement('input');
        input.id = 'kaiCmdkInput';
        input.className = 'kai-cmdk-input';
        input.type = 'text';
        input.placeholder = 'Search pages, profiles, settings, versions or actions...';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-expanded', 'true');
        input.setAttribute('aria-controls', 'kaiCmdkList');
        input.setAttribute('aria-autocomplete', 'list');

        const escHint = document.createElement('kbd');
        escHint.className = 'kai-cmdk-esc';
        escHint.textContent = 'ESC';

        search.append(searchIcon, input, escHint);

        listEl = document.createElement('div');
        listEl.id = 'kaiCmdkList';
        listEl.className = 'kai-cmdk-list';
        listEl.setAttribute('role', 'listbox');
        listEl.setAttribute('aria-label', 'Command results');

        emptyEl = document.createElement('div');
        emptyEl.id = 'kaiCmdkEmpty';
        emptyEl.className = 'kai-cmdk-empty';
        emptyEl.hidden = true;

        const emptyIcon = document.createElement('span');
        emptyIcon.className = 'kai-cmdk-empty-icon';
        emptyIcon.setAttribute('aria-hidden', 'true');
        const emptyGlyph = document.createElement('i');
        emptyGlyph.className = 'ki ki-search';
        emptyIcon.appendChild(emptyGlyph);

        const emptyTitle = document.createElement('strong');
        emptyTitle.textContent = 'No matches found';

        emptyQueryEl = document.createElement('p');
        emptyQueryEl.textContent = 'Try a page name, profile, setting, or an action like “theme”.';

        emptyEl.append(emptyIcon, emptyTitle, emptyQueryEl);

        const footer = document.createElement('div');
        footer.className = 'kai-cmdk-footer';

        const hints = document.createElement('div');
        hints.className = 'kai-cmdk-hints';
        hints.innerHTML = '';

        const makeHint = (...parts) => {
            const span = document.createElement('span');
            parts.forEach(part => {
                if (typeof part === 'string' && part.startsWith('kbd:')) {
                    const kbd = document.createElement('kbd');
                    kbd.textContent = part.slice(4);
                    span.appendChild(kbd);
                } else {
                    span.append(document.createTextNode(part));
                }
            });
            return span;
        };

        hints.append(
            makeHint('kbd:↑', 'kbd:↓', ' Navigate'),
            makeHint('kbd:↵', ' Select'),
            makeHint('kbd:Esc', ' Close')
        );

        countEl = document.createElement('span');
        countEl.id = 'kaiCmdkCount';
        countEl.className = 'kai-cmdk-count';

        footer.append(hints, countEl);

        panel.append(search, listEl, emptyEl, footer);
        overlay.appendChild(panel);
        document.body.appendChild(overlay);

        overlay.addEventListener('mousedown', event => {
            if (event.target === overlay) close();
        });

        listEl.addEventListener('mousedown', event => {
            // Keep focus in the search input while clicking rows.
            if (event.target?.closest?.('.kai-cmdk-item')) event.preventDefault();
        });

        listEl.addEventListener('click', event => {
            const row = event.target?.closest?.('.kai-cmdk-item');
            if (!row) return;
            const index = Number(row.dataset.index);
            if (Number.isInteger(index)) executeIndex(index);
        });

        listEl.addEventListener('mousemove', event => {
            const row = event.target?.closest?.('.kai-cmdk-item');
            if (!row) return;
            const index = Number(row.dataset.index);
            if (Number.isInteger(index) && index !== activeIndex) {
                setActive(index, false);
            }
        });

        input.addEventListener('input', () => {
            renderResults(input.value);
        });
    }

    function buildRow(item, index) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'kai-cmdk-item';
        row.id = `kai-cmdk-opt-${index}`;
        row.dataset.index = String(index);
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');

        const iconWrap = document.createElement('span');
        iconWrap.className = 'kai-cmdk-item-icon';
        iconWrap.setAttribute('aria-hidden', 'true');
        const glyph = document.createElement('i');
        glyph.className = `ki ${item.icon || 'ki-grid'}`;
        iconWrap.appendChild(glyph);

        const text = document.createElement('span');
        text.className = 'kai-cmdk-item-text';

        const label = document.createElement('strong');
        label.className = 'kai-cmdk-item-label';
        label.textContent = item.label;

        const subtitle = document.createElement('small');
        subtitle.className = 'kai-cmdk-item-subtitle';
        subtitle.textContent = item.subtitle || '';

        text.append(label, subtitle);

        const tag = document.createElement('span');
        tag.className = `kai-cmdk-item-tag is-${item.group || 'action'}`;
        tag.textContent = GROUP_TAGS[item.group] || 'Action';

        row.append(iconWrap, text, tag);
        return row;
    }

    function renderResults(query) {
        if (!listEl) return;

        const raw = String(query ?? '');
        const trimmed = normalize(raw).trim();
        const hasQuery = Boolean(trimmed);

        const scored = [];
        const items = collectItems();
        for (const item of items) {
            if (!hasQuery && item.group === 'version') continue;
            const score = scoreItem(trimmed, item);
            if (score < 0) continue;
            scored.push({ item, score });
        }

        if (hasQuery) {
            scored.sort((a, b) => b.score - a.score
                || (a.item.priority || 0) - (b.item.priority || 0)
                || String(a.item.label).localeCompare(String(b.item.label)));
        } else {
            scored.sort((a, b) => (a.item.priority || 0) - (b.item.priority || 0)
                || String(a.item.label).localeCompare(String(b.item.label)));
        }

        results = scored.slice(0, MAX_RESULTS).map(entry => entry.item);
        activeIndex = 0;

        listEl.replaceChildren();
        if (!results.length) {
            listEl.hidden = true;
            emptyEl.hidden = false;
            emptyQueryEl.textContent = `Nothing matches “${raw.trim()}”. Try a page, profile, setting, or an action like “theme”.`;
            countEl.textContent = '0 results';
            input?.removeAttribute('aria-activedescendant');
            return;
        }

        listEl.hidden = false;
        emptyEl.hidden = true;

        const fragment = document.createDocumentFragment();
        results.forEach((item, index) => fragment.appendChild(buildRow(item, index)));
        listEl.appendChild(fragment);

        countEl.textContent = `${results.length} result${results.length === 1 ? '' : 's'}`;
        setActive(0, false);
    }

    function setActive(index, scroll = true) {
        if (!results.length || !listEl) return;
        const clamped = Math.max(0, Math.min(index, results.length - 1));
        activeIndex = clamped;

        const rows = listEl.querySelectorAll('.kai-cmdk-item');
        rows.forEach((row, rowIndex) => {
            const isActive = rowIndex === clamped;
            row.classList.toggle('is-active', isActive);
            row.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });

        const activeRow = rows[clamped];
        if (activeRow) {
            input?.setAttribute('aria-activedescendant', activeRow.id);
            if (scroll) activeRow.scrollIntoView({ block: 'nearest' });
        }
    }

    function moveActive(delta) {
        if (!results.length) return;
        const count = results.length;
        const next = (activeIndex + delta + count) % count;
        setActive(next, true);
    }

    function executeIndex(index) {
        const item = results[index];
        if (!item) return;
        close();
        try {
            item.run?.();
        } catch (error) {
            console.warn('[CommandPalette] Action failed:', error);
        }
    }

    // =====================================================
    // OPEN / CLOSE
    // =====================================================
    function onOpenKeydown(event) {
        if (!isOpen) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
            return;
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            moveActive(1);
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            moveActive(-1);
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            executeIndex(activeIndex);
            return;
        }
        if (event.key === 'Tab') {
            event.preventDefault();
            event.stopPropagation();
            moveActive(event.shiftKey ? -1 : 1);
        }
    }

    function onGlobalKeydown(event) {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
        if (String(event.key || '').toLowerCase() !== 'k') return;
        event.preventDefault();
        event.stopPropagation();
        toggle();
    }

    function open() {
        ensureDom();
        if (!overlay || isOpen) return;

        window.kaiNotifications?.close?.();
        isOpen = true;
        previousFocus = document.activeElement;
        overlay.hidden = false;
        input.value = '';
        renderResults('');
        document.addEventListener('keydown', onOpenKeydown, true);

        requestAnimationFrame(() => {
            if (!isOpen) return;
            try {
                input.focus({ preventScroll: true });
            } catch (error) {
                input.focus();
            }
            input.select();
        });
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        document.removeEventListener('keydown', onOpenKeydown, true);
        if (overlay) overlay.hidden = true;
        input?.removeAttribute('aria-activedescendant');

        const focusTarget = previousFocus;
        previousFocus = null;
        if (focusTarget && focusTarget.isConnected !== false && typeof focusTarget.focus === 'function') {
            try {
                focusTarget.focus({ preventScroll: true });
            } catch (error) {
                /* ignore */
            }
        }
    }

    function toggle() {
        if (isOpen) close();
        else open();
    }

    function init() {
        ensureDom();
        $('commandPaletteButton')?.addEventListener('click', () => toggle());
        document.addEventListener('keydown', onGlobalKeydown, true);
    }

    window.kaiCommandPalette = { open, close, toggle };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
