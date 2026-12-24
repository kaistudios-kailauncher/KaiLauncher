(() => {
    'use strict';

    const api = window.kaiLauncher;
    const $ = id => document.getElementById(id);

    let currentOffset = 0;
    let currentHits = [];
    let searching = false;
    let activeProject = null;        // id
    let activeProjectData = null;    // full project object from getModrinthProject
    let modalElement = null;
    const activeModpackToastIds = new Set();

    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);

    function status(message) {
        const element = $('modrinthStatus');
        if (element) element.textContent = message;
    }

    function resultsStatus(message) {
        const element = $('modrinthResultsStatus');
        if (element) element.textContent = message;
    }

    function getOptions() {
        return {
            query: $('modrinthSearchInput')?.value.trim() || '',
            projectType: $('modrinthProjectType')?.value || 'mod',
            gameVersion: $('modrinthGameVersion')?.value.trim() || '',
            loader: $('modrinthLoader')?.value || '',
            limit: 20,
            offset: currentOffset
        };
    }

    // ---------------------------------------------------------------
    // Self-contained modpack importer.
    //
    // Captures icon_url from Modrinth project metadata (fetching
    // https://api.modrinth.com/v2/project/{project_id} if missing),
    // imports the .mrpack, caches iconData + iconUrl onto the created
    // profile, and updates the bottom-right download toast.
    // ---------------------------------------------------------------

    async function fetchProjectIconUrl(projectId) {
        if (!projectId || typeof projectId !== 'string') return null;

        try {
            if (typeof api?.getModrinthProject === 'function') {
                const projectRes = await api.getModrinthProject(projectId);
                if (projectRes?.success && typeof projectRes.project?.icon_url === 'string' && projectRes.project.icon_url.trim()) {
                    return projectRes.project.icon_url.trim();
                }
            }

            const response = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}`);
            if (response.ok) {
                const project = await response.json();
                if (typeof project?.icon_url === 'string' && project.icon_url.trim()) {
                    return project.icon_url.trim();
                }
            }
        } catch (error) {
            console.warn('[KaiLauncher Modrinth] Could not fetch project icon_url:', error);
        }

        return null;
    }

    // Downloads the icon to the local icons cache and returns the local path + data URL.
    // Never throws: a failed cache lookup just yields null and the caller
    // falls back to the remote URL.
    async function ensureIconCached(iconUrl, projectId = null) {
        if (!iconUrl || typeof api?.saveModrinthIcon !== 'function') {
            return { iconPath: null, iconData: null };
        }

        try {
            const result = await api.saveModrinthIcon(iconUrl, projectId);
            if (result?.success) {
                return {
                    iconPath: typeof result.iconPath === 'string' ? result.iconPath : null,
                    iconData: typeof result.iconData === 'string' ? result.iconData : null
                };
            }
        } catch (error) {
            console.warn('[KaiLauncher Modrinth] Icon cache failed:', error);
        }

        return { iconPath: null, iconData: null };
    }

    async function kaiImportMrpack(filePath, options = {}) {
        if (!filePath || typeof filePath !== 'string') {
            console.warn('[KaiLauncher Modrinth] Missing modpack file path.');
            return;
        }

        const toastId = options.toastId || `mrpack:${filePath}`;
        const toastTitle = options.title || 'Modrinth Modpack';

        if (!options.toastId) {
            activeModpackToastIds.add(toastId);
            window.kaiDownloadToast?.start(toastId, toastTitle, 'Preparing download...');
        } else {
            window.kaiDownloadToast?.progress(toastId, 46, 'Importing modpack...');
        }

        let iconUrl = typeof options.iconUrl === 'string' && options.iconUrl.trim()
            ? options.iconUrl.trim()
            : null;

        const iconPath = typeof options.iconPath === 'string' && options.iconPath.trim()
            ? options.iconPath.trim()
            : null;
        const iconData = typeof options.iconData === 'string' && options.iconData.trim()
            ? options.iconData.trim()
            : null;
        // The Modrinth project id, used to name the local icon cache file.
        const projectId = typeof options.projectId === 'string' && options.projectId.trim()
            ? options.projectId.trim()
            : null;

        if (!iconUrl && projectId) {
            iconUrl = await fetchProjectIconUrl(projectId);
        }

        // The mrpack:import IPC is the main process handler that unzips the
        // pack, installs the loader, downloads the mods and returns the
        // created instance id + parsed metadata (name, loader, gameVersion).
        const importFn =
            api?.importMrpack ||
            api?.importModpack ||
            api?.mrpackImport;

        if (typeof importFn !== 'function') {
            console.warn('[KaiLauncher Modrinth] importMrpack IPC is not exposed in preload. ' +
                'Add window.kaiLauncher.importMrpack -> mrpack:import in preload.js to enable modpack profiles.');
            status('Modpack downloaded, but the import IPC is not connected. Use Create Game → Import Modpack to finish.');
            activeModpackToastIds.delete(toastId);
            window.kaiDownloadToast?.error(toastId, 'Import IPC is not connected.');
            return;
        }

        status('Importing modpack...');

        let importResult;

        try {
            // The preload wraps `mrpack:import` as a single-options IPC call, so
            // the whole payload must be passed as one object (not two args) or
            // the icon fields would be silently dropped.
            importResult = await importFn({
                filePath,
                iconUrl,
                iconPath,
                iconData,
                modrinthProjectId: projectId
            });
        } catch (error) {
            console.error('[KaiLauncher Modrinth] Modpack import failed:', error);
            const msg = error?.message || 'Modpack import failed.';
            status(msg);
            activeModpackToastIds.delete(toastId);
            window.kaiDownloadToast?.error(toastId, msg);
            return;
        }

        if (!importResult?.success) {
            const msg = importResult?.error || 'Modpack import failed.';
            status(msg);
            activeModpackToastIds.delete(toastId);
            window.kaiDownloadToast?.error(toastId, msg);
            return;
        }

        status('Creating profile...');
        window.kaiDownloadToast?.progress(toastId, 98, 'Creating profile...');

        // Build a profile record from the import result. The mrpack:import
        // handler returns { name, versionId, gameVersion, loader, fileCount,
        // iconUrl, iconPath, iconData, instanceId } so we have everything we need.
        const resolvedProjectId = importResult.modrinthProjectId || projectId || null;
        let resolvedIconPath = importResult.iconPath || iconPath || null;
        let resolvedIconUrl = importResult.iconUrl || iconUrl || null;
        let resolvedIconData = importResult.iconData || iconData || null;

        if (!resolvedIconUrl && resolvedProjectId) {
            resolvedIconUrl = await fetchProjectIconUrl(resolvedProjectId);
        }

        // The import handler didn't return a local path / data URL: cache it
        // now so the profile never depends on the CDN or file:// access.
        if (resolvedIconUrl && (!resolvedIconPath || !resolvedIconData)) {
            const cached = await ensureIconCached(
                resolvedIconUrl,
                resolvedProjectId
            );
            resolvedIconPath = resolvedIconPath || cached.iconPath;
            resolvedIconData = resolvedIconData || cached.iconData;
        }

        const profileData = {
            name: importResult.name || 'Modrinth Modpack',
            // minecraftVersion is the base Minecraft version the loader was
            // installed for; versionId is the actual installed loader version
            // JSON that must be launched (e.g. fabric-loader-0.16.9-1.21.1).
            minecraftVersion: importResult.gameVersion || importResult.versionId,
            versionId: importResult.versionId,
            loaderVersion: importResult.loaderVersion || null,
            loader: importResult.loader || 'fabric',
            // Data URL is preferred by the renderer; iconPath/iconUrl kept as fallbacks.
            iconData: resolvedIconData || null,
            iconPath: resolvedIconPath || null,
            iconUrl: resolvedIconUrl || null,
            icon: resolvedIconData || resolvedIconUrl || null,
            // Keep the Modrinth project id so future icon refreshes can name
            // the cached file consistently.
            modrinthProjectId: resolvedProjectId,
            // Link the profile to the mrpack-imported instance so the
            // launch flow uses the right game directory (mods, config, ...).
            instance: importResult.instanceId || null,
            source: 'modrinth'
        };

        // Create the profile via the profile IPC. profile:create and
        // profiles:create both call profileManager.createProfile in main.
        const createFn =
            api?.createProfile ||
            api?.saveProfile ||
            api?.profilesCreate;

        if (typeof createFn !== 'function') {
            console.warn('[KaiLauncher Modrinth] createProfile IPC is not exposed in preload. ' +
                'Modpack instance was created but no profile record was written.');
            status('Modpack installed, but no profile was saved. Check preload IPC.');
            activeModpackToastIds.delete(toastId);
            window.kaiDownloadToast?.error(toastId, 'Could not save profile.');
            return;
        }

        let profileResult;

        try {
            profileResult = await createFn(profileData);
        } catch (error) {
            console.error('[KaiLauncher Modrinth] Profile creation failed:', error);
            const msg = error?.message || 'Could not create modpack profile.';
            status(msg);
            activeModpackToastIds.delete(toastId);
            window.kaiDownloadToast?.error(toastId, msg);
            return;
        }

        if (!profileResult?.success) {
            const msg = profileResult?.error || 'Could not create modpack profile.';
            status(msg);
            activeModpackToastIds.delete(toastId);
            window.kaiDownloadToast?.error(toastId, msg);
            return;
        }

        const savedProfile = profileResult.profile || {};
        const finalIconData = savedProfile.iconData || resolvedIconData || null;
        const finalIconUrl = savedProfile.iconUrl || resolvedIconUrl || null;
        const finalIconPath = savedProfile.iconPath || resolvedIconPath || null;

        try {
            window.kaiProfileStore?.addProfile?.({
                id: savedProfile.id || undefined,
                name: savedProfile.name || profileData.name,
                version: importResult.versionId || importResult.gameVersion || profileData.minecraftVersion,
                minecraftVersion: importResult.gameVersion || profileData.minecraftVersion,
                loader: profileData.loader,
                instance: importResult.instanceId || null,
                iconData: finalIconData,
                iconPath: finalIconPath,
                iconUrl: finalIconUrl,
                icon: finalIconData || finalIconUrl || null,
                modrinthProjectId: resolvedProjectId,
                source: 'modrinth',
                unique: true
            });
        } catch (storeError) {
            console.warn('[KaiLauncher Modrinth] Could not sync profile to kaiProfileStore:', storeError);
        }

        // Tell the renderer's profile store (window.kaiProfileStore) to
        // reload from disk so the new profile shows up immediately in the
        // Profiles list without a restart.
        try {
            window.dispatchEvent(new CustomEvent('kai-profiles-updated'));
        } catch { /* ignore */ }

        // Also refresh the "Install to" dropdown in the Modrinth panel.
        refreshTargets();

        status(`Installed ${profileData.name}. It's now in your Profiles list.`);
        activeModpackToastIds.delete(toastId);
        window.kaiDownloadToast?.complete(toastId, 'Downloaded', profileData.name);
    }

    // Expose globally so the existing call site in downloadVersion() works.
    window.kaiImportMrpack = kaiImportMrpack;

    // ---------------------------------------------------------------
    // Existing Modrinth UI code (unchanged)
    // ---------------------------------------------------------------

    function injectStyles() {
        if ($('modrinthExtraStyles')) return;

        const style = document.createElement('style');
        style.id = 'modrinthExtraStyles';

        style.textContent = `
            .modrinth-project-card {
                cursor: pointer;
                transition: transform .18s, border-color .18s;
            }

            .modrinth-project-card:hover {
                transform: translateY(-3px);
                border-color: #8b5cf6;
            }

            .modrinth-project-top {
                display: flex;
                align-items: center;
                gap: 13px;
            }

            .modrinth-project-top > div {
                min-width: 0;
            }

            .modrinth-project-title {
                margin: 0;
                font-size: 16px;
            }

            .modrinth-project-author {
                opacity: .65;
                font-size: 12px;
            }

            .modrinth-project-actions {
                display: flex;
                justify-content: flex-end;
                gap: 8px;
                margin-top: 14px;
            }

            .modrinth-details-button,
            .modrinth-version-download {
                border: 0;
                border-radius: 8px;
                padding: 9px 14px;
                color: white;
                background: #7651dc;
                cursor: pointer;
            }

            .modrinth-details-button:hover,
            .modrinth-version-download:hover {
                background: #906df0;
            }

            .modrinth-details-button:disabled,
            .modrinth-version-download:disabled {
                opacity: .55;
                cursor: not-allowed;
            }

            .modrinth-modal-overlay {
                position: fixed;
                inset: 0;
                z-index: 9999;
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 20px;
                background: rgba(0, 0, 0, .78);
                backdrop-filter: blur(8px);
            }

            .modrinth-modal {
                width: min(760px, 100%);
                max-height: 85vh;
                overflow-y: auto;
                padding: 24px;
                color: #f4f4f5;
                background: #151722;
                border: 1px solid #303348;
                border-radius: 16px;
                box-shadow: 0 20px 70px rgba(0,0,0,.5);
            }

            .modrinth-modal-header {
                display: flex;
                align-items: flex-start;
                gap: 16px;
            }

            .modrinth-modal-icon {
                width: 64px;
                height: 64px;
                object-fit: cover;
                border-radius: 12px;
                background: #25283a;
            }

            .modrinth-modal-heading {
                flex: 1;
                min-width: 0;
            }

            .modrinth-modal-heading h2 {
                margin: 0 0 6px;
                font-size: 22px;
            }

            .modrinth-modal-close {
                width: 34px;
                height: 34px;
                border: 0;
                border-radius: 8px;
                color: white;
                background: #292c3b;
                cursor: pointer;
                font-size: 20px;
            }

            .modrinth-modal-description {
                margin: 18px 0;
                line-height: 1.6;
                color: #c5c7d3;
                white-space: pre-wrap;
                overflow-wrap: anywhere;
            }

            .modrinth-modal-section {
                margin-top: 22px;
            }

            .modrinth-modal-section h3 {
                margin-bottom: 12px;
            }

            .modrinth-version-card {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                padding: 14px;
                margin-bottom: 10px;
                background: #202333;
                border: 1px solid #303348;
                border-radius: 10px;
            }

            .modrinth-version-info {
                min-width: 0;
            }

            .modrinth-version-info strong {
                display: block;
                overflow-wrap: anywhere;
            }

            .modrinth-version-info small {
                display: block;
                margin-top: 5px;
                color: #a4a7b8;
            }

            .modrinth-empty {
                padding: 22px;
                text-align: center;
                color: #a4a7b8;
            }

            @media (max-width: 600px) {
                .modrinth-version-card {
                    align-items: flex-start;
                    flex-direction: column;
                }
            }
        `;

        document.head.appendChild(style);
    }

    function createModal() {
        if (modalElement) return modalElement;

        modalElement = document.createElement('div');
        modalElement.id = 'modrinthProjectModal';
        modalElement.className = 'modrinth-modal-overlay';
        modalElement.style.display = 'none';

        modalElement.innerHTML = `
            <div class="modrinth-modal" role="dialog" aria-modal="true">
                <div id="modrinthModalContent">
                    <div class="modrinth-empty">Loading project...</div>
                </div>
            </div>
        `;

        modalElement.addEventListener('click', event => {
            if (event.target === modalElement) closeModal();
        });

        document.body.appendChild(modalElement);

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') closeModal();
        });

        return modalElement;
    }

    function closeModal() {
        if (modalElement) {
            modalElement.style.display = 'none';
            modalElement.querySelector('.modrinth-modal')?.removeAttribute('data-project-type');
        }
        activeProject = null;
        activeProjectData = null;
    }

    function showModalLoading(message) {
        createModal();
        modalElement.style.display = 'flex';
        modalElement.querySelector('.modrinth-modal')?.removeAttribute('data-project-type');

        $('modrinthModalContent').innerHTML = `
            <div class="modrinth-empty">${escapeHTML(message)}</div>
        `;
    }

    function renderProjects(projects) {
        const container = $('modrinthResults');
        if (!container) return;

        if (!projects.length) {
            container.innerHTML = '<p class="modrinth-empty">No projects found.</p>';
            return;
        }

        container.innerHTML = projects.map(project => {
            const id = escapeHTML(project.project_id);
            const icon = escapeHTML(project.icon_url || '');

            return `
                <article class="modrinth-project-card"
                    data-project-card="${id}">

                    <div class="modrinth-project-top">
                        <img
                            src="${icon}"
                            alt=""
                            class="modrinth-project-icon"
                            onerror="this.style.display='none'"
                        >

                        <div>
                            <h3 class="modrinth-project-title">
                                ${escapeHTML(project.title)}
                            </h3>

                            <div class="modrinth-project-author">
                                By ${escapeHTML(project.author || 'Unknown author')}
                            </div>
                        </div>
                    </div>

                    <p class="modrinth-project-description">
                        ${escapeHTML(project.description || 'No description available.')}
                    </p>

                    <div class="modrinth-project-meta">
                        <span>${Number(project.downloads || 0).toLocaleString()} downloads</span>
                        <span>${escapeHTML(project.project_type || '')}</span>
                    </div>

                    <div class="modrinth-project-actions">
                        <button class="modrinth-details-button"
                            data-open-project="${id}">
                            View details
                        </button>
                    </div>
                </article>
            `;
        }).join('');

        container.querySelectorAll('[data-project-card]').forEach(card => {
            card.addEventListener('click', () => {
                openProject(card.dataset.projectCard);
            });
        });

        container.querySelectorAll('[data-open-project]').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                openProject(button.dataset.openProject);
            });
        });
    }

    async function searchProjects(reset = true) {
        if (searching) return;

        if (!api?.searchModrinth) {
            status('Modrinth API is not connected.');
            return;
        }

        searching = true;

        if (reset) {
            currentOffset = 0;
            currentHits = [];
        }

        resultsStatus('Searching Modrinth...');
        status('');

        const button = $('modrinthSearchButton');
        if (button) button.disabled = true;

        try {
            const result = await api.searchModrinth(getOptions());

            if (!result?.success) {
                throw new Error(result?.error || 'Search failed.');
            }

            const hits = Array.isArray(result.hits) ? result.hits : [];

            currentHits = reset ? hits : [...currentHits, ...hits];
            currentOffset += hits.length;

            renderProjects(currentHits);

            resultsStatus(
                `${currentHits.length} of ${result.totalHits ?? result.total_hits ?? currentHits.length} projects`
            );
        } catch (error) {
            resultsStatus(error.message || 'Could not search Modrinth.');
        } finally {
            searching = false;
            if (button) button.disabled = false;
        }
    }

    async function openProject(projectId) {
        if (!api?.getModrinthProject || !api?.getModrinthProjectVersions) {
            status('Modrinth project API is not connected.');
            return;
        }

        activeProject = projectId;
        activeProjectData = null;
        showModalLoading('Loading project details and versions...');

        try {
            const projectResult = await api.getModrinthProject(projectId);

            if (!projectResult?.success || !projectResult.project) {
                throw new Error(projectResult?.error || 'Could not load project.');
            }

            const project = projectResult.project;

            if (activeProject !== projectId) return;

            const options = getOptions();

            const versionResult = await api.getModrinthProjectVersions({
                projectId,
                projectType: project.project_type || options.projectType,
                gameVersion: options.gameVersion,
                loader: options.loader
            });

            if (!versionResult?.success) {
                throw new Error(versionResult?.error || 'Could not load versions.');
            }

            if (activeProject !== projectId) return;

            renderProjectDetails(project, versionResult.versions || []);
        } catch (error) {
            if (activeProject !== projectId) return;

            $('modrinthModalContent').innerHTML = `
                <button class="modrinth-modal-close"
                    id="modrinthModalClose">×</button>
                <div class="modrinth-empty">
                    ${escapeHTML(error.message || 'Could not load project.')}
                </div>
            `;

            $('modrinthModalClose')?.addEventListener('click', closeModal);
        }
    }

    function renderProjectDetails(project, versions) {
        const content = $('modrinthModalContent');
        if (!content) return;

        // Remember the full project so the download button knows its real
        // project_type (not just the currently selected filter).
        activeProjectData = project;

        const modalRoot = content.closest('.modrinth-modal');
        if (modalRoot) modalRoot.dataset.projectType = project.project_type || '';

        const categories = Array.isArray(project.categories)
            ? project.categories
            : [];

        const tags = categories.slice(0, 8).map(category => `
            <span class="modrinth-tag">${escapeHTML(category)}</span>
        `).join(' ');

        const versionHTML = versions.length
            ? versions.map(version => {
                const versionId = escapeHTML(version.id);
                const loaders = Array.isArray(version.loaders)
                    ? version.loaders.join(', ')
                    : 'Unknown loader';

                const gameVersions = Array.isArray(version.game_versions)
                    ? version.game_versions.join(', ')
                    : 'Any version';

                const date = version.date_published
                    ? new Date(version.date_published).toLocaleDateString()
                    : 'Unknown date';

                return `
                    <div class="modrinth-version-card">
                        <div class="modrinth-version-info">
                            <strong>${escapeHTML(version.name || version.version_number || 'Version')}</strong>
                            <small>
                                Version: ${escapeHTML(version.version_number || 'Unknown')}
                            </small>
                            <small>
                                Loader: ${escapeHTML(loaders)}
                            </small>
                            <small>
                                Minecraft: ${escapeHTML(gameVersions)}
                            </small>
                            <small>
                                Published: ${escapeHTML(date)}
                            </small>
                        </div>

                        <button class="modrinth-version-download"
                            data-download-version="${versionId}"
                            data-project-type="${escapeHTML(project.project_type || '')}">
                            Download
                        </button>
                    </div>
                `;
            }).join('')
            : '<div class="modrinth-empty">No compatible versions found. Try changing the game version or loader filter.</div>';

        content.innerHTML = `
            <div class="modrinth-modal-header">
                <img
                    class="modrinth-modal-icon"
                    src="${escapeHTML(project.icon_url || '')}"
                    alt=""
                    onerror="this.style.display='none'"
                >

                <div class="modrinth-modal-heading">
                    <h2>${escapeHTML(project.title)}</h2>
                    <div class="modrinth-project-author">
                        By ${escapeHTML(project.team || project.author || 'Unknown author')}
                    </div>
                    <div class="modrinth-project-author">
                        ${Number(project.downloads || 0).toLocaleString()} downloads
                    </div>
                </div>

                <button class="modrinth-modal-close"
                    id="modrinthModalClose"
                    aria-label="Close">×</button>
            </div>

            <div class="modrinth-modal-description">
                ${escapeHTML(project.body || project.description || 'No description available.')}
            </div>

            <div>${tags}</div>

            <div class="modrinth-modal-section">
                <h3>Available Versions (${versions.length})</h3>
                <div id="modrinthVersionList">
                    ${versionHTML}
                </div>
            </div>
        `;

        $('modrinthModalClose')?.addEventListener('click', closeModal);

        content.querySelectorAll('[data-download-version]').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();

                downloadVersion(
                    button.dataset.downloadVersion,
                    button
                );
            });
        });
    }

    async function downloadVersion(versionId, button) {
        if (!api?.downloadModrinthVersion) {
            status('Modrinth download API is not connected.');
            return;
        }

        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'Downloading...';

        const projectType = activeProjectData?.project_type || getOptions().projectType;
        const itemName = activeProjectData?.title
            || button.closest('.modrinth-version-card')?.querySelector('strong')?.textContent?.trim()
            || 'Modrinth Download';
        const toastId = `modrinth:${versionId}`;

        if (projectType === 'modpack') {
            activeModpackToastIds.add(toastId);
        }

        window.kaiDownloadToast?.start(toastId, itemName, 'Preparing download...');

        try {
            status('Preparing Modrinth download...');

            // The modpack's official logo URL. Passed through to main so it
            // ends up on the profile created by kaiImportMrpack().
            let iconUrl = activeProjectData?.icon_url || null;

            if (!iconUrl && activeProject) {
                iconUrl = await fetchProjectIconUrl(activeProject);
            }

            // Blank = main game folder. A profile = its own folder, checked for
            // matching Minecraft version + loader by the main process.
            const profile = selectedProfile();

            const result = await api.downloadModrinthVersion({
                versionId,
                projectType,
                projectId: activeProject,
                iconUrl,
                instanceId: profile?.instance || (
                    /^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.test(String(profile?.id || ''))
                        ? profile.id
                        : null
                ),
                targetVersionId: profile?.version || null
            });

            if (!result?.success) {
                throw new Error(result?.error || 'Download failed.');
            }

            button.textContent = 'Downloaded';
            status(`Downloaded ${result.filename}. ${result.message || ''}`);

            if (projectType === 'modpack' && result.path) {
                // Hand off to the self-contained importer defined above. This
                // imports the .mrpack, creates a profile with the icon_url and
                // tells the Profiles UI to refresh.
                await kaiImportMrpack(result.path, {
                    projectId: result.modrinthProjectId || activeProject,
                    iconUrl: result.iconUrl || iconUrl,
                    iconPath: result.iconPath || null,
                    iconData: result.iconData || null,
                    toastId,
                    title: itemName
                });
            } else {
                window.kaiDownloadToast?.complete(toastId, 'Downloaded', itemName);
            }
        } catch (error) {
            activeModpackToastIds.delete(toastId);
            const msg = error.message || 'Download failed.';
            status(msg);
            window.kaiDownloadToast?.error(toastId, msg);
            button.textContent = originalText;
            button.disabled = false;
        }
    }

    // ---------- "Install to" profile ----------
    const DEFAULT_HINT = 'Pick a profile: mods and packs go into its own folder, and the Minecraft + loader filters follow it automatically.';
    let targetRequest = 0;

    function profileList() {
        return window.kaiProfileStore?.getProfiles?.() || [];
    }

    function selectedProfile() {
        const id = $('modrinthTargetProfile')?.value;
        return id ? profileList().find(profile => profile.id === id) || null : null;
    }

    function targetHint(message, warn = false) {
        const element = $('modrinthTargetHint');
        if (!element) return;

        element.textContent = message;
        element.classList.toggle('warn', warn);
    }

    function refreshTargets() {
        const select = $('modrinthTargetProfile');
        if (!select) return;

        const previous = select.value;

        select.replaceChildren(new Option('Main game folder', ''));

        for (const profile of profileList()) {
            const label = profile.instance ? `${profile.name} (own folder)` : profile.name;
            select.appendChild(new Option(label, profile.id));
        }

        select.value = [...select.options].some(option => option.value === previous) ? previous : '';
    }

    // Sets the Minecraft + loader filters from the chosen profile.
    async function applyTargetFilters(search = true) {
        const profile = selectedProfile();
        const request = ++targetRequest;

        if (!profile) {
            targetHint(DEFAULT_HINT);
            return;
        }

        const target = await api?.resolveProfileTarget?.(profile.version);

        if (request !== targetRequest) return;

        if (!target?.success) {
            targetHint(`${profile.name}: its version files were not found. Install it again first.`, true);
            return;
        }

        const gameSelect = $('modrinthGameVersion');

        if (gameSelect) {
            if (![...gameSelect.options].some(option => option.value === target.gameVersion)) {
                gameSelect.appendChild(new Option(target.gameVersion, target.gameVersion));
            }

            gameSelect.value = target.gameVersion;
        }

        const loaderSelect = $('modrinthLoader');
        const type = $('modrinthProjectType')?.value;

        if (loaderSelect) {
            loaderSelect.value = type !== 'shader' && ['fabric', 'quilt', 'forge', 'neoforge'].includes(target.loader)
                ? target.loader
                : '';
        }

        if (type === 'mod' && target.loader === 'vanilla') {
            targetHint(`${profile.name} is a vanilla profile and cannot load mods. Create a Fabric/Forge profile first.`, true);
        } else if (type === 'modpack') {
            targetHint('Modpacks install as their own new profile, whatever you pick here.');
        } else if (type === 'shader') {
            targetHint(`Installing to ${profile.name}: Minecraft ${target.gameVersion}. Shaders are saved to its shaderpacks folder.`);
        } else {
            targetHint(`Installing to ${profile.name}: Minecraft ${target.gameVersion}, ${target.loader}.`);
        }

        if (search) searchProjects(true);
    }

    function setupProgress() {
        api?.onModrinthDownloadProgress?.(progress => {
            if (!progress || typeof progress !== 'object') return;

            const rawStatus = String(progress.status || '').trim();
            const rawStatusLower = rawStatus.toLowerCase();
            const message = typeof progress.message === 'string' ? progress.message.trim() : '';
            const statusText = message
                || (/^(?:completed?|done)$/i.test(rawStatus) ? 'Downloading...' : rawStatus)
                || 'Downloading...';
            status(statusText);

            const tid = `modrinth:${progress.version}`;
            const rawPercent = Number(progress.percent);
            const hasPercent = progress.percent !== undefined
                && progress.percent !== null
                && progress.percent !== ''
                && Number.isFinite(rawPercent);
            const completionText = message || rawStatus;
            const isComplete = rawStatusLower === 'completed'
                || rawStatusLower === 'done'
                || (hasPercent && rawPercent >= 100)
                || /^(?:download(?:ed)?|install(?:ation)?|installed)[\s_-]*(?:completed?|done)?[.!]?$/i.test(completionText);
            const isError = rawStatusLower === 'error';

            if (isError) {
                window.kaiDownloadToast?.error(tid, message || rawStatus || 'Download failed.');
                return;
            }

            if (activeModpackToastIds.has(tid)) {
                // Downloading the .mrpack is only the first phase; the import
                // continues afterwards and owns the 45-97% range.
                if (isComplete) {
                    window.kaiDownloadToast?.progress(tid, 45, 'Preparing modpack import...');
                } else {
                    const scaled = hasPercent && rawPercent > 0
                        ? Math.min(45, Math.round(rawPercent * 0.45))
                        : 0;
                    window.kaiDownloadToast?.progress(tid, scaled, statusText);
                }
                return;
            }

            if (isComplete) {
                // Bypass the 99% streaming clamp: completion is always 100%
                // and the shared toast transitions to "Downloaded".
                window.kaiDownloadToast?.complete(tid, 'Downloaded');
                return;
            }

            const pct = hasPercent && rawPercent > 0
                ? Math.min(99, Math.round(rawPercent))
                : 0;
            window.kaiDownloadToast?.progress(tid, pct, statusText);
        });

        api?.onMrpackProgress?.(progress => {
            if (!progress || typeof progress !== 'object') return;

            const rawPercent = Number(progress.percent) || 0;
            const scaled = Math.min(97, 45 + Math.round(rawPercent * 0.52));
            const statusText = progress.status || 'Importing modpack...';

            status(statusText);

            const latestModpackId = Array.from(activeModpackToastIds).pop();
            if (latestModpackId) {
                window.kaiDownloadToast?.progress(latestModpackId, scaled, statusText);
            }
        });
    }

    function initialize() {
        injectStyles();
        createModal();

        $('modrinthSearchButton')?.addEventListener('click', () => {
            searchProjects(true);
        });

        $('modrinthSearchInput')?.addEventListener('keydown', event => {
            if (event.key === 'Enter') searchProjects(true);
        });

        $('modrinthProjectType')?.addEventListener('change', () => {
            searchProjects(true);
        });

        $('modrinthGameVersion')?.addEventListener('change', () => {
            searchProjects(true);
        });

        $('modrinthLoader')?.addEventListener('change', () => {
            searchProjects(true);
        });

        refreshTargets();

        $('modrinthTargetProfile')?.addEventListener('change', () => applyTargetFilters(true));

        $('modrinthProjectType')?.addEventListener('change', () => {
            if (selectedProfile()) applyTargetFilters(false);
        });

        document.querySelector('[data-page="modrinth"]')?.addEventListener('click', refreshTargets);
        window.addEventListener('kai-profiles-updated', refreshTargets);

        setupProgress();
    }

    document.addEventListener('DOMContentLoaded', initialize);
})();