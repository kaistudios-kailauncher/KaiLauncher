const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kaiLauncher', {
    // MINECRAFT VERSIONS
    getMinecraftVersions: () =>
        ipcRenderer.invoke('minecraft:get-versions'),

    getInstalledMinecraftVersions: () =>
        ipcRenderer.invoke('minecraft:get-installed-versions'),

    // Scans <gameDirectory>/versions and returns every valid folder + loader
    scanInstalledVersions: () =>
        ipcRenderer.invoke('minecraft:scan-installed-versions'),

    // Deletes a version folder from disk
    deleteMinecraftVersion: id =>
        ipcRenderer.invoke('minecraft:delete-version', id),

    downloadMinecraftClient: id =>
        ipcRenderer.invoke('minecraft:download-client', id),

    installMinecraftVersion: id =>
        ipcRenderer.invoke('minecraft:install-version', id),

    // MOD LOADERS (Fabric / Quilt)
    getLoaderVersions: options =>
        ipcRenderer.invoke('loader:get-versions', options),

    installLoader: options =>
        ipcRenderer.invoke('loader:install', options),

    createGameInstall: options =>
        ipcRenderer.invoke('create-game:install', options),

    // MINECRAFT ARGUMENTS
    generateClasspath: id =>
        ipcRenderer.invoke('minecraft:generate-classpath', id),

    generateJvmArguments: options =>
        ipcRenderer.invoke('minecraft:generate-jvm-arguments', options),

    generateGameArguments: options =>
        ipcRenderer.invoke('minecraft:generate-game-arguments', options),

    // JAVA
    detectJava: id =>
        ipcRenderer.invoke('minecraft:detect-java', id),

    testLaunch: options =>
        ipcRenderer.invoke('minecraft:test-launch', options),

    // MICROSOFT AUTHENTICATION
    microsoftLogin: () =>
        ipcRenderer.invoke('auth:microsoft-login'),

    getAuthStatus: () =>
        ipcRenderer.invoke('auth:get-status'),

    microsoftLogout: () =>
        ipcRenderer.invoke('auth:logout'),

    // MULTIPLE MICROSOFT ACCOUNTS
    getAccounts: () =>
        ipcRenderer.invoke('auth:get-accounts'),

    selectAccount: uuid =>
        ipcRenderer.invoke('auth:select-account', uuid),

    removeAccount: uuid =>
        ipcRenderer.invoke('auth:remove-account', uuid),

    // SKIN & CAPE
    getSkinProfile: () =>
        ipcRenderer.invoke('skin:get-profile'),

    uploadSkinFromUrl: options =>
        ipcRenderer.invoke('skin:upload-url', options),

    selectCape: capeId =>
        ipcRenderer.invoke('skin:select-cape', capeId),

    removeCape: () =>
        ipcRenderer.invoke('skin:remove-cape'),

    // Official skin images (downloaded by the main process)
    getSkinTexture: url =>
        ipcRenderer.invoke('skin:get-texture-data', url),

    getPublicSkin: uuid =>
        ipcRenderer.invoke('skin:get-public-skin', uuid),

    // MINECRAFT LAUNCH & CLOSE
    launchMinecraft: options =>
        ipcRenderer.invoke('minecraft:launch', options),

    isMinecraftRunning: id =>
        ipcRenderer.invoke('minecraft:is-running', id),

    stopMinecraft: id =>
        ipcRenderer.invoke('minecraft:stop', id),

    closeMinecraft: id =>
        ipcRenderer.invoke('minecraft:close', id),

    getRunningVersions: () =>
        ipcRenderer.invoke('minecraft:get-running-versions'),

    getGameStatus: () =>
        ipcRenderer.invoke('minecraft:get-game-status'),

    onGameStatus: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, status) => callback(status);
        ipcRenderer.on('minecraft:status', listener);

        return () => {
            ipcRenderer.removeListener('minecraft:status', listener);
        };
    },

    // PROFILE / INSTANCE MANAGEMENT
    // Pass-through only: iconData / iconUrl / iconPath / icon / modrinthProjectId
    // travel with `options` or `updates` unchanged; the main process validates and
    // persists them (see profiles:create / profiles:update in main.js).
    loadProfiles: () =>
        ipcRenderer.invoke('profiles:load'),

    migrateProfilesBeforeLaunch: options =>
        ipcRenderer.invoke('profiles:migrate-before-launch', options || {}),

    createProfile: options =>
        ipcRenderer.invoke('profiles:create', options),

    getProfile: id =>
        ipcRenderer.invoke('profiles:get', id),

    updateProfile: (id, updates) =>
        ipcRenderer.invoke('profiles:update', id, updates),

    deleteProfile: id =>
        ipcRenderer.invoke('profiles:delete', id),

    // LAUNCHER SETTINGS
    getLauncherSettings: () =>
        ipcRenderer.invoke('settings:get'),

    saveLauncherSettings: settings =>
        ipcRenderer.invoke('settings:save', settings),

    chooseGameDirectory: () =>
        ipcRenderer.invoke('settings:choose-game-directory'),

    chooseJavaExecutable: () =>
        ipcRenderer.invoke('settings:choose-java'),

    validateJavaPath: javaPath =>
        ipcRenderer.invoke('settings:validate-java', javaPath),

    detectSystemJava: () =>
        ipcRenderer.invoke('settings:detect-system-java'),

    getCacheSize: () =>
        ipcRenderer.invoke('settings:get-cache-size'),

    clearCache: () =>
        ipcRenderer.invoke('settings:clear-cache'),

    setUiScale: scale =>
        ipcRenderer.invoke('settings:set-ui-scale', scale),

    openLogsFolder: () =>
        ipcRenderer.invoke('app:open-logs-folder'),

    toggleDevTools: () =>
        ipcRenderer.invoke('app:toggle-devtools'),

    // MODRINTH INTEGRATION
    searchModrinth: options =>
        ipcRenderer.invoke('modrinth:search', options),

    getModrinthProject: id =>
        ipcRenderer.invoke('modrinth:get-project', id),

    getModrinthProjectVersions: options =>
        ipcRenderer.invoke('modrinth:get-project-versions', options),

    // Resolves a profile's installed version files into its Minecraft version + loader.
    resolveProfileTarget: versionId =>
        ipcRenderer.invoke('profile:resolve-target', versionId),

    downloadModrinthVersion: options =>
        ipcRenderer.invoke('modrinth:download-version', options),

    // Downloads a Modrinth icon to the local userData icons cache and returns
    // the local path + data URL so it can be stored on the profile (works offline).
    // Signature: (iconUrl, projectId?) — matches `modrinth:save-icon`.
    saveModrinthIcon: (iconUrl, projectId = null) =>
        ipcRenderer.invoke('modrinth:save-icon', iconUrl, projectId),

    // Loads a cached icon as a data URL (sandboxed preload, no direct file access).
    // Accepts either an absolute path inside userData/kai-icons or a plain
    // filename (resolved inside that folder) — see resolveIconCachePath() in main.js.
    getModrinthIconData: iconPath =>
        ipcRenderer.invoke('modrinth:icon-data', iconPath),

    // GAME FOLDER, LOG AND EXIT EVENTS
    openGameFolder: () =>
        ipcRenderer.invoke('app:open-game-folder'),

    readLaunchLog: lines =>
        ipcRenderer.invoke('minecraft:read-log', lines),

    onMinecraftExit: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, info) => callback(info);
        ipcRenderer.on('minecraft:exited', listener);

        return () => {
            ipcRenderer.removeListener('minecraft:exited', listener);
        };
    },

    // INSTANCES: MODS, SCREENSHOTS, MODPACKS
    listMods: options => ipcRenderer.invoke('mods:list', options),
    toggleMod: options => ipcRenderer.invoke('mods:toggle', options),
    deleteMod: options => ipcRenderer.invoke('mods:delete', options),
    openInstanceFolder: options => ipcRenderer.invoke('instance:open-folder', options),

    // CRASH ANALYSIS + MOD UPDATES
    analyzeCrash: options => ipcRenderer.invoke('minecraft:analyze-crash', options || {}),
    checkModUpdates: options => ipcRenderer.invoke('mods:check-updates', options || {}),
    applyModUpdate: options => ipcRenderer.invoke('mods:apply-update', options || {}),

    listScreenshots: () => ipcRenderer.invoke('screenshots:list'),
    openScreenshot: filePath => ipcRenderer.invoke('screenshots:open', filePath),

    // .mrpack import. Takes a single options object
    // ({ filePath?, iconUrl?, iconPath?, iconData?, modrinthProjectId? }), passed
    // straight through to `mrpack:import` in main.js.
    importMrpack: options => ipcRenderer.invoke('mrpack:import', options || {}),

    onMrpackProgress: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('mrpack:progress', listener);

        return () => ipcRenderer.removeListener('mrpack:progress', listener);
    },

    // LAUNCHER UPDATES
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    installUpdate: () => ipcRenderer.invoke('update:install'),

    // Downloads only after the user clicks "Update Now" on the popup.
    startUpdateDownload: () => ipcRenderer.invoke('update:start-download'),

    // New event stream used by the animated popup UI.
    onUpdateAvailable: callback => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, info) => callback(info);
        ipcRenderer.on('update:available', listener);
        return () => ipcRenderer.removeListener('update:available', listener);
    },

    onUpdateProgress: callback => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('update:progress', listener);
        return () => ipcRenderer.removeListener('update:progress', listener);
    },

    onUpdateDownloaded: callback => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, info) => callback(info);
        ipcRenderer.on('update:downloaded', listener);
        return () => ipcRenderer.removeListener('update:downloaded', listener);
    },

    onUpdateError: callback => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, info) => callback(info);
        ipcRenderer.on('update:error', listener);
        return () => ipcRenderer.removeListener('update:error', listener);
    },

    // Kept for existing Settings/extras.js compatibility.
    onUpdateStatus: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, status) => callback(status);
        ipcRenderer.on('updater:status', listener);

        return () => ipcRenderer.removeListener('updater:status', listener);
    },

    // FEEDBACK & HELP

    openFeedback: () =>
        ipcRenderer.invoke('app:open-feedback'),

    openHelp: () =>
        ipcRenderer.invoke('app:open-help'),

    // WINDOW CONTROLS
    minimizeWindow: () =>
        ipcRenderer.invoke('window:minimize'),

    maximizeWindow: () =>
        ipcRenderer.invoke('window:maximize'),

    closeWindow: () =>
        ipcRenderer.invoke('window:close'),

    // DOWNLOAD PROGRESS LISTENERS
    onDownloadProgress: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('minecraft:download-progress', listener);

        return () => {
            ipcRenderer.removeListener('minecraft:download-progress', listener);
        };
    },

    onInstallProgress: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('minecraft:install-progress', listener);

        return () => {
            ipcRenderer.removeListener('minecraft:install-progress', listener);
        };
    },

    // MODRINTH DOWNLOAD PROGRESS
    onModrinthDownloadProgress: callback => {
        if (typeof callback !== 'function') return () => {};

        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('modrinth:download-progress', listener);

        return () => {
            ipcRenderer.removeListener('modrinth:download-progress', listener);
        };
    }
});

// ========================================
// DEV-ONLY UPDATE UI TEST HELPERS
// ========================================
// In a packaged build these are never defined. In development, run in DevTools:
//   __testUpdateUI('1.0.1')   // show the update prompt
//   __testUpdateProgress()    // simulate the download + completion animation
let isDevBuild = false;
try {
    isDevBuild = ipcRenderer.sendSync('update:is-dev') === true;
} catch {
    isDevBuild = false;
}

if (isDevBuild) {
    contextBridge.exposeInMainWorld('__testUpdateUI', version =>
        ipcRenderer.send('update:test-ui', version)
    );

    contextBridge.exposeInMainWorld('__testUpdateProgress', () =>
        ipcRenderer.send('update:test-download')
    );
}