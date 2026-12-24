(() => {
    'use strict';

    const STORAGE_KEY = 'kaiLauncherProfiles';
    const ACTIVE_KEY = 'kaiLauncherActiveProfile';

    const defaultProfiles = [
        {
            id: 'main',
            name: 'My Minecraft',
            description: 'Your main Minecraft profile',
            version: '',
            ram: 4
        },
        {
            id: 'vanilla',
            name: 'Vanilla',
            description: 'Original Minecraft experience',
            version: '',
            ram: 4
        },
        {
            id: 'custom',
            name: 'Custom Setup',
            description: 'Your own configuration',
            version: '',
            ram: 4
        }
    ];

    function preserveIconFields(profile) {
        if (!profile || typeof profile !== 'object') return profile;

        const iconUrl = profile.iconUrl
            || (typeof profile.icon_url === 'string' && profile.icon_url.trim() ? profile.icon_url.trim() : null)
            || null;
        const iconData = profile.iconData || null;
        const iconPath = profile.iconPath || null;
        const icon = profile.icon || null;
        const modrinthProjectId = profile.modrinthProjectId || profile.projectId || profile.project_id || null;

        const next = { ...profile };
        if (iconUrl) next.iconUrl = iconUrl;
        if (iconData) next.iconData = iconData;
        if (iconPath) next.iconPath = iconPath;
        if (icon) next.icon = icon;
        if (modrinthProjectId) next.modrinthProjectId = modrinthProjectId;

        return next;
    }

    async function fetchIconDataFromUrl(iconUrl, projectId = null) {
        if (!iconUrl || typeof iconUrl !== 'string') return null;

        try {
            const api = window.kaiLauncher;
            if (typeof api?.saveModrinthIcon === 'function') {
                const saved = await api.saveModrinthIcon(iconUrl, projectId);
                if (saved?.success && typeof saved.iconData === 'string' && saved.iconData.startsWith('data:image/')) {
                    return saved.iconData;
                }
            }
        } catch { /* fall through */ }

        return null;
    }

    async function ensureMissingIcons() {
        const profiles = getProfiles();
        let changed = false;

        for (const profile of profiles) {
            const projectId = profile.modrinthProjectId || profile.projectId || profile.project_id || null;

            if (!profile.iconUrl && projectId) {
                try {
                    const response = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}`);
                    if (response.ok) {
                        const project = await response.json();
                        if (typeof project?.icon_url === 'string' && project.icon_url.trim()) {
                            profile.iconUrl = project.icon_url.trim();
                            changed = true;
                        }
                    }
                } catch { /* ignore network errors */ }
            }

            if (profile.iconUrl && !profile.iconData) {
                const iconData = await fetchIconDataFromUrl(profile.iconUrl, projectId);
                if (iconData) {
                    profile.iconData = iconData;
                    changed = true;
                }
            }
        }

        if (changed) {
            saveProfiles(profiles);
        }
    }

    function getProfiles() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));

            if (Array.isArray(saved) && saved.length > 0) {
                return saved.map(preserveIconFields);
            }
        } catch (error) {
            console.error('Could not load profiles:', error);
        }

        return defaultProfiles.map(profile => ({ ...profile }));
    }

    function saveProfiles(profiles) {
        const normalized = Array.isArray(profiles)
            ? profiles.map(preserveIconFields)
            : [];
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    }

    function getActiveId() {
        return localStorage.getItem(ACTIVE_KEY) || 'main';
    }

    function getActiveProfile() {
        const profiles = getProfiles();

        return profiles.find(profile => profile.id === getActiveId())
            || profiles[0];
    }

    function setActiveProfile(id) {
        const profiles = getProfiles();
        const profile = profiles.find(item => item.id === id);

        if (!profile) return;

        localStorage.setItem(ACTIVE_KEY, id);

        const versionSelect = document.getElementById('version');
        const ramSelect = document.getElementById('ramSelect');

        if (versionSelect && profile.version) {
            versionSelect.value = profile.version;
            versionSelect.dispatchEvent(new Event('change'));
        }

        if (ramSelect) {
            ramSelect.value = String(profile.ram || 4);
            ramSelect.dispatchEvent(new Event('change'));
        }

        renderProfiles();
    }

    function renderProfiles() {
        const grid = document.querySelector('.profile-grid');

        if (!grid) return;

        grid.innerHTML = '';

        const profiles = getProfiles();
        const activeId = getActiveId();

        profiles.forEach(profile => {
            const card = document.createElement('article');

            card.className = 'profile-card';

            if (profile.id === activeId) {
                card.classList.add('featured-card', 'profile-active');
            }

            const background = document.createElement('div');
            background.className = 'card-background card-one';

            const content = document.createElement('div');
            content.className = 'card-content';

            const tag = document.createElement('span');
            tag.className = 'card-tag';
            tag.textContent = profile.id === activeId
                ? 'ACTIVE PROFILE'
                : 'MINECRAFT PROFILE';

            const heading = document.createElement('h3');
            heading.textContent = profile.name;

            const description = document.createElement('p');
            description.textContent = profile.description;

            const version = document.createElement('p');
            version.textContent = profile.version
                ? `Version: ${profile.version}`
                : 'No version selected';

            const ram = document.createElement('p');
            ram.textContent = `RAM: ${profile.ram || 4} GB`;

            content.append(tag, heading, description, version, ram);
            card.append(background, content);

            card.addEventListener('click', () => {
                setActiveProfile(profile.id);
            });

            grid.appendChild(card);
        });

        const addButton = document.createElement('button');

        addButton.className = 'add-profile-card';
        addButton.type = 'button';
        addButton.innerHTML = '<span>+</span><p>Add Profile</p>';

        addButton.addEventListener('click', () => {
            const name = prompt('Enter your new profile name:');

            if (!name || !name.trim()) return;

            const newProfile = {
                id: `profile-${Date.now()}`,
                name: name.trim(),
                description: 'Custom Minecraft profile',
                version: document.getElementById('version')?.value || '',
                ram: Number(document.getElementById('ramSelect')?.value || 4)
            };

            profiles.push(newProfile);
            saveProfiles(profiles);
            setActiveProfile(newProfile.id);
        });

        grid.appendChild(addButton);
    }

    function saveActiveProfileSettings() {
        const profiles = getProfiles();
        const active = profiles.find(profile => profile.id === getActiveId());

        if (!active) return;

        const versionSelect = document.getElementById('version');
        const ramSelect = document.getElementById('ramSelect');

        if (versionSelect?.value) {
            active.version = versionSelect.value;
        }

        if (ramSelect?.value) {
            active.ram = Number(ramSelect.value);
        }

        saveProfiles(profiles);
        renderProfiles();
    }

    function addProfile(profileData) {
        if (!profileData || typeof profileData !== 'object') return null;

        const profiles = getProfiles();
        const nextProfile = preserveIconFields({
            id: profileData.id || `profile-${Date.now()}`,
            name: profileData.name || 'Custom Profile',
            description: profileData.description || 'Custom Minecraft profile',
            version: profileData.version || profileData.minecraftVersion || '',
            ram: Number(profileData.ram || 4),
            ...profileData
        });

        const existingIndex = profiles.findIndex(item => item.id === nextProfile.id);
        if (existingIndex >= 0) {
            profiles[existingIndex] = preserveIconFields({
                ...profiles[existingIndex],
                ...nextProfile
            });
        } else {
            profiles.push(nextProfile);
        }

        saveProfiles(profiles);
        renderProfiles();
        return nextProfile;
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!localStorage.getItem(STORAGE_KEY)) {
            saveProfiles(defaultProfiles.map(profile => ({ ...profile })));
        }

        if (!localStorage.getItem(ACTIVE_KEY)) {
            localStorage.setItem(ACTIVE_KEY, 'main');
        }

        renderProfiles();
        ensureMissingIcons();

        document.getElementById('version')
            ?.addEventListener('change', saveActiveProfileSettings);

        document.getElementById('ramSelect')
            ?.addEventListener('change', saveActiveProfileSettings);

        document.getElementById('saveSettings')
            ?.addEventListener('click', saveActiveProfileSettings);
    });

    window.kaiProfiles = {
        getProfiles,
        getActiveProfile,
        setActiveProfile,
        renderProfiles,
        saveActiveProfileSettings,
        addProfile
    };
})();