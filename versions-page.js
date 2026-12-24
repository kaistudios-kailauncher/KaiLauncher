(() => {
    'use strict';

    const api = window.kaiLauncher;
    const $ = id => document.getElementById(id);

    const STORAGE_KEY = 'kaiLauncherInstalledVersions';

    let versions = [];
    let selectedVersion = '';
    let installedVersions = new Set();
    let installing = false;
    let loader = 'vanilla';
    let loaderVersion = null;
    let targetLookup = 0;

    const LOADER_LABELS = {
        vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge',
        neoforge: 'NeoForge', optifine: 'OptiFine', labymod: 'LabyMod'
    };
    // Recognises loader folders. exec() mirrors RegExp: [full, loader, loaderVersion, gameVersion]
    const LOADER_ID = {
        exec(id) {
            const text = String(id || '');
            let match = /^(fabric|quilt)-loader-(.+?)-(\d+\.\d+(?:\.\d+)?(?:-(?:pre|rc)\d+)?|\d{2}w\d+[a-z])$/.exec(text);
            if (match) return match;

            match = /^(\d+\.\d+(?:\.\d+)?)-forge-(.+)$/.exec(text);
            if (match) return [text, 'forge', match[2], match[1]];

            match = /^neoforge-(\d+)\.(\d+)\.[\w.+-]+$/.exec(text);
            if (match) {
                const loaderVersion = text.slice('neoforge-'.length);
                const game = match[2] === '0' ? `1.${match[1]}` : `1.${match[1]}.${match[2]}`;
                return [text, 'neoforge', loaderVersion, game];
            }

            match = /^(\d+\.\d+(?:\.\d+)?)-OptiFine_(.+)$/i.exec(text);
            if (match) return [text, 'optifine', match[2], match[1]];

            return null;
        }
    };

    function readInstalled() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
            installedVersions = new Set(Array.isArray(saved) ? saved : []);
        } catch {
            installedVersions = new Set();
        }
    }

    function saveInstalled() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...installedVersions]));
    }

    function message(value) {
        const element = $('versionsDetailMessage');
        if (element) element.textContent = value;
    }

    function getVersion(id) {
        return versions.find(version => version.id === id);
    }

    function selectHomeVersion(id) {
        const select = $('version');
        if (!select || !id) return;

        // Loader ids (fabric-loader-...) aren't in Mojang's manifest.
        if (![...select.options].some(option => option.value === id)) {
            const option = document.createElement('option');
            option.value = id;
            option.textContent = id;
            select.appendChild(option);
        }

        select.value = id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function updateDetails(version) {
        if (!version) return;

        selectedVersion = version.id;

        $('versionsSelectedTitle').textContent = version.id;

        const description = document.querySelector('.version-detail-description');
        if (description) {
            description.textContent = version.type === 'snapshot'
                ? `Minecraft snapshot ${version.id}. Experimental development build.`
                : `Minecraft Java Edition ${version.id}. Official release.`;
        }

        const tags = document.querySelector('.version-detail-tags');

        if (tags) {
            tags.replaceChildren();

            [
                'Java Edition',
                LOADER_LABELS[loader] || 'Vanilla',
                version.type === 'snapshot' ? 'Snapshot' : 'Official Release',
                version.releaseTime
                    ? new Date(version.releaseTime).toLocaleDateString()
                    : 'Release date unavailable'
            ].forEach(value => {
                const tag = document.createElement('span');
                tag.textContent = value;
                tags.appendChild(tag);
            });
        }

        const dropdown = $('versionsDetailVersion');
        if (dropdown) dropdown.value = version.id;

        highlightCard();
        updateActionButton();
        refreshTarget();
    }

    // The id of the folder this selection installs to / launches from.
    function targetId() {
        if (!selectedVersion) return '';
        if (loader === 'vanilla') return selectedVersion;
        if (!loaderVersion) return '';
        if (loader === 'forge') return `${selectedVersion}-forge-${loaderVersion}`;
        if (loader === 'neoforge') return `neoforge-${loaderVersion}`;
        return `${loader}-loader-${loaderVersion}-${selectedVersion}`;
    }

    // Resolves the newest stable loader version for the selected Minecraft
    // version, then checks whether the target is installed.
    async function refreshTarget() {
        const lookup = ++targetLookup;

        if (loader === 'vanilla') {
            loaderVersion = null;
            selectHomeVersion(selectedVersion);
            checkInstallation();
            return;
        }

        loaderVersion = null;
        updateActionButton();
        message(`Looking up ${LOADER_LABELS[loader]} for Minecraft ${selectedVersion}...`);

        let result = null;

        try {
            result = await api.getLoaderVersions({ loader, gameVersion: selectedVersion });
        } catch (error) {
            result = { success: false, error: error.message };
        }

        if (lookup !== targetLookup) return;

        const list = Array.isArray(result?.versions) ? result.versions : [];
        const pick = list.find(item => item.stable) || list[0];

        if (!result?.success || !pick) {
            message(`${LOADER_LABELS[loader]} is not available for Minecraft ${selectedVersion}.`);
            updateActionButton();
            return;
        }

        loaderVersion = pick.version;
        updateActionButton();
        checkInstallation();
    }

    function highlightCard() {
        document.querySelectorAll('#versionList .version-card').forEach(card => {
            const id = card.querySelector('.version-name')?.textContent?.trim();
            card.classList.toggle('active', id === selectedVersion);
            card.setAttribute('aria-pressed', String(id === selectedVersion));
        });
    }

    async function checkInstallation() {
        const id = targetId();
        if (!id) return;

        message(`Checking ${id} installation...`);

        try {
            const result = await api.generateClasspath(id);
            const installed = Boolean(result?.success && result.classpath);

            if (targetId() !== id) return;

            if (installed) {
                installedVersions.add(id);
                saveInstalled();
                renderHomeInstalled();
                if (loader !== 'vanilla') selectHomeVersion(id);
                message(`${id} is installed and ready to launch.`);
            } else {
                installedVersions.delete(id);
                saveInstalled();
                renderHomeInstalled();
                message(`${id} is not installed. Download it to play.`);
            }
        } catch {
            if (targetId() === id) {
                installedVersions.delete(id);
                saveInstalled();
                renderHomeInstalled();
                message(`${id} is not installed. Download it to play.`);
            }
        } finally {
            updateActionButton();
        }
    }

    function updateActionButton() {
        const button = $('versionsLaunchButton');
        if (!button) return;

        button.disabled = installing || (loader !== 'vanilla' && !loaderVersion);

        const ready = installedVersions.has(targetId());

        // The icon in front of the label comes from CSS (data-state).
        button.dataset.state = installing ? 'busy' : ready ? 'launch' : 'download';
        button.textContent = installing
            ? 'Installing...'
            : ready
                ? 'Launch'
                : 'Download';
    }

    function showProgress(percent, status) {
        const wrapper = $('versionsProgress');
        const fill = $('versionsProgressFill');
        const label = $('versionsProgressLabel');

        if (wrapper) wrapper.classList.remove('hidden');

        if (fill) {
            const value = Math.max(0, Math.min(100, Number(percent) || 0));
            fill.style.width = `${value}%`;
        }

        if (label) {
            label.textContent = status || `Installing ${percent}%`;
        }
    }

    // CHANGED: write the installed version into the shared 'kai_profiles'
    // store (same store the Profiles tab reads) and refresh the UI.
    // addProfile() skips duplicates (same version + loader).
    function saveProfileForVersion(id, loader = 'vanilla', isolated = false) {
        const store = window.kaiProfileStore;
        if (!store || !id) return;

        const loaderInfo = LOADER_ID.exec(id);
        const detectedLoader = loaderInfo?.[1] || loader;
        // Base Minecraft version: parent folder for loader ids, id itself for vanilla.
        const baseVersion = detectedLoader === 'vanilla'
            ? id
            : (loaderInfo?.[3] || selectedVersion || id);
        const info = getVersion(baseVersion);

        store.addProfile({
            version: id,
            versionId: id,
            minecraftVersion: baseVersion,
            loader: detectedLoader,
            name: detectedLoader === 'vanilla'
                ? undefined
                : `${LOADER_LABELS[detectedLoader] || detectedLoader} ${baseVersion}`,
            isolated,
            type: info?.type === 'release' ? 'release' : 'snapshot'
        });

        window.dispatchEvent(new Event('kai-profiles-updated'));
        window.renderProfiles?.();
    }

    async function downloadVersion() {
        if (!targetId() || installing) return;

        if (typeof api?.installMinecraftVersion !== 'function') {
            message('Installer API unavailable. Check preload.js.');
            return;
        }

        const id = targetId();
        const gameVersion = selectedVersion;
        const activeLoader = loader;
        const activeLoaderVersion = loaderVersion;

        installing = true;
        updateActionButton();
        showProgress(0, `Preparing ${id}...`);
        message(`Installing ${id}...`);

        const homeInstallButton = $('installVersionButton');
        if (homeInstallButton) homeInstallButton.disabled = true;

        try {
            const result = activeLoader === 'vanilla'
                ? await api.installMinecraftVersion(gameVersion)
                : await api.installLoader({
                    loader: activeLoader,
                    gameVersion,
                    loaderVersion: activeLoaderVersion
                });

            if (!result || result.success === false) {
                throw new Error(result?.error || 'Installation failed.');
            }

            installedVersions.add(id);
            saveInstalled();
            renderHomeInstalled();

            // CHANGED: auto-create the profile as soon as the install finishes.
            saveProfileForVersion(id, activeLoader, true);

            showProgress(100, 'Installation completed!');
            message(`${id} installed successfully. You can now launch it.`);
        } catch (error) {
            message(error.message || 'Minecraft installation failed.');
            showProgress(0, error.message || 'Installation failed.');
        } finally {
            installing = false;
            if (homeInstallButton) homeInstallButton.disabled = false;
            updateActionButton();
        }
    }

    function launchVersion(id) {
        if (!id) return;

        // CHANGED: make sure versions installed before this fix also get a profile.
        saveProfileForVersion(id, LOADER_ID.exec(id)?.[1] || 'vanilla');

        selectHomeVersion(id);

        const launchButton = $('launchButton');

        if (!launchButton) {
            message('Home Screen launch button was not found.');
            return;
        }

        launchButton.click();
    }

    function handleMainAction() {
        const id = targetId();
        if (!id || installing) return;

        if (installedVersions.has(id)) {
            launchVersion(id);
        } else {
            downloadVersion();
        }
    }

    function renderHomeInstalled() {
        const container = $('instancesList');
        if (!container) return;

        container.querySelectorAll('.kai-installed-version').forEach(card => {
            card.remove();
        });

        [...installedVersions].sort().reverse().forEach(id => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'kai-installed-version';
            card.style.cssText = [
                'display:flex',
                'align-items:center',
                'gap:14px',
                'width:100%',
                'padding:16px',
                'margin:10px 0',
                'border:1px solid var(--border)',
                'border-radius:12px',
                'background:var(--panel)',
                'color:var(--text)',
                'text-align:left',
                'cursor:pointer'
            ].join(';');

            const icon = document.createElement('span');
            icon.className = 'ki ki-package';
            icon.style.fontSize = '24px';

            const details = document.createElement('span');
            details.style.cssText = 'display:flex;flex:1;flex-direction:column;gap:5px';

            const title = document.createElement('strong');
            const loaderMatch = LOADER_ID.exec(id);
            title.textContent = loaderMatch
                ? `${LOADER_LABELS[loaderMatch[1]]} ${loaderMatch[3]}`
                : `Minecraft ${id}`;

            const subtitle = document.createElement('small');
            subtitle.textContent = loaderMatch
                ? `${LOADER_LABELS[loaderMatch[1]]} ${loaderMatch[2]} • Installed`
                : 'Vanilla Java Edition • Installed';
            subtitle.style.color = 'var(--muted)';

            details.append(title, subtitle);

            const launch = document.createElement('span');
            const playIcon = document.createElement('i');
            playIcon.className = 'ki ki-play';
            launch.append(playIcon, ' LAUNCH');
            launch.style.cssText = 'display:inline-flex;align-items:center;gap:6px';
            launch.style.fontSize = '11px';
            launch.style.fontWeight = '800';

            card.append(icon, details, launch);

            card.addEventListener('click', () => {
                const loaderInfo = LOADER_ID.exec(id);

                if (loaderInfo) {
                    // Loader folders launch directly; no Versions-page selection needed.
                    launchVersion(id);
                    return;
                }

                const version = getVersion(id);

                if (version) {
                    updateDetails(version);
                } else {
                    selectHomeVersion(id);
                }

                launchVersion(id);
            });

            container.appendChild(card);
        });
    }

    function populateDropdown() {
        const dropdown = $('versionsDetailVersion');
        if (!dropdown) return;

        dropdown.replaceChildren();

        versions.forEach(version => {
            const option = document.createElement('option');
            option.value = version.id;
            option.textContent = version.id;
            dropdown.appendChild(option);
        });
    }

    function setupEvents() {
        $('versionList')?.addEventListener('click', event => {
            const card = event.target.closest('.version-card');
            if (!card) return;

            const id = card.querySelector('.version-name')?.textContent?.trim();
            const version = getVersion(id);

            if (version) updateDetails(version);
        }, true);

        $('versionsDetailVersion')?.addEventListener('change', event => {
            const version = getVersion(event.target.value);
            if (version) updateDetails(version);
        });

        $('versionsLaunchButton')?.addEventListener('click', handleMainAction);

        // A profile's files were deleted from the Profiles tab.
        window.addEventListener('kai-version-deleted', event => {
            const id = event.detail?.id;
            if (!id) return;

            installedVersions.delete(id);
            saveInstalled();
            renderHomeInstalled();
            updateActionButton();

            if (targetId() === id) {
                message(`${id} is not installed. Download it to play.`);
            }
        });

        $('versionsDetailLoader')?.addEventListener('change', event => {
            loader = Object.hasOwn(LOADER_LABELS, event.target.value) ? event.target.value : 'vanilla';

            const version = getVersion(selectedVersion);
            if (version) updateDetails(version);
        });

        document.querySelectorAll('.versions-back, .versions-view-button').forEach(button => {
            button.addEventListener('click', () => {
                document.querySelector('[data-page="home"]')?.click();
            });
        });

        api?.onInstallProgress?.(progress => {
            if (!progress || progress.version !== selectedVersion) return;
            showProgress(progress.percent, progress.status);
        });
    }

    async function initialize() {
        readInstalled();
        setupEvents();
        renderHomeInstalled();

        if (typeof api?.getMinecraftVersions !== 'function') {
            message('Minecraft versions API unavailable.');
            return;
        }

        try {
            const result = await api.getMinecraftVersions();

            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not load Minecraft versions.');
            }

            versions = Array.isArray(result)
                ? result
                : (result.versions || []);

            if (!versions.length) {
                throw new Error('No Minecraft versions found.');
            }

            populateDropdown();

            const homeVersion = $('version')?.value;
            const firstRelease = versions.find(version => version.type === 'release');
            const selected = getVersion(homeVersion) || firstRelease || versions[0];

            updateDetails(selected);

            const status = $('manifestStatus');
            if (status) {
                status.textContent = `${versions.length} Minecraft versions available.`;
            }
        } catch (error) {
            message(error.message || 'Could not initialize Versions page.');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    } else {
        initialize();
    }
})();