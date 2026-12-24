(() => {
    'use strict';

    // CHANGED: single source of truth for every profile in the launcher.
    const STORAGE_KEY = 'kai_profiles';

    // Old key + marker, only used for a one-time migration (see loadStoredProfiles).
    const LEGACY_KEY = 'kaiLauncherInstances';
    const EMPTY_MARKER = '__kai_empty_profiles__';
    const LEGACY_PLACEHOLDER_ID = 'default-vanilla';

    // Versions whose profile the user deleted while keeping the files on disk.
    // The disk scan skips these so a deleted profile doesn't come back on restart.
    const IGNORED_KEY = 'kai_profiles_ignored';

    // Rolling copy of the last non-empty profile list. If the live store key
    // disappears or gets corrupted, startup restores this instead of showing
    // an empty library.
    const BACKUP_KEY = 'kai_profiles_backup';

    // Ids of profiles removed from the UI so the fallback import from the main
    // process can never bring a deleted profile back.
    const DELETED_KEY = 'kai_profiles_deleted';

    // Which profile card the user launched last (decides the game folder).
    const ACTIVE_PROFILE_KEY = 'kai_active_profile';
    // Which profile card is currently selected in the Profiles tab (drives the
    // highlighted card border and the floating Mods bag button).
    const SELECTED_PROFILE_KEY = 'kai_selected_profile';
    const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;
    // Instance ids the main process accepts (getInstanceDirectory): modpack
    // instances ("mp-...") and UUID profile folders. Local-only profile ids
    // (e.g. "profile-...") must not be sent as launch instanceId.
    const MAIN_INSTANCE_ID = /^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;

    const $ = id => document.getElementById(id);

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

    const LABELS = {
        vanilla: 'Vanilla',
        fabric: 'Fabric',
        forge: 'Forge',
        neoforged: 'NeoForge',
        neoforge: 'NeoForge',
        quilt: 'Quilt',
        optifine: 'OptiFine',
        labymod: 'LabyMod',
        modpack: 'Modpack'
    };

    // Set while a profile card is launching, so the global launch-button
    // listener doesn't overwrite lastPlayed on a different profile.
    let launchingFromProfile = false;

    let selectedProfileId = null;
    try {
        selectedProfileId = localStorage.getItem(SELECTED_PROFILE_KEY) || null;
    } catch { /* ignore */ }

    // ========================================
    // HELPERS
    // ========================================

    // "1.21.10" -> release, "1.21.10-rc1" / "25w14a" -> snapshot
    function inferType(version) {
        return /^\d+\.\d+(\.\d+)?$/.test(String(version || '')) ? 'release' : 'snapshot';
    }

    function detectLoader(profile) {
        // CHANGED: trust an explicit, known loader first.
        const explicit = String(profile.loader || '').toLowerCase();
        if (LABELS[explicit]) return explicit;

        const value = [
            profile.loader,
            profile.type,
            profile.name,
            profile.description
        ].join(' ').toLowerCase();

        if (value.includes('modpack') || value.includes('mrpack')) return 'modpack';
        if (value.includes('neoforge') || value.includes('neoforged')) return 'neoforge';
        if (value.includes('fabric')) return 'fabric';
        if (value.includes('forge')) return 'forge';
        if (value.includes('quilt')) return 'quilt';
        if (value.includes('optifine')) return 'optifine';
        if (value.includes('labymod')) return 'labymod';

        return 'vanilla';
    }

    function isBuiltinLoaderIconPath(value) {
        return typeof value === 'string' &&
            /^(?:\.\/)?assets\/loaders\/[A-Za-z0-9 ._()+-]+$/.test(value.trim());
    }

    // A real modpack profile is one imported from Modrinth/.mrpack (or a
    // modpack-type profile). Plain loader profiles (Fabric/Forge/Quilt/
    // NeoForge/OptiFine/LabyMod) must always use the built-in official icons.
    function isModpackProfile(profile) {
        if (!profile || typeof profile !== 'object') return false;
        const loader = String(profile.loader || '').trim().toLowerCase();
        const source = String(profile.source || '').trim().toLowerCase();
        const instanceId = String(profile.instance || profile.instanceId || '').trim();

        return loader === 'modpack' ||
            source === 'modrinth' ||
            source === 'mrpack' ||
            instanceId.startsWith('mp-');
    }

    function isVanillaOnlyProfile(profile) {
        return !isModpackProfile(profile);
    }

    function getLaunchVersion(profile) {
        return String(
            profile?.versionId ||
            profile?.version ||
            profile?.minecraftVersion ||
            profile?.gameVersion ||
            ''
        ).trim();
    }

    // Normalise anything we read so the rest of the file can trust the shape:
    // { id, name, version, versionId, minecraftVersion, loader, type, lastPlayed, iconData, iconUrl, iconPath, icon }
    function normalizeProfile(profile) {
        const launchVersion = String(
            profile.version || profile.versionId || profile.minecraftVersion || ''
        ).trim();
        const loader = detectLoader(profile);
        const modpack = isModpackProfile(profile);

        let iconData = profile.iconData || null;
        let iconUrl = profile.iconUrl || profile.icon_url || null;
        let iconPath = profile.iconPath || null;
        let modrinthProjectId = profile.modrinthProjectId || profile.projectId || profile.project_id || null;
        let icon = profile.icon || null;

        if (!modpack) {
            // Strip random remote/Modrinth icon data that older versions cached
            // onto loader profiles.
            iconData = null;
            iconUrl = null;
            iconPath = null;
            modrinthProjectId = null;
            if (icon && !isBuiltinLoaderIconPath(icon)) icon = null;
        }

        const rawInstance = String(profile.instance || profile.instanceId || '').trim();
        const instance = MAIN_INSTANCE_ID.test(rawInstance) ? rawInstance : null;

        return {
            ...profile,
            id: String(profile.id),
            name: String(profile.name || (launchVersion ? `Minecraft ${launchVersion}` : 'Minecraft Profile')),
            version: launchVersion,
            versionId: launchVersion,
            minecraftVersion: String(
                profile.minecraftVersion || profile.gameVersion || launchVersion
            ).trim(),
            loader,
            instance,
            description: String(profile.description || ''),
            source: profile.source || null,
            iconData,
            iconUrl,
            iconPath,
            icon,
            modrinthProjectId,
            type: profile.type === 'release' || profile.type === 'snapshot'
                ? profile.type
                : inferType(launchVersion),
            lastPlayed: Number(profile.lastPlayed) || null
        };
    }

    // ========================================
    // STORAGE
    // ========================================

    function readBackupProfiles() {
        try {
            const raw = localStorage.getItem(BACKUP_KEY);
            if (!raw) return [];

            const parsed = JSON.parse(raw);
            const list = Array.isArray(parsed)
                ? parsed
                : (Array.isArray(parsed?.profiles) ? parsed.profiles : []);

            return list.filter(profile =>
                profile &&
                typeof profile === 'object' &&
                profile.id &&
                profile.id !== EMPTY_MARKER
            );
        } catch {
            return [];
        }
    }

    function loadStoredProfiles() {
        const raw = localStorage.getItem(STORAGE_KEY);

        if (raw !== null) {
            let parsed = null;
            let valid = false;

            try {
                parsed = JSON.parse(raw);
                valid = Array.isArray(parsed);
            } catch { /* corrupted store: fall through to the backup */ }

            if (valid && parsed.some(profile => profile && profile.id !== EMPTY_MARKER)) {
                return parsed;
            }

            // The live key was emptied or corrupted (for example by an older
            // build sharing this storage): recover the rolling backup.
            const restored = readBackupProfiles();
            if (restored.length) {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(restored));
                return restored;
            }

            return valid ? parsed : [];
        }

        // The live key is completely missing (storage was cleared): recover the
        // rolling backup before falling back to the legacy migration.
        const restored = readBackupProfiles();
        if (restored.length) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(restored));
            return restored;
        }

        let migrated = [];

        try {
            const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]');

            if (Array.isArray(legacy)) {
                migrated = legacy.filter(profile =>
                    profile &&
                    profile.id !== EMPTY_MARKER &&
                    !(profile.id === LEGACY_PLACEHOLDER_ID && !profile.version)
                );
            }
        } catch {
            migrated = [];
        }

        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
    }

    function readProfiles() {
        try {
            return loadStoredProfiles()
                .filter(profile => profile && profile.id !== EMPTY_MARKER)
                .map(normalizeProfile);
        } catch (error) {
            console.error('[Profiles] Could not read profiles:', error);
            return [];
        }
    }

    function newProfileId() {
        return `profile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }

    function readIgnored() {
        try {
            const saved = JSON.parse(localStorage.getItem(IGNORED_KEY) || '[]');
            return new Set(Array.isArray(saved) ? saved.map(String) : []);
        } catch {
            return new Set();
        }
    }

    function writeIgnored(set) {
        localStorage.setItem(IGNORED_KEY, JSON.stringify([...set]));
    }

    function readDeleted() {
        try {
            const saved = JSON.parse(localStorage.getItem(DELETED_KEY) || '[]');
            return new Set(Array.isArray(saved) ? saved.map(String) : []);
        } catch {
            return new Set();
        }
    }

    function writeDeleted(set) {
        try {
            localStorage.setItem(DELETED_KEY, JSON.stringify([...set]));
        } catch { /* ignore */ }
    }

    function saveProfiles(profiles) {
        const normalized = Array.isArray(profiles) ? profiles.map(normalizeProfile) : [];
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));

        if (normalized.length) {
            try {
                localStorage.setItem(BACKUP_KEY, JSON.stringify({
                    savedAt: Date.now(),
                    profiles: normalized
                }));
            } catch { /* ignore */ }
        }

        renderAll();
    }

    function writeSelectedProfileId(id) {
        try {
            if (id) localStorage.setItem(SELECTED_PROFILE_KEY, id);
            else localStorage.removeItem(SELECTED_PROFILE_KEY);
        } catch { /* ignore */ }
    }

    // Resolve the single selected profile. Falls back to the last launched
    // profile, then the profile matching the version picker, then the first
    // profile, so a selection always survives re-renders and deletions.
    function getSelectedProfile(profiles) {
        const list = Array.isArray(profiles) ? profiles : readProfiles();

        if (!list.length) {
            // Keep the stored selection: the list can be temporarily empty
            // while profiles are restored from the backup/main sync.
            return null;
        }

        let profile = selectedProfileId
            ? list.find(item => item.id === selectedProfileId)
            : null;

        if (!profile) {
            const activeId = localStorage.getItem(ACTIVE_PROFILE_KEY);
            profile = (activeId && list.find(item => item.id === activeId)) || null;
        }

        if (!profile) {
            const version = $('version')?.value || '';
            if (version) {
                profile = list.find(item => getLaunchVersion(item) === version) || null;
            }
        }

        if (!profile) {
            profile = list
                .filter(item => Number(item.lastPlayed) > 0)
                .sort((a, b) => Number(b.lastPlayed) - Number(a.lastPlayed))[0] || null;
        }

        profile = profile || list[0];

        if (profile && profile.id !== selectedProfileId) {
            selectedProfileId = profile.id;
            writeSelectedProfileId(selectedProfileId);
        }

        return profile || null;
    }

    function getSelectedContext() {
        const profile = getSelectedProfile();
        if (!profile) return null;

        const version = getLaunchVersion(profile);

        return {
            profileId: profile.id,
            name: profile.name || '',
            version,
            versionId: version,
            instance: profile.instance || null,
            loader: detectLoader(profile),
            minecraftVersion: profile.minecraftVersion || version
        };
    }

    function notifySelectedProfile(profile) {
        window.dispatchEvent(new CustomEvent('kai-profile-selected', {
            detail: {
                profileId: profile?.id || null,
                profile: profile || null
            }
        }));
    }

    function syncSelectedCardUI() {
        const container = $('managedProfilesList');
        if (!container) return;

        container.querySelectorAll('.managed-profile-card').forEach(card => {
            card.classList.toggle('is-selected', card.dataset.profileId === selectedProfileId);
        });
    }

    // Clicking a profile card marks it as the active/selected profile. Launch
    // and delete buttons are never treated as card selection clicks.
    function selectProfile(profileId) {
        const profiles = readProfiles();
        const profile = profiles.find(item => item.id === profileId);
        if (!profile) return null;

        selectedProfileId = profile.id;
        writeSelectedProfileId(selectedProfileId);

        try {
            localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
        } catch { /* ignore */ }

        syncSelectedCardUI();
        notifySelectedProfile(profile);
        return profile;
    }

    // CHANGED: accepts `icon`, `iconData`, `iconUrl`, `iconPath` so the
    // Modrinth logo isn't lost during save.
    function addProfile({
        version,
        versionId,
        loader = 'vanilla',
        type,
        name,
        description,
        isolated = false,
        unique = false,
        id,
        instance,
        icon,
        iconData,
        iconUrl,
        iconPath,
        modrinthProjectId,
        minecraftVersion,
        source
    } = {}) {
        version = String(versionId || version || '').trim();
        if (!version) return null;

        const normalizedLoader = String(loader || 'vanilla').trim().toLowerCase() || 'vanilla';
        const modpack = normalizedLoader === 'modpack' ||
            source === 'modrinth' ||
            source === 'mrpack' ||
            String(instance || id || '').startsWith('mp-');

        // Loader profiles never carry Modrinth/remote icon data.
        if (!modpack) {
            iconData = null;
            iconUrl = null;
            iconPath = null;
            modrinthProjectId = null;
            if (icon && !isBuiltinLoaderIconPath(icon)) icon = null;
            if (!icon) icon = ICONS[normalizedLoader === 'neoforged' ? 'neoforge' : normalizedLoader] || ICONS.vanilla;
        }

        // Installing / launching a version again un-hides it.
        const ignored = readIgnored();
        if (ignored.delete(version)) writeIgnored(ignored);

        // A profile re-added with an explicit id is no longer tombstoned.
        if (id) {
            const deletedIds = readDeleted();
            if (deletedIds.delete(String(id))) writeDeleted(deletedIds);
        }

        const profiles = readProfiles();

        const existing = unique ? null : profiles.find(
            profile => profile.version === version && profile.loader === normalizedLoader
        );

        if (existing) {
            let updated = false;
            if (description && existing.description !== description) { existing.description = description; updated = true; }
            if (modpack) {
                if (!existing.iconData && iconData) { existing.iconData = iconData; updated = true; }
                if (!existing.iconUrl && iconUrl) { existing.iconUrl = iconUrl; updated = true; }
                if (!existing.iconPath && iconPath) { existing.iconPath = iconPath; updated = true; }
                if (!existing.modrinthProjectId && modrinthProjectId) { existing.modrinthProjectId = modrinthProjectId; updated = true; }
                if (!existing.icon && icon) { existing.icon = icon; updated = true; }
            } else {
                if (icon && existing.icon !== icon) { existing.icon = icon; updated = true; }
            }
            if (minecraftVersion && existing.minecraftVersion !== minecraftVersion) {
                existing.minecraftVersion = minecraftVersion;
                updated = true;
            }
            if (updated) saveProfiles(profiles);
            return existing;
        }

        const profileId = SAFE_ID.test(String(id || '')) ? id : newProfileId();
        const instanceCandidate = String(instance || '').trim();
        const instanceId = MAIN_INSTANCE_ID.test(instanceCandidate)
            ? instanceCandidate
            : (isolated && MAIN_INSTANCE_ID.test(profileId) ? profileId : undefined);

        const profile = normalizeProfile({
            id: profileId,
            instance: instanceId,
            name: name || `Minecraft ${version}`,
            description: description || '',
            version,
            versionId: version,
            minecraftVersion: minecraftVersion || version,
            loader: normalizedLoader,
            type: type || inferType(version),
            icon: icon || null,
            iconData: iconData || null,
            iconUrl: iconUrl || null,
            iconPath: iconPath || null,
            modrinthProjectId: modrinthProjectId || null,
            source: source || null,
            lastPlayed: null
        });

        profiles.push(profile);
        saveProfiles(profiles); // also re-renders Profiles + Home

        return profile;
    }

    // ========================================
    // DISK SYNC
    // ========================================

    let diskSync = null;

    async function resolveProfileIconOnSync(api, profile) {
        if (!profile || profile.iconData) return false;
        if (!isModpackProfile(profile)) return false;

        let iconUrl = profile.iconUrl || null;
        const projectId = profile.modrinthProjectId || null;

        // Only resolve by an explicit Modrinth project id. Never search
        // Modrinth by profile name — that attached random project icons to
        // loader profiles (and to modpacks with custom names).
        if (!iconUrl && projectId) {
            try {
                if (typeof api?.getModrinthProject === 'function') {
                    const res = await api.getModrinthProject(projectId);
                    if (res?.success && res.project?.icon_url) {
                        iconUrl = res.project.icon_url;
                    }
                } else {
                    const resp = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}`);
                    if (resp.ok) {
                        const project = await resp.json();
                        if (project?.icon_url) iconUrl = project.icon_url;
                    }
                }
            } catch { /* ignore */ }
        }

        if (!iconUrl) return false;

        let changed = false;
        if (!profile.iconUrl) {
            profile.iconUrl = iconUrl;
            changed = true;
        }

        if (typeof api?.saveModrinthIcon === 'function') {
            try {
                const saved = await api.saveModrinthIcon(iconUrl, projectId);
                if (saved?.success) {
                    if (saved.iconData && !profile.iconData) {
                        profile.iconData = saved.iconData;
                        changed = true;
                    }
                    if (saved.iconPath && !profile.iconPath) {
                        profile.iconPath = saved.iconPath;
                        changed = true;
                    }
                }
            } catch { /* ignore */ }
        }

        if (changed && profile.id && typeof api?.updateProfile === 'function') {
            try {
                const patch = { iconUrl: profile.iconUrl };
                if (profile.iconData) patch.iconData = profile.iconData;
                if (profile.iconPath) patch.iconPath = profile.iconPath;
                if (profile.modrinthProjectId) patch.modrinthProjectId = profile.modrinthProjectId;
                await api.updateProfile(profile.id, patch);
            } catch { /* ignore */ }
        }

        return changed;
    }

    const MAIN_PROFILE_ID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

    // Keep lastPlayed in the main process profiles.json too, so Recently Played
    // survives a local-storage wipe. Local-only ids ("profile-...") are skipped.
    async function persistProfileLastPlayed(profile) {
        const api = window.kaiLauncher;
        const id = String(profile?.id || '');
        const lastPlayed = Number(profile?.lastPlayed);

        if (!MAIN_PROFILE_ID.test(id)) return false;
        if (!Number.isFinite(lastPlayed) || lastPlayed <= 0) return false;
        if (typeof api?.updateProfile !== 'function') return false;

        try {
            const result = await api.updateProfile(id, { lastPlayed });
            return result?.success !== false;
        } catch {
            return false;
        }
    }

    function syncFromDisk() {
        const api = window.kaiLauncher;

        if (typeof api?.scanInstalledVersions !== 'function') {
            return Promise.resolve(false);
        }

        if (diskSync) return diskSync;

        const run = async () => {
            try {
                let installedVersions = [];

                try {
                    const result = await api.scanInstalledVersions();
                    if (result?.success && Array.isArray(result.versions)) {
                        installedVersions = result.versions;
                    }
                } catch { /* keep syncing profiles from main below */ }

                const rawStored = (() => {
                    try { return loadStoredProfiles(); } catch { return []; }
                })();
                const staleLoaderIcons = rawStored.some(profile =>
                    profile &&
                    profile.id !== EMPTY_MARKER &&
                    !isModpackProfile(profile) &&
                    (
                        profile.iconData ||
                        profile.iconUrl ||
                        profile.iconPath ||
                        profile.modrinthProjectId ||
                        (profile.icon && !isBuiltinLoaderIconPath(profile.icon))
                    )
                );

                const profiles = readProfiles();
                const ignored = readIgnored();
                const deletedIds = readDeleted();
                const lastPlayedToPersist = [];
                let changed = staleLoaderIcons;

                // Main-process records (profiles.json) are the authoritative
                // copy of every profile created by the launcher. Load them even
                // when the local list is only partially damaged.
                let mainProfiles = [];
                if (typeof api?.loadProfiles === 'function') {
                    try {
                        const mainRes = await api.loadProfiles();
                        mainProfiles = Array.isArray(mainRes?.profiles) ? mainRes.profiles : [];
                    } catch {
                        // Best-effort profile/icon sync from main process.
                    }
                }

                // Recover main-process profiles missing from localStorage
                // (e.g. an older build sharing this userData overwrote
                // kai_profiles with its own shorter list). Local-only profiles
                // stay intact and profiles deleted in the UI stay deleted.
                mainProfiles.forEach(item => {
                    if (!item?.id) return;
                    const id = String(item.id);
                    if (deletedIds.has(id)) return;
                    if (profiles.some(profile => profile.id === id)) return;
                    if (item.instance && profiles.some(profile => profile.instance && profile.instance === item.instance)) return;

                    profiles.push(normalizeProfile(item));
                    changed = true;
                });

                // Merge metadata from main into the local profiles.
                profiles.forEach(profile => {
                    let match = mainProfiles.find(item => item?.id === profile.id);

                    if (!match) {
                        match = mainProfiles.find(item =>
                            (item?.instance && profile.instance && item.instance === profile.instance) ||
                            (item?.name && profile.name && item.name.trim().toLowerCase() === profile.name.trim().toLowerCase())
                        );
                    }

                    if (!match) return;

                    const modpack = isModpackProfile(profile) || isModpackProfile(match);

                    if (modpack) {
                        if (!profile.iconData && match.iconData) {
                            profile.iconData = match.iconData;
                            changed = true;
                        }
                        if (!profile.iconUrl && match.iconUrl) {
                            profile.iconUrl = match.iconUrl;
                            changed = true;
                        }
                        if (!profile.iconPath && match.iconPath) {
                            profile.iconPath = match.iconPath;
                            changed = true;
                        }
                        if (!profile.icon && match.icon) {
                            profile.icon = match.icon;
                            changed = true;
                        }
                        if (!profile.modrinthProjectId && match.modrinthProjectId) {
                            profile.modrinthProjectId = match.modrinthProjectId;
                            changed = true;
                        }
                    }

                    if (match.source && !profile.source) {
                        profile.source = match.source;
                        changed = true;
                    }
                    if (match.instance && !profile.instance) {
                        profile.instance = match.instance;
                        changed = true;
                    }
                    if (match.folderPath && !profile.folderPath) {
                        profile.folderPath = match.folderPath;
                        changed = true;
                    }
                    if (match.createdAt && !profile.createdAt) {
                        profile.createdAt = match.createdAt;
                        changed = true;
                    }
                    if (match.loaderVersion && !profile.loaderVersion) {
                        profile.loaderVersion = match.loaderVersion;
                        changed = true;
                    }

                    // Keep the launch version in sync with what main
                    // resolved (installed loader version id), and adopt
                    // the base Minecraft version for display.
                    if (typeof match.versionId === 'string' && match.versionId &&
                        profile.version !== match.versionId) {
                        profile.version = match.versionId;
                        profile.versionId = match.versionId;
                        changed = true;
                    }
                    if (match.minecraftVersion && profile.minecraftVersion !== match.minecraftVersion) {
                        profile.minecraftVersion = match.minecraftVersion;
                        changed = true;
                    }
                    if (modpack && match.description && profile.description !== match.description) {
                        profile.description = match.description;
                        changed = true;
                    }

                    // Reconcile play history with the main record (newer builds
                    // persist it there; older records lack the field).
                    if (match.id === profile.id) {
                        const mainLastPlayed = Number(match.lastPlayed) || 0;
                        const localLastPlayed = Number(profile.lastPlayed) || 0;

                        if (mainLastPlayed > localLastPlayed) {
                            profile.lastPlayed = mainLastPlayed;
                            changed = true;
                        } else if (localLastPlayed > mainLastPlayed) {
                            lastPlayedToPersist.push(profile);
                        }
                    }
                });

                // Persist one at a time so concurrent main-process updates
                // cannot overwrite each other.
                for (const profile of lastPlayedToPersist) {
                    await persistProfileLastPlayed(profile);
                }

                // Add versions installed on disk that have no profile yet.
                installedVersions.forEach(found => {
                    if (!found?.id || ignored.has(found.id)) return;

                    const loader = found.loader || 'vanilla';

                    const exists = profiles.some(
                        profile => profile.version === found.id && profile.loader === loader
                    );

                    if (exists) return;

                    profiles.push(normalizeProfile({
                        id: newProfileId(),
                        name: found.name || `Minecraft ${found.id}`,
                        version: found.id,
                        loader,
                        type: found.type,
                        gameVersion: found.gameVersion,
                        lastPlayed: null
                    }));

                    changed = true;
                });

                for (const profile of profiles) {
                    if (!isModpackProfile(profile)) {
                        // Make sure no remote icon fields linger on loader
                        // profiles in localStorage.
                        if (profile.iconData || profile.iconUrl || profile.iconPath ||
                            profile.modrinthProjectId ||
                            (profile.icon && !isBuiltinLoaderIconPath(profile.icon))) {
                            profile.iconData = null;
                            profile.iconUrl = null;
                            profile.iconPath = null;
                            profile.modrinthProjectId = null;
                            if (profile.icon && !isBuiltinLoaderIconPath(profile.icon)) profile.icon = null;
                            changed = true;
                        }
                        continue;
                    }

                    if (!profile.iconData && profile.modrinthProjectId) {
                        const resolved = await resolveProfileIconOnSync(api, profile);
                        if (resolved) changed = true;
                    }
                }

                if (changed) saveProfiles(profiles); // saves + re-renders

                return changed;
            } catch (error) {
                console.error('[Profiles] Disk scan failed:', error);
                return false;
            }
        };

        diskSync = run().finally(() => {
            diskSync = null;
        });

        return diskSync;
    }

    // ========================================
    // RENDERING
    // ========================================

    function injectStyles() {
        if ($('kaiProfileExtraStyles')) return;

        const style = document.createElement('style');
        style.id = 'kaiProfileExtraStyles';
        style.textContent = `
            .profile-version-badge {
                display: inline-block;
                margin-left: 8px;
                padding: 2px 8px;
                border: 1px solid var(--border, rgba(255,255,255,.15));
                border-radius: 999px;
                font-size: 11px;
                font-weight: 700;
                vertical-align: middle;
                color: var(--accent, #4caf50);
            }
        `;
        document.head.appendChild(style);
    }

    // Strictly synchronous icon builder: renders the default loader icon
    // immediately, then preloads any custom icon via new Image() and swaps
    // only inside onload so failures never leave a broken image.
    function createIcon(profile) {
        const holder = document.createElement('div');
        holder.className = 'profile-loader-icon';

        const loader = detectLoader(profile);

        if (loader === 'modpack') {
            holder.classList.add('modpack-icon');
            holder.textContent = '▦';
            holder.title = 'Modpack';
        } else {
            const image = document.createElement('img');
            image.src = ICONS[loader] || ICONS.vanilla;
            image.alt = `${LABELS[loader] || 'Vanilla'} icon`;

            image.onerror = () => {
                holder.textContent = (LABELS[loader] || 'V').charAt(0);
                holder.classList.add('profile-icon-fallback');
            };

            holder.appendChild(image);
        }

        // Only real modpack profiles may show a custom Modrinth logo. Loader
        // profiles ALWAYS keep the built-in official loader icon above.
        const customIcon = isModpackProfile(profile)
            ? (profile.iconData || profile.iconUrl || profile.iconPath || profile.icon || null)
            : null;

        if (customIcon) {
            const preload = new Image();
            preload.onload = () => {
                const customImg = document.createElement('img');
                customImg.alt = '';
                customImg.style.width = '100%';
                customImg.style.height = '100%';
                customImg.style.objectFit = 'cover';
                customImg.style.borderRadius = 'inherit';
                customImg.style.display = 'block';
                customImg.src = customIcon;

                holder.classList.remove('modpack-icon', 'profile-icon-fallback');
                holder.classList.add('has-custom-logo');
                holder.replaceChildren(customImg);
            };
            preload.onerror = () => {
                // Keep the original loader icon untouched on error.
            };
            preload.src = customIcon;
        }

        return holder;
    }

    function createProfileCard(profile, recent = false) {
        const loader = detectLoader(profile);

        const card = document.createElement('article');
        card.className = 'managed-profile-card';
        card.dataset.profileId = profile.id;

        // Only Profiles-tab cards show the selection ring; Recent cards on
        // Home stay visually unchanged.
        if (!recent && profile.id === selectedProfileId) {
            card.classList.add('is-selected');
        }

        const icon = createIcon(profile);

        const details = document.createElement('div');
        details.className = 'managed-profile-details';

        const name = document.createElement('strong');
        name.textContent = profile.name;

        if (profile.version) {
            const badge = document.createElement('span');
            badge.className = 'profile-version-badge';
            badge.textContent = profile.version;
            name.appendChild(badge);
        }

        const description = document.createElement('span');
        description.textContent = profile.description
            || (profile.type === 'snapshot' ? 'Snapshot build' : 'Official Minecraft Java Edition');

        const meta = document.createElement('small');
        meta.textContent = `${profile.version || 'No version selected'} · ${LABELS[loader] || 'Vanilla'}`;

        details.append(name, description, meta);

        const actions = document.createElement('div');
        actions.className = 'managed-profile-actions';

        const launch = document.createElement('button');
        launch.type = 'button';
        launch.className = 'profile-launch-button';
        launch.textContent = '▶ Launch';

        launch.addEventListener('click', event => {
            event.stopPropagation();
            launchProfile(profile.id);
        });

        actions.appendChild(launch);

        if (!recent) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'profile-delete-button';
            remove.title = 'Delete profile';
            remove.setAttribute('aria-label', `Delete ${profile.name}`);

            remove.innerHTML = `
                <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"
                        fill="none" stroke="currentColor"
                        stroke-width="1.8" stroke-linecap="round"
                        stroke-linejoin="round"/>
                </svg>
            `;

            remove.addEventListener('click', event => {
                event.stopPropagation();
                deleteProfile(profile.id);
            });

            actions.appendChild(remove);
        }

        card.append(icon, details, actions);

        card.addEventListener('click', event => {
            if (event.target?.closest?.('.profile-launch-button, .profile-delete-button')) {
                return;
            }

            selectProfile(profile.id);
            selectProfileVersion(profile);
        });

        return card;
    }

    function renderEmpty(container, title, description) {
        const empty = document.createElement('div');
        empty.className = 'profiles-empty-state';

        const heading = document.createElement('strong');
        heading.textContent = title;

        const text = document.createElement('p');
        text.textContent = description;

        empty.append(heading, text);
        container.appendChild(empty);
    }

    function renderProfilesPage(profiles) {
        const container = $('managedProfilesList');
        if (!container) return;

        container.replaceChildren();

        const list = Array.isArray(profiles) ? profiles : readProfiles();

        if (!list.length) {
            renderEmpty(
                container,
                'No profiles yet',
                'Install a version from the Versions tab and it will appear here.'
            );
            return;
        }

        list.forEach(profile => {
            container.appendChild(createProfileCard(profile, false));
        });
    }

    function renderRecentlyPlayed(profiles) {
        const container = $('recentProfilesList');
        if (!container) return;

        container.replaceChildren();

        const list = Array.isArray(profiles) ? profiles : readProfiles();

        const recent = list
            .filter(profile => profile.lastPlayed)
            .sort((a, b) => b.lastPlayed - a.lastPlayed)
            .slice(0, 2); // Home shows max 2

        if (!recent.length) {
            renderEmpty(
                container,
                'Nothing played yet',
                'Your two most recently launched profiles will appear here.'
            );
            return;
        }

        recent.forEach(profile => {
            container.appendChild(createProfileCard(profile, true));
        });
    }

    function renderAll() {
        const profiles = readProfiles();
        const previousSelectedId = selectedProfileId;
        const selected = getSelectedProfile(profiles);

        renderProfilesPage(profiles);
        renderRecentlyPlayed(profiles);

        if ((selected?.id || null) !== previousSelectedId) {
            notifySelectedProfile(selected);
        }
    }

    // ========================================
    // REFRESH TRIGGERS
    // ========================================

    window.addEventListener('kai-profiles-updated', () => {
        renderAll();
    });

    window.addEventListener('storage', event => {
        if (event.key === STORAGE_KEY) {
            renderAll();
            syncFromDisk();
        }
    });

    // ========================================
    // ACTIONS
    // ========================================

    function selectProfileVersion(profile) {
        const versionSelect = $('version');
        const launchVersion = getLaunchVersion(profile);

        if (!versionSelect || !launchVersion) return;

        const hasOption = [...versionSelect.options].some(
            option => option.value === launchVersion
        );

        if (!hasOption) {
            const option = document.createElement('option');
            option.value = launchVersion;
            option.textContent = launchVersion;
            versionSelect.appendChild(option);
        }

        versionSelect.value = launchVersion;
        versionSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function launchProfile(profileId) {
        const profiles = readProfiles();
        const profile = profiles.find(item => item.id === profileId);

        if (!profile) return;

        selectProfile(profile.id);
        localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);

        if (getLaunchVersion(profile)) {
            selectProfileVersion(profile);
        }

        profile.lastPlayed = Date.now();
        saveProfiles(profiles);
        persistProfileLastPlayed(profile);

        const launchButton = $('launchButton');

        if (!launchButton) {
            alert('The main Minecraft launch button could not be found.');
            return;
        }

        if (launchButton.disabled) {
            alert('Please sign in with Microsoft before launching Minecraft.');
            return;
        }

        launchingFromProfile = true;

        try {
            launchButton.click();
        } finally {
            launchingFromProfile = false;
        }
    }

    function recordMainLaunch() {
        if (launchingFromProfile) return;

        const version = localStorage.getItem('kaiLauncherVersion')
            || $('version')?.value
            || '';
        const profiles = readProfiles();

        let profile = profiles.find(item =>
            item.version === version || item.versionId === version
        );

        if (!profile && profiles.length === 1) {
            profile = profiles[0];
        }

        if (!profile) return;

        profile.lastPlayed = Date.now();
        saveProfiles(profiles);
        persistProfileLastPlayed(profile);
    }

    async function deleteProfile(profileId) {
        const profiles = readProfiles();
        const profile = profiles.find(item => item.id === profileId);

        if (!profile) return;

        const confirmed = confirm(
            `Delete "${profile.name}"?\n\nThis removes the profile from KaiLauncher.`
        );

        if (!confirmed) return;

        const api = window.kaiLauncher;
        let deleteFiles = false;

        if (profile.version && typeof api?.deleteMinecraftVersion === 'function') {
            deleteFiles = confirm(
                `Also delete the downloaded game files for ${profile.version} from your computer?\n\n` +
                'OK = delete the files too\nCancel = keep the files (the profile is still removed)'
            );
        }

        if (deleteFiles) {
            try {
                const result = await api.deleteMinecraftVersion(profile.version);

                if (!result?.success) {
                    throw new Error(result?.error || 'Could not delete the version files.');
                }

                window.dispatchEvent(new CustomEvent('kai-version-deleted', {
                    detail: { id: profile.version }
                }));
            } catch (error) {
                alert(error.message || 'Could not delete the version files.');
                return;
            }
        } else if (profile.version) {
            const ignored = readIgnored();
            ignored.add(profile.version);
            writeIgnored(ignored);
        }

        const deletedIds = readDeleted();
        deletedIds.add(profileId);
        writeDeleted(deletedIds);

        if (selectedProfileId === profileId) {
            selectedProfileId = null;
            writeSelectedProfileId(null);
        }

        try {
            if (localStorage.getItem(ACTIVE_PROFILE_KEY) === profileId) {
                localStorage.removeItem(ACTIVE_PROFILE_KEY);
            }
        } catch { /* ignore */ }

        const remaining = readProfiles().filter(item => item.id !== profileId);

        if (!remaining.length) {
            try { localStorage.removeItem(BACKUP_KEY); } catch { /* ignore */ }
        }

        saveProfiles(remaining);
    }

    // ========================================
    // NAVIGATION + PAGE SETUP
    // ========================================

    function switchPage(pageName) {
        document.querySelectorAll('.page').forEach(page => {
            page.classList.toggle('active', page.id === pageName);
        });

        document.querySelectorAll('[data-page]').forEach(button => {
            button.classList.toggle('active', button.dataset.page === pageName);
        });

        if (pageName === 'profiles') {
            renderAll();      // instant, from storage
            syncFromDisk();   // then pick up anything new on disk
        }
    }

    function createProfilesNavigation() {
        const rail = document.querySelector('.icon-rail .rail-top');
        if (!rail || $('profilesNavButton')) return;

        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'profilesNavButton';
        button.className = 'rail-button';
        button.dataset.page = 'profiles';
        button.title = 'Profiles';
        button.innerHTML = '<span>▣</span>';

        button.addEventListener('click', () => switchPage('profiles'));

        const versionsButton = rail.querySelector('[data-page="versions"]');

        if (versionsButton) {
            versionsButton.insertAdjacentElement('afterend', button);
        } else {
            rail.appendChild(button);
        }
    }

    function createProfilesPage() {
        const main = document.querySelector('.main-content');
        if (!main || $('profiles')) return;

        const page = document.createElement('section');
        page.className = 'page profiles-page';
        page.id = 'profiles';

        page.innerHTML = `
            <div class="page-header">
                <div>
                    <h1>Profiles</h1>
                    <p>Manage your Minecraft installations and profiles.</p>
                </div>
                <button id="profilesCreateButton" class="btn btn-primary btn-small" type="button">
                    + Create Profile
                </button>
            </div>
            <div id="managedProfilesList" class="managed-profiles-list"></div>
        `;

        main.appendChild(page);

        $('profilesCreateButton')?.addEventListener('click', () => {
            switchPage('home');
            $('createGameToolbarButton')?.click();
        });
    }

    function setupHomeRecentlyPlayed() {
        const home = $('home');
        const oldList = $('instancesList');

        if (!home || !oldList || $('recentProfilesSection')) return;

        oldList.hidden = true;

        const toolbar = home.querySelector('.content-toolbar');

        if (toolbar) {
            const label = toolbar.querySelector('.section-label');
            if (label) label.textContent = 'RECENTLY PLAYED';
        }

        const section = document.createElement('section');
        section.id = 'recentProfilesSection';
        section.className = 'recent-profiles-section';

        const list = document.createElement('div');
        list.id = 'recentProfilesList';
        list.className = 'managed-profiles-list';

        section.appendChild(list);

        if (toolbar) {
            toolbar.insertAdjacentElement('afterend', section);
        } else {
            home.insertBefore(section, oldList);
        }
    }

    function setupLaunchTracking() {
        const button = $('launchButton');
        if (!button) return;

        button.addEventListener('click', () => {
            recordMainLaunch();
        }, true);
    }

    function setupInstanceObserver() {
        const oldList = $('instancesList');
        if (!oldList) return;

        const observer = new MutationObserver(() => {
            renderAll();
        });

        observer.observe(oldList, {
            childList: true,
            subtree: true
        });
    }

    function initialize() {
        injectStyles();
        createProfilesNavigation();
        createProfilesPage();
        setupHomeRecentlyPlayed();
        setupLaunchTracking();
        setupInstanceObserver();
        renderAll();
        syncFromDisk(); // merge versions already downloaded into kai_profiles
    }

    window.renderProfiles = () => {
        renderAll();
        syncFromDisk();
    };

    // Which game folder a launch of this version should use.
    // instance === null means the shared main folder (older profiles).
    function getActiveInstance(version) {
        const matches = readProfiles().filter(profile =>
            getLaunchVersion(profile) === version ||
            profile.version === version
        );
        const activeId = localStorage.getItem(ACTIVE_PROFILE_KEY);

        const profile = matches.find(item => item.id === activeId)
            || matches.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))[0]
            || null;

        return {
            profileId: profile?.id || null,
            name: profile?.name || '',
            instance: profile?.instance || null,
            loader: profile?.loader || null,
            minecraftVersion: profile?.minecraftVersion || null,
            versionId: profile ? getLaunchVersion(profile) : version
        };
    }

    window.kaiProfileStore = {
        STORAGE_KEY,
        SELECTED_PROFILE_KEY,
        getActiveInstance,
        getSelectedProfile,
        getSelectedContext,
        selectProfile,
        getProfiles: readProfiles,
        addProfile,
        deleteProfile,
        launchProfile,
        syncFromDisk,
        renderProfiles: renderAll
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    } else {
        initialize();
    }
})();