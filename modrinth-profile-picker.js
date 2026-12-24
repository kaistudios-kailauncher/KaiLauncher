(() => {
    if (!window.kaiLauncher) return;

    // 1. Inject Styles
    const style = document.createElement('style');
    style.textContent = `
        .kai-picker-overlay {
            position: fixed; inset: 0; z-index: 99999;
            display: flex; align-items: center; justify-content: center;
            background: rgba(0,0,0,.65); backdrop-filter: blur(8px);
            opacity: 0; pointer-events: none; transition: opacity 0.2s ease;
        }
        .kai-picker-overlay.active {
            opacity: 1; pointer-events: auto;
        }
        .kai-picker-modal {
            width: min(720px, 92vw); max-height: 85vh;
            display: flex; flex-direction: column; gap: 16px;
            padding: 24px; border-radius: 18px;
            background: var(--panel, #1b1b1b);
            border: 1px solid var(--border, #444);
            box-shadow: 0 24px 80px rgba(0,0,0,.6);
            transform: translateY(20px) scale(0.98); transition: transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1.05);
            color: var(--text, #fff);
        }
        .kai-picker-overlay.active .kai-picker-modal {
            transform: translateY(0) scale(1);
        }
        .kai-picker-header {
            display: flex; justify-content: space-between; align-items: flex-start;
        }
        .kai-picker-header h2 {
            margin: 0 0 6px 0; font-size: 20px; font-weight: 800; letter-spacing: -0.5px;
        }
        .kai-picker-header p {
            margin: 0; font-size: 13px; color: var(--muted, #aaa);
        }
        .kai-picker-close {
            background: transparent; border: 0; color: var(--muted, #aaa);
            font-size: 24px; cursor: pointer; padding: 0; line-height: 1;
        }
        .kai-picker-close:hover { color: var(--text, #fff); }
        
        .kai-picker-grid {
            display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
            gap: 12px; overflow-y: auto; padding-right: 6px;
        }
        
        .kai-profile-option {
            display: flex; align-items: center; gap: 12px;
            padding: 12px 14px; border-radius: 12px;
            background: rgba(255,255,255,.03);
            border: 1px solid rgba(255,255,255,.08);
            cursor: pointer; transition: all 0.15s ease;
            text-align: left; outline: none;
        }
        .kai-profile-option:hover {
            background: rgba(255,255,255,.06);
            border-color: var(--accent, #8b5cf6);
            transform: translateY(-2px);
        }
        .kai-profile-option.incompatible {
            opacity: 0.5;
        }
        .kai-profile-option.incompatible:hover {
            border-color: #e5484d;
        }
        .kai-profile-icon {
            width: 40px; height: 40px; border-radius: 8px;
            object-fit: cover; background: rgba(0,0,0,.2); flex-shrink: 0;
            display: grid; place-items: center; color: var(--accent, #8b5cf6); font-weight: 900;
        }
        .kai-loader-icon {
            width: 40px; height: 40px; padding: 6px;
            flex-shrink: 0; display: block; object-fit: contain;
        }
        .kai-profile-info {
            display: flex; flex-direction: column; min-width: 0;
        }
        .kai-profile-name {
            font-weight: 700; font-size: 14px; white-space: nowrap;
            overflow: hidden; text-overflow: ellipsis; color: var(--text, #fff);
        }
        .kai-profile-meta {
            font-size: 11px; color: var(--muted, #aaa); margin-top: 3px;
            display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
        }
        .kai-badge {
            padding: 2px 6px; border-radius: 4px; font-weight: 800;
            text-transform: uppercase; letter-spacing: 0.5px; font-size: 9px;
        }
        .kai-badge.compat { background: rgba(27,217,106,.15); color: #1bd96a; }
        .kai-badge.incompat { background: rgba(229,72,77,.15); color: #e5484d; }

        .kai-picker-loading {
            padding: 40px; text-align: center; color: var(--muted, #aaa);
            font-size: 14px;
        }

        /* ---- Download Toast ---- */
        .kai-download-toast {
            position: fixed; bottom: 24px; right: 24px; z-index: 100000;
            width: 320px; padding: 16px; border-radius: 14px;
            background: rgba(24, 24, 28, 0.85);
            backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
            border: 1px solid rgba(255,255,255,0.08);
            box-shadow: 0 16px 40px rgba(0,0,0,0.5);
            display: flex; flex-direction: column; gap: 10px;
            color: #fff; font-family: inherit;
            transform: translateY(120%); opacity: 0;
            transition: transform 0.3s cubic-bezier(0.2, 0.9, 0.3, 1.05), opacity 0.3s ease;
            pointer-events: none;
        }
        .kai-download-toast.show {
            transform: translateY(0); opacity: 1; pointer-events: auto;
        }
        .kai-toast-header {
            display: flex; justify-content: space-between; align-items: center;
        }
        .kai-toast-title {
            font-weight: 800; font-size: 14px; white-space: nowrap;
            overflow: hidden; text-overflow: ellipsis; max-width: 220px;
        }
        .kai-toast-percent {
            font-size: 12px; font-weight: 700; color: var(--accent, #8b5cf6);
        }
        .kai-toast-subtitle {
            font-size: 12px; color: #aaa; margin-top: -4px;
        }
        .kai-toast-track {
            width: 100%; height: 6px; border-radius: 99px;
            background: rgba(255,255,255,0.1); overflow: hidden;
        }
        .kai-toast-fill {
            height: 100%; width: 0%; border-radius: 99px;
            background: var(--accent, #8b5cf6);
            transition: width 0.2s linear, background-color 0.3s ease;
        }
        .kai-download-toast.success .kai-toast-fill { background: #1bd96a; }
        .kai-download-toast.success .kai-toast-percent { color: #1bd96a; }
        .kai-download-toast.error .kai-toast-fill { background: #e5484d; }
        .kai-download-toast.error .kai-toast-percent { color: #e5484d; }
    `;
    document.head.appendChild(style);

    // 2. Create Picker Modal HTML
    const overlay = document.createElement('div');
    overlay.className = 'kai-picker-overlay';
    overlay.innerHTML = `
        <div class="kai-picker-modal" role="dialog">
            <div class="kai-picker-header">
                <div>
                    <h2>Select Target Profile</h2>
                    <p>Choose which profile to install this content into.</p>
                </div>
                <button class="kai-picker-close" type="button">×</button>
            </div>
            <div class="kai-picker-grid" id="kaiPickerGrid">
                <div class="kai-picker-loading">Loading profiles...</div>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);

    const grid = overlay.querySelector('#kaiPickerGrid');
    const closeBtn = overlay.querySelector('.kai-picker-close');

    const ICONS = {
        vanilla: './assets/loaders/vanilla.png',
        fabric: './assets/loaders/636829723898798601.png',
        forge: './assets/loaders/images (1).png',
        neoforged: './assets/loaders/173360952.png',
        neoforge: './assets/loaders/173360952.png',
        quilt: './assets/loaders/images.png',
        optifine: './assets/loaders/4V3EDj0x_400x400.png',
        labymod: './assets/loaders/51895430-6193cf00-23aa-11e9-9ca5-eecb7904fb41.png'
    };

    function normalizeProjectType(value) {
        const type = String(value || '').trim().toLowerCase();
        if (type === 'shader' || type === 'shaders' || type === 'shaderpack' || type === 'shaderpacks') {
            return 'shader';
        }
        return type || 'mod';
    }

    function closeModal() {
        overlay.classList.remove('active');
    }

    closeBtn.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
    });

    // 3. Download Toast Logic
    let activeToast = null;
    let toastTimeout = null;
    let toastRemoveTimeout = null;

    function clearToastTimers() {
        if (toastTimeout) {
            clearTimeout(toastTimeout);
            toastTimeout = null;
        }
        if (toastRemoveTimeout) {
            clearTimeout(toastRemoveTimeout);
            toastRemoveTimeout = null;
        }
    }

    function createToast(title, profileName) {
        clearToastTimers();
        if (activeToast) {
            activeToast.remove();
            activeToast = null;
        }

        const toast = document.createElement('div');
        toast.className = 'kai-download-toast';
        toast.innerHTML = `
            <div class="kai-toast-header">
                <span class="kai-toast-title">${title}</span>
                <span class="kai-toast-percent">0%</span>
            </div>
            <div class="kai-toast-subtitle">Installing to ${profileName}...</div>
            <div class="kai-toast-track">
                <div class="kai-toast-fill"></div>
            </div>
        `;
        document.body.appendChild(toast);
        // Trigger reflow to ensure animation plays
        void toast.offsetWidth; 
        toast.classList.add('show');
        activeToast = toast;
        return toast;
    }

    function updateToast(percent) {
        if (!activeToast) return;
        const fill = activeToast.querySelector('.kai-toast-fill');
        const text = activeToast.querySelector('.kai-toast-percent');
        const numeric = Number(percent);
        const safePercent = Number.isFinite(numeric)
            ? Math.min(100, Math.max(0, Math.round(numeric)))
            : 0;
        fill.style.width = `${safePercent}%`;
        text.textContent = `${safePercent}%`;
    }

    function finishToast(success, profileName, errorMessage, targetToast = activeToast) {
        const toast = targetToast;
        if (!toast) return;

        clearToastTimers();

        toast.classList.add(success ? 'success' : 'error');
        
        const title = toast.querySelector('.kai-toast-title');
        const subtitle = toast.querySelector('.kai-toast-subtitle');
        const percent = toast.querySelector('.kai-toast-percent');
        const fill = toast.querySelector('.kai-toast-fill');

        fill.style.width = '100%';
        
        if (success) {
            percent.textContent = '100%';
            title.textContent = '✓ Completed!';
            subtitle.textContent = `Installed to ${profileName}`;
        } else {
            percent.textContent = 'Error';
            title.textContent = '✕ Download failed';
            subtitle.textContent = errorMessage || 'Please try again.';
            subtitle.title = errorMessage || '';
            fill.style.width = '100%';
        }

        // Hold for 2.5 seconds then fade out.
        toastTimeout = setTimeout(() => {
            toastTimeout = null;
            toast.classList.remove('show');
            toastRemoveTimeout = setTimeout(() => {
                toastRemoveTimeout = null;
                if (toast.parentNode) toast.remove();
                if (activeToast === toast) activeToast = null;
            }, 350);
        }, 2500);
    }

    // 4. Intercept Download Button Clicks
    document.addEventListener('click', async (e) => {
        const btn = e.target.closest('.modrinth-version-download');
        if (!btn) return;

        const projectType = normalizeProjectType(
            btn.dataset.projectType ||
            btn.closest('.modrinth-modal')?.dataset.projectType ||
            document.getElementById('modrinthProjectType')?.value ||
            'mod'
        );
        
        // Let the existing modrinth.js handle modpacks (they install as new profiles)
        if (projectType === 'modpack') return;

        // Intercept the click!
        e.preventDefault();
        e.stopImmediatePropagation();

        const versionId = btn.dataset.downloadVersion;
        if (!versionId) return;

        // Show Modal + Loading state
        overlay.classList.add('active');
        grid.innerHTML = '<div class="kai-picker-loading">Checking compatibility & loading profiles...</div>';

        try {
            // Fetch Modrinth version details to check compatibility
            const res = await fetch(`https://api.modrinth.com/v2/version/${encodeURIComponent(versionId)}`);
            if (!res.ok) {
                throw new Error(`Could not load version data (HTTP ${res.status}).`);
            }
            const versionData = await res.json();
            const mcVersions = versionData.game_versions || [];
            const loaders = versionData.loaders || [];

            // Get Installed Profiles
            const profiles = window.kaiProfileStore?.getProfiles() || [];
            
            if (!profiles.length) {
                grid.innerHTML = '<div class="kai-picker-loading">No profiles found. Create a profile first!</div>';
                return;
            }

            // Evaluate Compatibility
            const evaluated = profiles.map(p => {
                const mcMatch = mcVersions.length === 0 || mcVersions.some(v => p.version.includes(v));
                let loaderMatch = true;
                if (projectType === 'mod' && loaders.length > 0) {
                    const pLoader = (p.loader || 'vanilla').toLowerCase();
                    const normalizedP = pLoader === 'neoforged' ? 'neoforge' : pLoader;
                    const normalizedL = loaders.map(l => l === 'neoforged' ? 'neoforge' : l.toLowerCase());
                    loaderMatch = normalizedL.includes(normalizedP);
                }
                return { ...p, compatible: mcMatch && loaderMatch };
            });

            // Sort compatible profiles to the top
            evaluated.sort((a, b) => (b.compatible === a.compatible) ? 0 : b.compatible ? 1 : -1);

            // Render Grid
            grid.innerHTML = evaluated.map(p => {
                let iconHtml = '';
                if (p.icon) {
                    iconHtml = `<img src="${p.icon}" class="kai-profile-icon">`;
                } else {
                    const loader = (p.loader || 'vanilla').toLowerCase();
                    const iconSrc = ICONS[loader] || ICONS.vanilla;
                    iconHtml = `<img src="${iconSrc}" class="kai-loader-icon">`;
                }
                
                const badge = p.compatible 
                    ? `<span class="kai-badge compat">Compatible</span>` 
                    : `<span class="kai-badge incompat">Mismatch</span>`;

                return `
                    <button class="kai-profile-option ${p.compatible ? '' : 'incompatible'}" data-id="${p.instance || p.id}">
                        ${iconHtml}
                        <div class="kai-profile-info">
                            <span class="kai-profile-name">${p.name}</span>
                            <div class="kai-profile-meta">
                                <span>${p.version}</span> • <span>${p.loader || 'Vanilla'}</span>
                                ${badge}
                            </div>
                        </div>
                    </button>
                `;
            }).join('');

            // Attach click listeners to profile cards
            grid.querySelectorAll('.kai-profile-option').forEach(card => {
                card.addEventListener('click', async () => {
                    const instanceId = card.dataset.id;
                    const targetProfile = evaluated.find(p => (p.instance || p.id) === instanceId);
                    
                    if (!targetProfile) return;

                    closeModal();

                    // Extract project name for the toast
                    const projectName = document.querySelector('.modrinth-modal-heading h2')?.textContent || 'Modrinth Content';

                    // Start Toast UI
                    const downloadToast = createToast(projectName, targetProfile.name);
                    const sharedToastId = `modrinth:${versionId}`;
                    
                    // Setup Progress Listener
                    let hasReceivedProgress = false;
                    let fallbackTimeout = null;
                    let fallbackInterval = null;

                    const removeProgressListener = window.kaiLauncher.onModrinthDownloadProgress?.((data) => {
                        if (!data || activeToast !== downloadToast) return;

                        const rawStatus = String(data.status || '').trim();
                        const rawStatusLower = rawStatus.toLowerCase();
                        const message = typeof data.message === 'string' ? data.message.trim() : '';
                        const rawPercent = Number(data.percent);
                        const hasPercent = data.percent !== undefined
                            && data.percent !== null
                            && data.percent !== ''
                            && Number.isFinite(rawPercent);
                        const isComplete = rawStatusLower === 'completed'
                            || rawStatusLower === 'done'
                            || (hasPercent && rawPercent >= 100)
                            || /^(?:download(?:ed)?|install(?:ation)?|installed)[\s_-]*(?:completed?|done)?[.!]?$/i.test(message || rawStatus);

                        if (isComplete) {
                            hasReceivedProgress = true;
                            updateToast(100);
                            return;
                        }

                        if (hasPercent && rawPercent > 0) {
                            hasReceivedProgress = true;
                            updateToast(rawPercent);
                        }
                    });

                    const cleanupDownloadUi = () => {
                        if (fallbackTimeout) clearTimeout(fallbackTimeout);
                        if (fallbackInterval) clearInterval(fallbackInterval);
                        if (removeProgressListener) removeProgressListener();
                    };

                    // Fallback animation for small files (if no progress events fire within 500ms)
                    fallbackTimeout = setTimeout(() => {
                        if (!hasReceivedProgress && activeToast === downloadToast) {
                            let mockPercent = 0;
                            fallbackInterval = setInterval(() => {
                                mockPercent += Math.random() * 15;
                                if (mockPercent > 90) mockPercent = 90;
                                updateToast(mockPercent);
                            }, 200);
                        }
                    }, 500);

                    try {
                        const result = await window.kaiLauncher.downloadModrinthVersion({
                            versionId,
                            projectType,
                            // UUID/mp profile ids are the same instance folders used at launch.
                            // Local-only ids intentionally remain on the shared game folder.
                            instanceId: targetProfile.instance || (
                                /^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.test(String(targetProfile.id || ''))
                                    ? targetProfile.id
                                    : null
                            )
                        });

                        cleanupDownloadUi();

                        if (result?.success) {
                            updateToast(100);
                            finishToast(true, targetProfile.name, null, downloadToast);
                            if (window.kaiDownloadToast?.has?.(sharedToastId)) {
                                window.kaiDownloadToast.complete(sharedToastId, 'Downloaded');
                            }
                        } else {
                            const message = result?.error || 'Download failed.';
                            console.error('[KaiLauncher Modrinth] Download failed:', message);
                            const statusEl = document.getElementById('modrinthStatus');
                            if (statusEl) statusEl.textContent = message;
                            finishToast(false, targetProfile.name, message, downloadToast);
                            if (window.kaiDownloadToast?.has?.(sharedToastId)) {
                                window.kaiDownloadToast.error(sharedToastId, message);
                            }
                        }
                    } catch (err) {
                        cleanupDownloadUi();
                        const message = err?.message || 'Download failed.';
                        console.error('[KaiLauncher Modrinth] Download failed:', err);
                        const statusEl = document.getElementById('modrinthStatus');
                        if (statusEl) statusEl.textContent = message;
                        finishToast(false, targetProfile.name, message, downloadToast);
                        if (window.kaiDownloadToast?.has?.(sharedToastId)) {
                            window.kaiDownloadToast.error(sharedToastId, message);
                        }
                    }
                });
            });

        } catch (err) {
            console.error('[KaiLauncher Modrinth] Failed to load version data:', err);
            grid.innerHTML = `<div class="kai-picker-loading" style="color:#e5484d">Failed to load version data: ${err.message}</div>`;
        }
    }, true);
})();