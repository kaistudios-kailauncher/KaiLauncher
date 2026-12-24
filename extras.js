(() => {
    'use strict';

    const api = window.kaiLauncher;
    const $ = id => document.getElementById(id);

    const PLAYTIME_KEY = 'kaiPlaytime';
    const SERVERS_KEY = 'kaiServers';
    const ACCENT_KEY = 'kaiAccent';
    const SERVER_PATTERN = /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/;

    let pendingServer = '';

    // =====================================================
    // SMALL UI HELPERS
    // =====================================================
    function css(element, rules) {
        element.style.cssText = rules;
        return element;
    }

    function make(tag, text, rules) {
        const element = document.createElement(tag);
        if (text) element.textContent = text;
        if (rules) css(element, rules);
        return element;
    }

    // A leading emoji/glyph in a label becomes the matching SVG icon.
    const LABEL_ICONS = {
        '📁': 'folder', '📄': 'file', '⬆': 'upload', '↻': 'refresh', '▶': 'play', '✕': 'x',
        '🧰': 'toolbox', '🧩': 'plug', '🖼': 'image', '🌐': 'globe', '📦': 'package', '🎨': 'palette'
    };

    function setLabel(element, label) {
        const text = String(label).replace(/\uFE0F/g, '');
        const first = Array.from(text)[0];
        const name = LABEL_ICONS[first];

        element.replaceChildren();

        if (name) {
            const icon = document.createElement('i');
            icon.className = `ki ki-${name}`;
            element.appendChild(icon);
        }

        const rest = name ? text.slice(first.length).trim() : text;
        if (rest) element.append(rest);
    }

    function button(label, onClick, extra = '') {
        const element = make('button', '', [
            'display:inline-flex', 'align-items:center', 'justify-content:center', 'gap:7px',
            'padding:8px 14px', 'border-radius:8px', 'cursor:pointer',
            'border:1px solid var(--border, #444)', 'background:var(--panel, #222)',
            'color:var(--text, #fff)', 'font-size:12px', 'font-weight:700', extra
        ].join(';'));

        setLabel(element, label);
        element.type = 'button';
        element.addEventListener('click', onClick);
        return element;
    }

    function modal(title) {
        const overlay = css(make('div'), 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.65)');
        const box = css(make('div'), 'width:min(860px,92vw);max-height:82vh;display:flex;flex-direction:column;gap:12px;padding:18px;border-radius:14px;border:1px solid var(--border, #444);background:var(--panel, #1b1b1b);color:var(--text, #fff)');
        const head = css(make('div'), 'display:flex;justify-content:space-between;align-items:center;gap:10px');
        const body = css(make('div'), 'flex:1;overflow:auto;display:flex;flex-direction:column;gap:10px;min-height:160px');
        const close = () => overlay.remove();

        head.append(make('strong', title, 'font-size:15px'), button('✕', close));
        box.append(head, body);
        overlay.appendChild(box);
        overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
        document.body.appendChild(overlay);

        return { body, close, head };
    }

    function toast(message, actionLabel, action) {
        const element = css(make('div'), 'position:fixed;right:20px;bottom:76px;z-index:10001;display:flex;align-items:center;gap:12px;max-width:420px;padding:14px 16px;border-radius:12px;border:1px solid var(--border, #444);background:var(--panel, #1b1b1b);color:var(--text, #fff);box-shadow:0 8px 30px rgba(0,0,0,.4);font-size:13px');
        const text = make('span', message);

        element.appendChild(text);

        if (actionLabel) {
            element.appendChild(button(actionLabel, () => { element.remove(); action(); }));
        }

        element.appendChild(button('✕', () => element.remove()));
        document.body.appendChild(element);

        const timer = setTimeout(() => element.remove(), 15000);

        return {
            set: value => { text.textContent = value; },
            remove: () => { clearTimeout(timer); element.remove(); }
        };
    }

    function activeContext() {
        const version = $('version')?.value || '';
        const active = window.kaiProfileStore?.getActiveInstance?.(version)
            || { instance: null, name: '' };

        return { version, instance: active.instance, name: active.name };
    }

    // The profile card selected in the Profiles tab wins over the version
    // picker, so Mods always opens the exact profile the user selected.
    function selectedModsContext() {
        const selected = window.kaiProfileStore?.getSelectedContext?.();

        if (selected) {
            return {
                version: selected.version || $('version')?.value || '',
                instance: selected.instance || null,
                name: selected.name || ''
            };
        }

        return activeContext();
    }

    function readJson(key, fallback) {
        try {
            const value = JSON.parse(localStorage.getItem(key) || 'null');
            return value ?? fallback;
        } catch {
            return fallback;
        }
    }

    function writeJson(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
    }

    // =====================================================
    // LAUNCH HOOK (used by renderer.js)
    // =====================================================
    const MAIN_INSTANCE_ID = /^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;

    window.kaiLaunchExtras = version => {
        const activeProfile = window.kaiProfileStore?.getActiveInstance?.(version) || {};
        const { instance, profileId, loader, minecraftVersion, loaderVersion } = activeProfile;
        const extras = {};
        const resolvedInstance = instance || (MAIN_INSTANCE_ID.test(String(profileId || '')) ? profileId : null);

        // UUID/mp profile ids are the same instance paths used by Modrinth downloads.
        if (resolvedInstance && MAIN_INSTANCE_ID.test(String(resolvedInstance))) {
            extras.instanceId = resolvedInstance;
        }

        if (profileId) extras.profileId = profileId;
        if (loader) extras.loader = loader;
        if (minecraftVersion) extras.minecraftVersion = minecraftVersion;
        if (loaderVersion) extras.loaderVersion = loaderVersion;

        if (pendingServer) {
            extras.server = pendingServer;
            pendingServer = '';
        }

        return extras;
    };

    // =====================================================
    // PLAYTIME + CRASH ALERT + LOG
    // =====================================================
    function addPlaytime(version, ms) {
        if (!version || !(ms > 0)) return;

        const data = readJson(PLAYTIME_KEY, {});
        data[version] = (Number(data[version]) || 0) + ms;
        writeJson(PLAYTIME_KEY, data);
    }

    function formatDuration(ms) {
        const minutes = Math.floor(ms / 60000);
        if (minutes < 1) return 'less than a minute';

        const hours = Math.floor(minutes / 60);
        return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
    }

    async function showLog() {
        const m = modal('Launch log');
        const pre = css(make('pre', 'Loading...'), 'margin:0;padding:12px;border-radius:8px;background:rgba(0,0,0,.35);font:12px/1.5 Consolas,monospace;white-space:pre-wrap;word-break:break-word;min-height:200px');
        const copy = button('Copy', async () => {
            try { await navigator.clipboard.writeText(pre.textContent); copy.textContent = 'Copied!'; }
            catch { copy.textContent = 'Copy failed'; }
        });

        m.head.insertBefore(copy, m.head.lastChild);
        m.body.appendChild(pre);

        const result = await api?.readLaunchLog?.(300);

        pre.textContent = result?.success ? (result.text || 'The log is empty.') : (result?.error || 'Could not read the log.');
        m.body.scrollTop = m.body.scrollHeight;
    }

    async function showCrashAnalysis(instance) {
        const m = modal('Why did Minecraft crash?');
        const status = make('small', 'Reading your logs...', 'color:var(--muted, #aaa)');

        m.body.append(status);

        const result = await api?.analyzeCrash?.({ instanceId: instance });

        m.body.replaceChildren();

        if (!result?.success) {
            m.body.append(make('small', result?.error || 'Could not analyze the logs.'));
            return;
        }

        const summary = [];

        if (!result.findings.length) {
            m.body.append(make('div', 'No known cause matched. The crash may be a rare bug, so check the log for the last error.', 'line-height:1.5'));
        }

        for (const finding of result.findings) {
            const card = css(make('div'), 'padding:12px 14px;border-radius:10px;background:rgba(255,255,255,.05);display:flex;flex-direction:column;gap:6px');

            card.append(
                make('strong', finding.title, 'font-size:14px'),
                make('span', finding.detail, 'font-size:13px;line-height:1.5'),
                make('span', `Fix: ${finding.fix}`, 'font-size:13px;line-height:1.5;color:var(--accent, #7bd88f)')
            );

            m.body.append(card);
            summary.push(`${finding.title} - ${finding.fix}`);
        }

        if (result.suspectedMods.length) {
            const mods = css(make('div'), 'display:flex;flex-direction:column;gap:4px');

            mods.append(make('strong', 'Suspected mods', 'font-size:13px'));
            result.suspectedMods.forEach(line => mods.append(make('small', line, 'color:var(--muted, #aaa);word-break:break-all')));
            m.body.append(mods);
            summary.push(`Suspected mods: ${result.suspectedMods.join('; ')}`);
        }

        if (result.headline) {
            m.body.append(make('small', `Last error: ${result.headline}`, 'color:var(--muted, #aaa);word-break:break-all'));
            summary.push(`Error: ${result.headline}`);
        }

        const actions = css(make('div'), 'display:flex;gap:10px;flex-wrap:wrap');
        const copy = button('Copy summary', async () => {
            try { await navigator.clipboard.writeText(summary.join('\n') || 'No cause found.'); copy.textContent = 'Copied!'; }
            catch { copy.textContent = 'Copy failed'; }
        });

        actions.append(
            button('View launch log', showLog),
            button('Open crash reports', () => api?.openInstanceFolder?.({ instanceId: instance, folder: 'crash-reports' })),
            copy
        );
        m.body.append(actions);
    }

    api?.onMinecraftExit?.(info => {
        if (!info) return;

        addPlaytime(info.version, info.durationMs);

        // Immediate launch failures are already reported with full details by
        // the renderer's launch error handler — don't double-toast them here.
        if (info.launchFailed) return;

        if (!info.signal && info.code !== 0 && info.code !== null) {
            toast(`Minecraft ${info.version} closed unexpectedly (exit code ${info.code}).`, 'Find out why', () => showCrashAnalysis(activeContext().instance));
        }
    });

    function injectBar() {
        const anchor = document.querySelector('.version-detail-actions');
        if (!anchor || $('kaiExtrasBar')) return;

        const bar = css(make('div'), 'display:flex;flex-direction:column;gap:10px;margin-top:12px');
        bar.id = 'kaiExtrasBar';

        const playtime = make('small', '', 'color:var(--muted, #aaa)');
        const row = css(make('div'), 'display:flex;gap:10px;flex-wrap:wrap');

        row.append(
            button('📁 Game folder', async () => {
                const result = await api?.openGameFolder?.();
                if (result && !result.success) toast(result.error || 'Could not open the folder.');
            }),
            button('📄 Launch log', showLog)
        );

        bar.append(playtime, row);
        anchor.insertAdjacentElement('afterend', bar);

        const refresh = () => {
            const version = $('version')?.value;
            const ms = Number(readJson(PLAYTIME_KEY, {})[version]) || 0;

            playtime.textContent = version
                ? (ms ? `Played ${formatDuration(ms)} on this version` : 'Not played yet on this version')
                : '';
        };

        refresh();
        $('version')?.addEventListener('change', refresh);
        setInterval(refresh, 5000);
    }

    // =====================================================
    // MOD MANAGER
    // =====================================================
    function formatSize(bytes) {
        return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }

    // Clean cube fallback shown when a mod has no cached/jar icon.
    const MOD_FALLBACK_ICON = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
        '<rect width="48" height="48" rx="10" fill="#262c37"/>' +
        '<path d="M24 8.5 37.5 16.2v15.6L24 39.5 10.5 31.8V16.2L24 8.5Z" fill="none" stroke="#93a1b5" stroke-width="2.4" stroke-linejoin="round"/>' +
        '<path d="M10.5 16.2 24 23.9l13.5-7.7M24 23.9v15.6" fill="none" stroke="#93a1b5" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>' +
        '</svg>'
    );

    function createModIcon(iconData) {
        const icon = make('img');
        icon.className = 'kai-mod-icon';
        icon.alt = '';
        icon.draggable = false;
        icon.loading = 'lazy';

        let usingFallback = !(typeof iconData === 'string' && /^data:image\//i.test(iconData));
        icon.src = usingFallback ? MOD_FALLBACK_ICON : iconData;
        icon.addEventListener('error', () => {
            if (usingFallback) return;
            usingFallback = true;
            icon.src = MOD_FALLBACK_ICON;
        });

        return icon;
    }

    async function showMods() {
        const { version, instance, name } = selectedModsContext();
        const m = modal(`Mods — ${name || version || 'Main folder'}`);

        const note = make('small', instance
            ? 'This profile has its own mods folder.'
            : 'This profile uses the shared main game folder (it was created before profiles got their own folders).',
            'color:var(--muted, #aaa)');
        note.className = 'kai-mods-note';

        const toolbar = make('div');
        toolbar.className = 'kai-mods-toolbar';
        const list = make('div');
        list.className = 'kai-mod-list';
        const updates = make('div');
        updates.className = 'kai-mods-updates';

        const checkUpdates = async trigger => {
            trigger.disabled = true;
            trigger.textContent = 'Checking...';
            updates.replaceChildren();

            try {
                const scan = await api?.scanInstalledVersions?.();
                const found = scan?.versions?.find(item => item.id === version);

                if (!found || !found.loader || found.loader === 'vanilla') {
                    updates.append(make('small', 'Updates are only available for Fabric, Quilt, Forge or NeoForge profiles.'));
                    return;
                }

                const result = await api.checkModUpdates({ instanceId: instance, loader: found.loader, gameVersion: found.gameVersion });

                if (!result?.success) {
                    updates.append(make('small', result?.error || 'Could not check for updates.'));
                    return;
                }

                if (!result.updates.length) {
                    updates.append(make('small', `All ${result.checked} mods are up to date.`));
                    return;
                }

                const apply = async (item, row, control) => {
                    control.disabled = true;
                    control.textContent = 'Updating...';

                    const response = await api.applyModUpdate({ instanceId: instance, ...item });

                    if (response?.success) { row.remove(); render(); }
                    else { control.disabled = false; control.textContent = 'Retry'; toast(response?.error || 'Update failed.'); }
                };

                const rows = [];

                for (const item of result.updates) {
                    const row = css(make('div'), 'display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:8px;background:rgba(123,216,143,.08)');
                    const control = button('Update', () => apply(item, row, control));

                    row.append(make('span', `${item.file.replace(/\.jar$/i, '')}  ->  ${item.to}`, 'flex:1;word-break:break-all'), control);
                    rows.push({ item, row, control });
                    updates.append(row);
                }

                const all = button(`Update all (${rows.length})`, async () => {
                    all.disabled = true;
                    for (const entry of rows) await apply(entry.item, entry.row, entry.control);
                    all.remove();
                });

                updates.prepend(all);
            } finally {
                trigger.disabled = false;
                setLabel(trigger, '⬆ Check for updates');
            }
        };

        const render = async () => {
            list.replaceChildren(make('small', 'Loading...'));

            const result = await api?.listMods?.({ instanceId: instance });

            list.replaceChildren();

            if (!result?.success) {
                list.append(make('small', result?.error || 'Could not read the mods folder.'));
                return;
            }

            if (!result.mods.length) {
                list.append(make('small', 'No mods yet. Install some from the Modrinth tab, or open the folder and drop .jar files in.'));
                return;
            }

            for (const mod of result.mods) {
                const row = make('div');
                row.className = 'kai-mod-row';

                const box = make('input');
                box.type = 'checkbox';
                box.className = 'kai-mod-check';
                box.checked = mod.enabled;
                box.setAttribute('aria-label', `Enable ${mod.name}`);
                box.addEventListener('change', async () => {
                    const response = await api.toggleMod({ instanceId: instance, file: mod.file, enabled: box.checked });
                    if (!response?.success) toast(response?.error || 'Could not change the mod.');
                    render();
                });

                const icon = createModIcon(mod.iconData);
                const label = make('span', mod.name);
                label.className = 'kai-mod-name';
                label.title = mod.file || mod.name;
                if (!mod.enabled) label.style.opacity = '0.5';
                const size = make('small', formatSize(mod.size));
                size.className = 'kai-mod-size';
                const remove = button('Delete', async () => {
                    if (remove.dataset.sure !== '1') {
                        remove.dataset.sure = '1';
                        remove.textContent = 'Sure?';
                        return;
                    }

                    await api.deleteMod({ instanceId: instance, file: mod.file });
                    render();
                }, 'flex:0 0 auto;white-space:nowrap;');
                remove.classList.add('kai-mod-delete');

                row.append(box, icon, label, size, remove);
                list.append(row);
            }
        };

        toolbar.append(
            button('📁 Open mods folder', () => api?.openInstanceFolder?.({ instanceId: instance, folder: 'mods' })),
            button('↻ Refresh', render),
            (() => { const trigger = button('⬆ Check for updates', () => checkUpdates(trigger)); return trigger; })()
        );

        m.body.append(note, toolbar, updates, list);
        render();
    }

    // =====================================================
    // SCREENSHOTS
    // =====================================================
    async function showScreenshots() {
        const m = modal('Screenshots');
        m.body.append(make('small', 'Loading...'));

        const result = await api?.listScreenshots?.();

        m.body.replaceChildren();

        if (!result?.success || !result.screenshots.length) {
            m.body.append(make('small', result?.error || 'No screenshots yet. Press F2 in game to take one.'));
            return;
        }

        const grid = css(make('div'), 'display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px');

        for (const shot of result.screenshots) {
            const image = css(make('img'), 'width:100%;border-radius:8px;cursor:pointer;display:block');
            image.src = shot.thumbnail;
            image.alt = shot.name;
            image.title = `${shot.name} — click to open`;
            image.addEventListener('click', () => api.openScreenshot(shot.path));
            grid.append(image);
        }

        m.body.append(grid);
    }

    // =====================================================
    // SERVER QUICK-JOIN
    // =====================================================
    function showServers() {
        const m = modal('Servers — quick join');
        const list = css(make('div'), 'display:flex;flex-direction:column;gap:6px');

        const nameInput = make('input');
        const addressInput = make('input');
        nameInput.placeholder = 'Name (e.g. My server)';
        addressInput.placeholder = 'Address (e.g. play.example.com)';
        [nameInput, addressInput].forEach(input => css(input, 'flex:1;padding:8px 10px;border-radius:8px;border:1px solid var(--border, #444);background:rgba(0,0,0,.25);color:var(--text, #fff)'));

        const render = () => {
            const servers = readJson(SERVERS_KEY, []);
            list.replaceChildren();

            if (!servers.length) list.append(make('small', 'No servers saved yet.'));

            servers.forEach((server, index) => {
                const row = css(make('div'), 'display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,.04)');

                row.append(
                    make('strong', server.name, 'min-width:120px'),
                    make('small', server.address, 'flex:1;color:var(--muted, #aaa)'),
                    button('▶ Join', () => {
                        const launch = $('launchButton');

                        if (!launch || launch.disabled) {
                            toast('Sign in with Microsoft before joining a server.');
                            return;
                        }

                        pendingServer = server.address;
                        m.close();
                        launch.click();
                    }),
                    button('✕', () => {
                        servers.splice(index, 1);
                        writeJson(SERVERS_KEY, servers);
                        render();
                    })
                );

                list.append(row);
            });
        };

        const form = css(make('div'), 'display:flex;gap:8px;flex-wrap:wrap');
        form.append(nameInput, addressInput, button('Add', () => {
            const address = addressInput.value.trim();
            const name = nameInput.value.trim() || address;

            if (!SERVER_PATTERN.test(address)) {
                toast('Enter a valid address like play.example.com or 1.2.3.4:25565.');
                return;
            }

            const servers = readJson(SERVERS_KEY, []);
            servers.push({ name: name.slice(0, 40), address });
            writeJson(SERVERS_KEY, servers.slice(0, 50));
            nameInput.value = addressInput.value = '';
            render();
        }));

        m.body.append(make('small', 'Join launches the selected version and connects straight to the server.', 'color:var(--muted, #aaa)'), form, list);
        render();
    }

    // =====================================================
    // MODPACK IMPORT (.mrpack)
    // =====================================================
    let importing = false;

    // Square 128px PNG so profile logos stay small in storage.
    function shrinkIcon(dataUrl) {
        return new Promise(resolve => {
            if (!dataUrl) return resolve(null);

            const image = new Image();

            image.onload = () => {
                try {
                    const size = 128;
                    const canvas = document.createElement('canvas');
                    canvas.width = size;
                    canvas.height = size;

                    const side = Math.min(image.width, image.height) || 1;

                    canvas.getContext('2d').drawImage(
                        image,
                        (image.width - side) / 2, (image.height - side) / 2, side, side,
                        0, 0, size, size
                    );

                    resolve(canvas.toDataURL('image/png'));
                } catch {
                    resolve(null);
                }
            };

            image.onerror = () => resolve(null);
            image.src = dataUrl;
        });
    }

    window.kaiImportMrpack = async (filePath, meta = {}) => {
        if (importing) return;
        importing = true;

        const progress = toast('Preparing modpack import...');
        const stop = api?.onMrpackProgress?.(p => progress.set(`${p.status || 'Importing...'} (${p.percent}%)`));

        try {
            const result = await api.importMrpack(filePath ? { filePath, projectId: meta.projectId } : {});

            progress.remove();

            if (result?.canceled) return;

            if (!result?.success) {
                toast(result?.error || 'Modpack import failed.');
                return;
            }

            const icon = await shrinkIcon(result.iconData);

            window.kaiProfileStore?.addProfile({
                version: result.versionId,
                loader: result.loader,
                icon,
                name: result.name,
                id: result.instanceId,
                instance: result.instanceId,
                unique: true
            });

            toast(`${result.name} imported (${result.fileCount} files). Find it on the Profiles tab.`);
        } catch (error) {
            progress.remove();
            toast(error.message || 'Modpack import failed.');
        } finally {
            if (typeof stop === 'function') stop();
            importing = false;
        }
    };

    // =====================================================
    // THEME
    // =====================================================
    const ACCENTS = {
        Green: ['#1bd96a', '#35e77c', 'rgba(27,217,106,.13)'],
        Blue: ['#3b9cff', '#66b3ff', 'rgba(59,156,255,.14)'],
        Purple: ['#a06bff', '#b88cff', 'rgba(160,107,255,.14)'],
        Orange: ['#ff9b3d', '#ffb066', 'rgba(255,155,61,.14)'],
        Pink: ['#ff5fa2', '#ff82b8', 'rgba(255,95,162,.14)']
    };

    function applyAccent(name) {
        const colors = ACCENTS[name];
        if (!colors) return;

        const root = document.documentElement.style;
        root.setProperty('--accent', colors[0]);
        root.setProperty('--accent-hover', colors[1]);
        root.setProperty('--accent-soft', colors[2]);
    }

    function showTheme() {
        const m = modal('Accent color');
        const row = css(make('div'), 'display:flex;gap:10px;flex-wrap:wrap');

        Object.entries(ACCENTS).forEach(([name, colors]) => {
            row.append(button(name, () => {
                applyAccent(name);
                try { localStorage.setItem(ACCENT_KEY, name); } catch { /* ignore */ }
            }, `border-color:${colors[0]};color:${colors[0]}`));
        });

        m.body.append(row);
    }

    applyAccent(localStorage.getItem(ACCENT_KEY));

    // =====================================================
    // UPDATES
    // =====================================================
    api?.onUpdateStatus?.(status => {
        if (status?.state === 'available') {
            toast(`Update ${status.version} found. Use the popup to download.`);
        } else if (status?.state === 'downloaded') {
            toast(`Update ${status.version} is ready.`, 'Restart now', () => api.installUpdate());
        }
    });

    async function checkUpdates() {
        const result = await api?.checkForUpdates?.();

        if (!result?.success) toast(result?.error || 'Could not check for updates.');
        else if (!result.available) toast(`You're up to date (v${result.current}).`);
    }

    // =====================================================
    // MODS BAG / TOOLS MENU (floating button)
    // =====================================================
    function modsButtonTitle() {
        const { version, name } = selectedModsContext();
        return `Mods — ${name || version || 'Main folder'}`;
    }

    function refreshModsButton() {
        const fab = $('kaiToolsButton');
        if (!fab) return;

        const title = modsButtonTitle();
        fab.title = title;
        fab.setAttribute('aria-label', title);
    }

    function injectMenu() {
        if ($('kaiToolsButton')) return;

        const menu = css(make('div'), 'display:none;position:fixed;right:20px;bottom:76px;z-index:9999;flex-direction:column;gap:6px;padding:10px;border-radius:12px;border:1px solid var(--border, #444);background:var(--panel, #1b1b1b)');

        const toggleMenu = () => {
            menu.style.display = menu.style.display === 'none' ? 'flex' : 'none';
        };

        const closeMenu = () => {
            menu.style.display = 'none';
        };

        // Bottom-right Mods bag button: opens Mods for the selected profile.
        // Right-click (or the ContextMenu key) still opens the launcher tools.
        const fab = button('🧰', () => {
            closeMenu();
            showMods();
        }, 'position:fixed;right:20px;bottom:20px;z-index:9999;width:46px;height:46px;border-radius:50%;font-size:20px;padding:0');
        fab.id = 'kaiToolsButton';
        fab.title = 'Mods';
        fab.setAttribute('aria-label', 'Mods');

        fab.addEventListener('contextmenu', event => {
            event.preventDefault();
            toggleMenu();
        });

        fab.addEventListener('keydown', event => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                toggleMenu();
            }
        });

        [
            ['🧩 Mods', showMods],
            ['🖼 Screenshots', showScreenshots],
            ['🌐 Servers', showServers],
            ['📦 Import modpack', () => window.kaiImportMrpack()],
            ['🎨 Theme', showTheme],
            ['⬆ Check for updates', checkUpdates]
        ].forEach(([label, action]) => {
            menu.append(button(label, () => { closeMenu(); action(); }, 'text-align:left'));
        });

        document.addEventListener('click', event => {
            if (menu.style.display === 'none') return;
            if (event.target === fab || menu.contains(event.target)) return;
            closeMenu();
        });

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && menu.style.display !== 'none') {
                closeMenu();
                fab.focus();
            }
        });

        document.body.append(menu, fab);
        refreshModsButton();
    }

    window.kaiExtras = {
        showMods,
        showScreenshots,
        showServers,
        showTheme,
        checkUpdates,
        showLog,
        showCrashAnalysis,
        applyAccent,
        activeContext,
        selectedModsContext
    };

    function start() {
        injectBar();
        injectMenu();
        refreshModsButton();

        window.addEventListener('kai-profile-selected', refreshModsButton);
        window.addEventListener('kai-profiles-updated', refreshModsButton);
        window.addEventListener('storage', event => {
            if (
                !event.key ||
                event.key === 'kai_profiles' ||
                event.key === 'kai_selected_profile' ||
                event.key === 'kai_active_profile'
            ) {
                refreshModsButton();
            }
        });
        $('version')?.addEventListener('change', refreshModsButton);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})();