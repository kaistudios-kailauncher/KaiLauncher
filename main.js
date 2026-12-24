const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, session } = require('electron');

// DEBUG_BUILD forces the packaged auto-updater path while still running from
// source, e.g. `set DEBUG_BUILD=1 && npm start`. Leave unset for normal dev.
if (process.env.DEBUG_BUILD === '1') {
    Object.defineProperty(app, 'isPackaged', { value: true, configurable: true });
}
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const crypto = require('crypto');
const net = require('net');
const os = require('os');
const yauzl = require('yauzl');
const { createProfileManager } = require('./src/launcher/profileManager');
const { createProfileMigration } = require('./src/launcher/profileMigration');

const { installMinecraftVersion } = require('./src/installer/minecraftInstaller');
const { getLoaderVersions, getOptiFineVersions, installLoader, installOptiFine } = require('./src/installer/loaderInstaller');
const { getForgeLikeVersions, installForgeLike } = require('./src/installer/forgeInstaller');
const { importMrpack } = require('./src/installer/mrpackImporter');
const { generateClasspath, getVersionChain } = require('./src/launcher/classpath');
const { generateJvmArguments } = require('./src/launcher/jvmArguments');
const { generateGameArguments, parseLegacyArguments } = require('./src/launcher/gameArguments');
const { extractNatives } = require('./src/launcher/nativeManager');
const {
    detectJava,
    getSystemInformation,
    findJavaExecutable,
    getJavaVersion,
    getRequiredJavaVersion,
    getVersionMetadata
} = require('./src/launcher/javaManager');
const { analyzeCrash } = require('./src/launcher/crashAnalyzer');
const { checkModUpdates, applyModUpdate } = require('./src/launcher/modUpdates');
const { getTextureDataUrl, getPublicSkin } = require('./src/launcher/skinTextures');
const { createModIconService } = require('./src/mods/modIcons');

const {
    launchMinecraft,
    isMinecraftRunning,
    stopMinecraft,
    getRunningVersions,
    getActiveGameStatus
} = require('./src/launcher/processManager');

const AuthProvider = require('./src/auth/authProvider');
const { authenticateMinecraft } = require('./src/auth/minecraftAuth');
const { registerSkinHandlers } = require('./src/launcher/skinManager');


const profileManager = createProfileManager(
    app.getPath('userData')
);

const profileMigration = createProfileMigration({
    userDataDirectory: app.getPath('userData'),
    getGameDirectory,
    getInstanceDirectory,
    profileManager,
    ensureLoaderVersion: async profile => {
        const versionId = await resolveLaunchVersion({
            versionId: profile.versionId || profile.version,
            profileId: profile.id,
            loader: profile.loader,
            minecraftVersion: profile.minecraftVersion || profile.gameVersion,
            loaderVersion: profile.loaderVersion
        });
        return { success: true, versionId };
    }
});

const authProvider = new AuthProvider();

// Keep WebGL (the 3D skin preview) working on PCs with old or blocklisted GPUs.
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-unsafe-swiftshader');

let minecraftSession = null;
// Tracks a launch while it is being prepared (before the Java process exists).
let pendingGameLaunch = null;
// Main launcher window (assigned inside app.whenReady) and transient window state.
let mainWindow = null;
let minimizedForGame = false;

// Multiple authenticated Minecraft sessions, kept in memory.
const minecraftAccounts = new Map();
let activeAccountUuid = null;
// Settles once the startup restore of saved Microsoft accounts has finished.
let savedAccountRestorePromise = Promise.resolve();

// ========================================
// ACTIVE ACCOUNT PERSISTENCE
// ========================================

function getActiveAccountPath() {
    return path.join(app.getPath('userData'), 'active-account.json');
}

// UUIDs come back from Mojang/Microsoft with or without dashes depending on
// the code path, so compare them in a normalised form everywhere.
function normalizeUuid(value) {
    return typeof value === 'string'
        ? value.replace(/-/g, '').trim().toLowerCase()
        : '';
}

// Returns the exact key stored in minecraftAccounts for a UUID, or null.
function findAccountUuid(uuid) {
    if (!uuid) return null;
    if (minecraftAccounts.has(uuid)) return uuid;

    const normalized = normalizeUuid(uuid);
    if (!normalized) return null;

    for (const key of minecraftAccounts.keys()) {
        if (normalizeUuid(key) === normalized) return key;
    }

    return null;
}

async function loadSavedActiveAccountUuid() {
    try {
        const raw = await fs.readFile(getActiveAccountPath(), 'utf8');
        const parsed = JSON.parse(raw);

        const candidate = parsed?.activeAccountUuid
            ?? parsed?.activeAccountId
            ?? parsed?.uuid
            ?? (typeof parsed === 'string' ? parsed : null);

        return typeof candidate === 'string' && candidate.trim()
            ? candidate.trim()
            : null;
    } catch {
        return null;
    }
}

// Synchronous on purpose: Login/Switch must be durable before the IPC call
// returns, so closing the launcher immediately afterwards cannot lose it.
function saveActiveAccountUuid(uuid) {
    try {
        const file = getActiveAccountPath();
        fsSync.mkdirSync(path.dirname(file), { recursive: true });
        fsSync.writeFileSync(
            file,
            JSON.stringify({ activeAccountUuid: uuid || null }, null, 2),
            'utf8'
        );
    } catch (error) {
        console.error('[KaiLauncher] Could not save active account UUID:', error.message);
    }
}

function getPublicAccounts() {
    const accountMap = new Map();

    // Add every stored Minecraft account.
    for (const session of minecraftAccounts.values()) {
        if (!session?.uuid) continue;

        accountMap.set(session.uuid, {
            username: session.username || 'Minecraft Player',
            uuid: session.uuid,
            active: Boolean(activeAccountUuid)
                && normalizeUuid(session.uuid) === normalizeUuid(activeAccountUuid)
        });
    }

    // Make sure the currently active session is included.
    if (minecraftSession?.uuid && !accountMap.has(minecraftSession.uuid)) {
        accountMap.set(minecraftSession.uuid, {
            username: minecraftSession.username || 'Minecraft Player',
            uuid: minecraftSession.uuid,
            active: true
        });
    }

    return Array.from(accountMap.values());
}

function setActiveAccount(uuid) {
    const resolvedUuid = findAccountUuid(uuid);
    const session = resolvedUuid ? minecraftAccounts.get(resolvedUuid) : null;

    if (!session) {
        throw new Error('Account not found.');
    }

    minecraftSession = session;
    activeAccountUuid = resolvedUuid;

    // Persist immediately so the next startup restores this exact account.
    saveActiveAccountUuid(activeAccountUuid);

    return session;
}

// Acquires a Microsoft access token, retrying with a forced silent refresh
// if the cached token has expired. This prevents unexpected logouts on startup.
async function acquireAccessTokenForAccount(account) {
    try {
        const token = await authProvider.getAccessToken(account.homeAccountId);
        if (token) return token;
    } catch (firstError) {
        console.warn(
            `[KaiLauncher] Silent token acquisition failed for ${account.username}:`,
            firstError.message
        );

        // Expired/revoked grants and missing consent can never be fixed by a
        // forced refresh, so skip the extra network round-trip.
        if (/invalid_grant|interaction_required|consent_required|login_required|AADSTS70000|AADSTS65001/i.test(String(firstError?.message || ''))) {
            throw new Error('Could not acquire a valid Microsoft access token.');
        }
    }

    try {
        const refreshed = await authProvider.getAccessToken(
            account.homeAccountId,
            { forceRefresh: true }
        );
        if (refreshed) return refreshed;
    } catch (refreshError) {
        console.error(
            `[KaiLauncher] Token refresh failed for ${account.username}:`,
            refreshError.message
        );
    }

    throw new Error('Could not acquire a valid Microsoft access token.');
}

// Restores saved Microsoft accounts in parallel without delaying window
// creation. Auth IPC handlers await `savedAccountRestorePromise` before
// answering so the renderer always sees the restored account list.
async function restoreSavedAccountsInBackground(savedActiveUuid) {
    try {
        const savedAccounts = await authProvider.getAccounts();

        console.log(
            `[KaiLauncher] Found ${savedAccounts.length} saved Microsoft accounts.`
        );

        const restoredSessions = await Promise.all(
            savedAccounts.map(async account => {
                try {
                    const accessToken = await acquireAccessTokenForAccount(account);
                    const session = await authenticateMinecraft(accessToken);

                    if (
                        !session?.username ||
                        !session?.uuid ||
                        !session?.accessToken
                    ) {
                        throw new Error('Invalid Minecraft profile.');
                    }

                    session.authenticated = true;
                    return session;
                } catch (error) {
                    console.error(
                        `[KaiLauncher] Could not restore ${account.username}:`,
                        error.message
                    );
                    return null;
                }
            })
        );

        for (const session of restoredSessions) {
            if (!session) continue;

            minecraftAccounts.set(session.uuid, session);
            console.log(
                `[KaiLauncher] Restored account: ${session.username}`
            );
        }
    } catch (error) {
        console.error(
            '[KaiLauncher] Account restoration failed:',
            error
        );
    }

    // Never override an account the user signed into while restoration ran.
    if (minecraftSession) return;

    // Auto-restore the previously active account. The saved UUID is matched
    // dash-insensitively, and if the saved account could not be restored this
    // time we fall back to the first restored account so the user stays
    // signed in across restarts.
    if (minecraftAccounts.size > 0) {
        const targetUuid = findAccountUuid(savedActiveUuid)
            || Array.from(minecraftAccounts.keys())[0];

        try {
            setActiveAccount(targetUuid);
            console.log(
                `[KaiLauncher] Auto-activated account: ${minecraftSession.username}`
            );
        } catch (error) {
            console.error(
                '[KaiLauncher] Could not activate saved account:',
                error.message
            );
        }
    } else {
        minecraftSession = null;
        activeAccountUuid = null;
    }
}

function removeMinecraftAccount(uuid) {
    const resolvedUuid = findAccountUuid(uuid);
    const session = resolvedUuid ? minecraftAccounts.get(resolvedUuid) : null;

    if (!session) {
        throw new Error('Account not found.');
    }

    minecraftAccounts.delete(resolvedUuid);

    if (normalizeUuid(activeAccountUuid) === normalizeUuid(resolvedUuid)) {
        const nextAccount = minecraftAccounts.values().next().value;

        if (nextAccount) {
            minecraftSession = nextAccount;
            activeAccountUuid = nextAccount.uuid;
        } else {
            minecraftSession = null;
            activeAccountUuid = null;
        }

        // Persist the new active account (or null if no accounts remain).
        saveActiveAccountUuid(activeAccountUuid);
    }

    return {
        success: true,
        accounts: getPublicAccounts(),
        activeAccount: minecraftSession
            ? {
                username: minecraftSession.username,
                uuid: minecraftSession.uuid
            }
            : null
    };
}

// ========================================
// DISCORD RICH PRESENCE
// ========================================

const DISCORD_CLIENT_ID = '1580320427484647486';

let discordSocket = null;
let discordReady = false;
let discordConnecting = false;
let discordBuffer = Buffer.alloc(0);
let discordReconnectTimer = null;
let discordPresenceInterval = null;
let lastDiscordActivity = '';
let isQuitting = false;
let discordPresenceEnabled = true;

function createDiscordFrame(opcode, payload) {
    const data = Buffer.from(JSON.stringify(payload), 'utf8');
    const header = Buffer.alloc(8);

    header.writeUInt32LE(opcode, 0);
    header.writeUInt32LE(data.length, 4);

    return Buffer.concat([header, data]);
}

function sendDiscordFrame(opcode, payload) {
    if (!discordSocket || discordSocket.destroyed || !discordSocket.writable) {
        return false;
    }

    try {
        discordSocket.write(createDiscordFrame(opcode, payload));
        return true;
    } catch (error) {
        console.error('[Discord RPC] Send failed:', error);
        return false;
    }
}

function getDiscordPipeCandidates() {
    if (process.platform === 'win32') {
        return Array.from(
            { length: 10 },
            (_, index) => `\\\\?\\pipe\\discord-ipc-${index}`
        );
    }

    const directories = [
        process.env.XDG_RUNTIME_DIR,
        process.env.TMPDIR,
        process.env.TMP,
        process.env.TEMP,
        os.tmpdir(),
        '/tmp'
    ].filter(Boolean);

    return [
        ...new Set(
            directories.map(directory =>
                path.join(directory, 'discord-ipc-0')
            )
        )
    ];
}

function disconnectDiscord() {
    discordReady = false;
    discordBuffer = Buffer.alloc(0);
    lastDiscordActivity = '';

    if (discordSocket) {
        const socket = discordSocket;
        discordSocket = null;

        if (!socket.destroyed) socket.destroy();
    }

    if (!isQuitting && discordPresenceEnabled) scheduleDiscordReconnect();
}

function scheduleDiscordReconnect() {
    if (isQuitting || !discordPresenceEnabled || discordReconnectTimer) return;

    discordReconnectTimer = setTimeout(() => {
        discordReconnectTimer = null;
        connectDiscord();
    }, 5000);
}

function handleDiscordData(data) {
    discordBuffer = Buffer.concat([discordBuffer, data]);

    while (discordBuffer.length >= 8) {
        const opcode = discordBuffer.readUInt32LE(0);
        const length = discordBuffer.readUInt32LE(4);

        if (length > 1024 * 1024) {
            console.error('[Discord RPC] Invalid frame size.');
            disconnectDiscord();
            return;
        }

        if (discordBuffer.length < 8 + length) return;

        const payloadBuffer = discordBuffer.subarray(8, 8 + length);
        discordBuffer = discordBuffer.subarray(8 + length);

        if (opcode === 3) {
            if (discordSocket && !discordSocket.destroyed) {
                discordSocket.write(
                    Buffer.concat([
                        Buffer.from([4, 0, 0, 0]),
                        Buffer.from([
                            length & 255,
                            (length >> 8) & 255,
                            (length >> 16) & 255,
                            (length >> 24) & 255
                        ]),
                        payloadBuffer
                    ])
                );
            }

            continue;
        }

        if (opcode === 2) {
            disconnectDiscord();
            return;
        }

        if (opcode !== 1) continue;

        let payload;

        try {
            payload = JSON.parse(payloadBuffer.toString('utf8'));
        } catch {
            continue;
        }

        if (payload.evt === 'READY') {
            console.log('[Discord RPC] Connected successfully.');
            discordReady = true;
            lastDiscordActivity = '';
            updateDiscordPresence();
        }

        if (payload.evt === 'ERROR') {
            console.error('[Discord RPC] Error:', payload.data || payload);
        }
    }
}

function connectToDiscordPipe(pipe) {
    return new Promise(resolve => {
        const socket = net.createConnection(pipe);
        let settled = false;

        const timeout = setTimeout(() => {
            if (!settled) {
                settled = true;
                socket.destroy();
                resolve(false);
            }
        }, 1200);

        socket.once('connect', () => {
            if (settled) {
                socket.destroy();
                return;
            }

            settled = true;
            clearTimeout(timeout);

            if (isQuitting || !discordPresenceEnabled) {
                socket.destroy();
                resolve(false);
                return;
            }

            discordSocket = socket;
            discordBuffer = Buffer.alloc(0);
            discordReady = false;

            socket.on('data', handleDiscordData);

            socket.on('error', error => {
                console.error('[Discord RPC] Connection error:', error.message);
                if (discordSocket === socket) disconnectDiscord();
            });

            socket.on('close', () => {
                if (discordSocket === socket) disconnectDiscord();
            });

            sendDiscordFrame(0, {
                v: 1,
                client_id: DISCORD_CLIENT_ID
            });

            console.log('[Discord RPC] Handshake sent.');
            resolve(true);
        });

        socket.once('error', () => {
            if (!settled) {
                settled = true;
                clearTimeout(timeout);
                socket.destroy();
                resolve(false);
            }
        });
    });
}

async function connectDiscord() {
    if (
        isQuitting ||
        !discordPresenceEnabled ||
        discordConnecting ||
        discordReady ||
        (discordSocket && !discordSocket.destroyed)
    ) return;

    discordConnecting = true;

    try {
        for (const pipe of getDiscordPipeCandidates()) {
            if (isQuitting || !discordPresenceEnabled) break;

            if (await connectToDiscordPipe(pipe)) break;
        }
    } catch (error) {
        console.error('[Discord RPC] Connection attempt failed:', error.message);
    } finally {
        discordConnecting = false;

        if (
            !isQuitting &&
            discordPresenceEnabled &&
            !discordReady &&
            (!discordSocket || discordSocket.destroyed)
        ) scheduleDiscordReconnect();
    }
}

function updateDiscordPresence() {
    if (!discordReady || !discordSocket) return;

    let runningVersions = [];

    try {
        runningVersions = getRunningVersions();
    } catch (error) {
        console.error('[Discord RPC] Could not read running versions:', error);
    }

    const version = runningVersions[0];
    const details = version
        ? `Playing KaiLauncher (${version})`
        : 'Browsing Home Page';

    if (details === lastDiscordActivity) return;

    const success = sendDiscordFrame(1, {
        cmd: 'SET_ACTIVITY',
        args: {
            pid: process.pid,
            activity: {
                type: 0,
                details
            }
        },
        nonce: crypto.randomUUID()
    });

    if (success) {
        lastDiscordActivity = details;
        console.log(`[Discord RPC] Activity updated: ${details}`);
    }
}

function startDiscordPresence() {
    if (!launcherSettings.discordRpc) {
        discordPresenceEnabled = false;
        return;
    }

    discordPresenceEnabled = true;
    isQuitting = false;

    console.log('[Discord RPC] Starting Rich Presence...');
    connectDiscord();

    if (discordPresenceInterval) clearInterval(discordPresenceInterval);

    discordPresenceInterval = setInterval(() => {
        if (!discordPresenceEnabled) return;

        if (!discordReady) {
            if (!discordConnecting && (!discordSocket || discordSocket.destroyed)) {
                connectDiscord();
            }
            return;
        }

        updateDiscordPresence();
    }, 2000);
}

function stopDiscordPresence({ final = false } = {}) {
    if (final) isQuitting = true;
    discordPresenceEnabled = false;

    if (discordPresenceInterval) {
        clearInterval(discordPresenceInterval);
        discordPresenceInterval = null;
    }

    if (discordReconnectTimer) {
        clearTimeout(discordReconnectTimer);
        discordReconnectTimer = null;
    }

    if (discordReady && discordSocket) {
        sendDiscordFrame(1, {
            cmd: 'SET_ACTIVITY',
            args: {
                pid: process.pid,
                activity: null
            },
            nonce: crypto.randomUUID()
        });
    }

    discordReady = false;

    if (discordSocket && !discordSocket.destroyed) discordSocket.end();

    discordSocket = null;
    discordBuffer = Buffer.alloc(0);
    lastDiscordActivity = '';
}

function setDiscordPresenceEnabled(enabled) {
    if (enabled) {
        if (discordPresenceEnabled) return;
        startDiscordPresence();
    } else if (discordPresenceEnabled) {
        stopDiscordPresence({ final: false });
    }
}

// ========================================
// LAUNCHER SETTINGS
// ========================================

const DEFAULT_SETTINGS = {
    gameDirectory: path.join(app.getPath('userData'), 'minecraft'),
    ram: 4,
    resolution: '1280x720',
    fullscreen: false,
    discordRpc: true,
    cloudSync: false,
    crashReporting: true,
    startMaximized: true,
    whilePlaying: 'keep',
    javaPath: '',
    extraJvmArgs: '',
    accentColor: '',
    uiScale: '100',
    reduceAnimations: false,
    language: 'en',
    windowWidth: 1280,
    windowHeight: 720,
    server: '',
    extraGameArgs: '',
    verboseLogging: false
};

let launcherSettings = { ...DEFAULT_SETTINGS };

const ALLOWED_RESOLUTIONS = [
    '854x480',
    '1280x720',
    '1600x900',
    '1920x1080'
];

const ALLOWED_WHILE_PLAYING = ['keep', 'minimize', 'close'];
const ALLOWED_ACCENTS = ['', 'green', 'blue', 'purple', 'orange', 'pink'];
const ALLOWED_UI_SCALES = ['90', '100', '110', '125'];
const ALLOWED_LANGUAGES = ['en', 'es', 'fr', 'de', 'pt', 'ru', 'ja', 'zh', 'ko'];
const MINECRAFT_WINDOW_LIMITS = {
    width: { min: 320, max: 7680 },
    height: { min: 240, max: 4320 }
};
const SERVER_ADDRESS_PATTERN = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;

function getSettingsPath() {
    return path.join(app.getPath('userData'), 'kai-launcher-settings.json');
}

function parseResolutionValue(value) {
    if (typeof value !== 'string') return null;
    const match = /^(\d{3,5})x(\d{3,5})$/i.exec(value.trim());
    if (!match) return null;

    const width = Number(match[1]);
    const height = Number(match[2]);
    if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 320 ||
        width > 16384 ||
        height < 240 ||
        height > 16384
    ) {
        return null;
    }

    return { width, height };
}

function clampWindowDimension(value, fallback, { min, max }) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
}

function sanitizeSettingText(value, fallback = '', maxLength = 2000) {
    if (typeof value !== 'string') return fallback;
    return value.replace(/\0/g, '').trim().slice(0, maxLength);
}

function normalizeLauncherSettings(raw, base = DEFAULT_SETTINGS) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const fallback = base && typeof base === 'object' ? base : DEFAULT_SETTINGS;
    const pick = (key, defaultKey = key) =>
        source[key] !== undefined ? source[key] : (fallback[defaultKey] ?? DEFAULT_SETTINGS[defaultKey]);

    const parsedResolution = parseResolutionValue(pick('resolution'));
    let windowWidth;
    let windowHeight;

    if (source.windowWidth !== undefined) {
        windowWidth = clampWindowDimension(
            source.windowWidth,
            fallback.windowWidth ?? DEFAULT_SETTINGS.windowWidth,
            MINECRAFT_WINDOW_LIMITS.width
        );
    } else if (parsedResolution) {
        windowWidth = clampWindowDimension(
            parsedResolution.width,
            DEFAULT_SETTINGS.windowWidth,
            MINECRAFT_WINDOW_LIMITS.width
        );
    } else {
        windowWidth = clampWindowDimension(
            fallback.windowWidth,
            DEFAULT_SETTINGS.windowWidth,
            MINECRAFT_WINDOW_LIMITS.width
        );
    }

    if (source.windowHeight !== undefined) {
        windowHeight = clampWindowDimension(
            source.windowHeight,
            fallback.windowHeight ?? DEFAULT_SETTINGS.windowHeight,
            MINECRAFT_WINDOW_LIMITS.height
        );
    } else if (parsedResolution) {
        windowHeight = clampWindowDimension(
            parsedResolution.height,
            DEFAULT_SETTINGS.windowHeight,
            MINECRAFT_WINDOW_LIMITS.height
        );
    } else {
        windowHeight = clampWindowDimension(
            fallback.windowHeight,
            DEFAULT_SETTINGS.windowHeight,
            MINECRAFT_WINDOW_LIMITS.height
        );
    }

    const gameDirectoryCandidate = pick('gameDirectory');
    const gameDirectory =
        typeof gameDirectoryCandidate === 'string' &&
        gameDirectoryCandidate.trim() &&
        !gameDirectoryCandidate.includes('\0')
            ? path.resolve(gameDirectoryCandidate.trim())
            : DEFAULT_SETTINGS.gameDirectory;

    const ramValue = Number(pick('ram'));
    const ram = Number.isFinite(ramValue)
        ? Math.min(16, Math.max(2, ramValue))
        : DEFAULT_SETTINGS.ram;

    const whilePlayingValue = String(pick('whilePlaying') || '').toLowerCase();
    const accentValue = String(pick('accentColor') || '').toLowerCase();
    const uiScaleValue = String(pick('uiScale') ?? '100');
    const languageValue = String(pick('language') || 'en').toLowerCase();

    const javaPathCandidate = pick('javaPath');
    const javaPath =
        typeof javaPathCandidate === 'string' &&
        javaPathCandidate.trim() &&
        !javaPathCandidate.includes('\0') &&
        path.isAbsolute(javaPathCandidate.trim())
            ? path.resolve(javaPathCandidate.trim())
            : '';

    const serverCandidate = typeof pick('server') === 'string' ? pick('server').trim() : '';
    const server = serverCandidate && SERVER_ADDRESS_PATTERN.test(serverCandidate)
        ? serverCandidate
        : '';

    const booleanValue = (key, defaultKey = key) => {
        const value = source[key] !== undefined ? source[key] : fallback[defaultKey];
        return typeof value === 'boolean' ? value : Boolean(DEFAULT_SETTINGS[defaultKey]);
    };

    return {
        gameDirectory,
        ram,
        resolution: `${windowWidth}x${windowHeight}`,
        fullscreen: booleanValue('fullscreen'),
        discordRpc: booleanValue('discordRpc'),
        cloudSync: booleanValue('cloudSync'),
        crashReporting: booleanValue('crashReporting'),
        startMaximized: booleanValue('startMaximized'),
        whilePlaying: ALLOWED_WHILE_PLAYING.includes(whilePlayingValue)
            ? whilePlayingValue
            : DEFAULT_SETTINGS.whilePlaying,
        javaPath,
        extraJvmArgs: sanitizeSettingText(pick('extraJvmArgs'), '', 2000),
        accentColor: ALLOWED_ACCENTS.includes(accentValue) ? accentValue : '',
        uiScale: ALLOWED_UI_SCALES.includes(uiScaleValue)
            ? uiScaleValue
            : DEFAULT_SETTINGS.uiScale,
        reduceAnimations: booleanValue('reduceAnimations'),
        language: ALLOWED_LANGUAGES.includes(languageValue)
            ? languageValue
            : DEFAULT_SETTINGS.language,
        windowWidth,
        windowHeight,
        server,
        extraGameArgs: sanitizeSettingText(pick('extraGameArgs'), '', 2000),
        verboseLogging: booleanValue('verboseLogging')
    };
}

async function loadLauncherSettings() {
    try {
        const data = await fs.readFile(getSettingsPath(), 'utf8');
        const saved = JSON.parse(data);
        launcherSettings = normalizeLauncherSettings(saved, DEFAULT_SETTINGS);
    } catch {
        launcherSettings = { ...DEFAULT_SETTINGS };
    }

    await fs.mkdir(launcherSettings.gameDirectory, { recursive: true });
    return launcherSettings;
}

async function saveLauncherSettingsToDisk() {
    await fs.mkdir(path.dirname(getSettingsPath()), { recursive: true });

    await fs.writeFile(
        getSettingsPath(),
        JSON.stringify(launcherSettings, null, 2),
        'utf8'
    );
}

function getGameDirectory() {
    return launcherSettings.gameDirectory;
}

function getResolution(value) {
    const parsed = parseResolutionValue(value);
    const resolution = parsed
        ? `${parsed.width}x${parsed.height}`
        : launcherSettings.resolution;

    const [width, height] = resolution.split('x').map(Number);
    return { width, height };
}

function getRam(value) {
    const ram = Number(value);

    if (!Number.isFinite(ram)) return launcherSettings.ram;

    return Math.min(16, Math.max(2, Math.round(ram)));
}

function getFullscreen(value) {
    return typeof value === 'boolean' ? value : launcherSettings.fullscreen;
}

// ========================================
// MINECRAFT CONFIGURATION
// ========================================

const MANIFEST_URL =
    'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

// ========================================
// MODRINTH API
// ========================================

const MODRINTH_API_BASE = 'https://api.modrinth.com/v2';

const MODRINTH_ALLOWED_HOSTS = new Set([
    'api.modrinth.com',
    'cdn.modrinth.com'
]);

const MODRINTH_PROJECT_TYPES = new Set([
    'mod',
    'modpack',
    'resourcepack',
    'datapack',
    'shader'
]);

function normalizeModrinthProjectType(projectType) {
    const normalized = String(projectType ?? '').trim().toLowerCase();

    if (
        normalized === 'shader' ||
        normalized === 'shaders' ||
        normalized === 'shaderpack' ||
        normalized === 'shaderpacks'
    ) {
        return 'shader';
    }

    return normalized;
}

function validateModrinthProjectType(projectType) {
    const normalized = normalizeModrinthProjectType(projectType);

    if (!MODRINTH_PROJECT_TYPES.has(normalized)) {
        throw new Error('Invalid Modrinth content type.');
    }

    return normalized;
}

function validateModrinthIdentifier(value, label = 'project') {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{2,64}$/.test(value)) {
        throw new Error(`Invalid Modrinth ${label} ID.`);
    }

    return value;
}

function validateModrinthUrl(value) {
    const parsed = new URL(value);

    if (parsed.protocol !== 'https:' || !MODRINTH_ALLOWED_HOSTS.has(parsed.hostname)) {
        throw new Error('Untrusted Modrinth URL.');
    }

    return parsed;
}

async function modrinthFetchJson(url) {
    const parsed = validateModrinthUrl(url);

    const response = await fetch(parsed, {
        headers: {
            'User-Agent': 'KaiLauncher/1.0 (Modrinth integration)'
        },
        signal: AbortSignal.timeout(20000)
    });

    if (!response.ok) {
        if (response.status === 404) {
            throw new Error('Modrinth project or version was not found.');
        }

        if (response.status === 429) {
            throw new Error('Modrinth rate limit reached. Please try again shortly.');
        }

        throw new Error(`Modrinth request failed (${response.status}).`);
    }

    validateModrinthUrl(response.url);
    return response.json();
}

function getModrinthDownloadDirectory() {
    return path.join(getGameDirectory(), 'kai-downloads', 'modrinth');
}

const ICON_CACHE_DIR = path.join(app.getPath('userData'), 'kai-icons');

// Downloads a Modrinth modpack icon to the local icons cache and returns the
// local file path. Best-effort: any failure returns null and is logged, never
// thrown, so a missing icon never blocks a modpack download.
async function saveModpackIconLocally(iconUrl, projectId = null) {
    if (!iconUrl) return null;

    try {
        await fs.mkdir(ICON_CACHE_DIR, { recursive: true });

        let ext = '.png';
        try {
            const pathname = new URL(iconUrl).pathname;
            const match = pathname.match(/\.([a-zA-Z0-9]+)(?:[?#].*)?$/);
            if (match) ext = `.${match[1]}`;
        } catch { /* keep .png */ }

        const safeName = String(projectId || '')
            .replace(/[^A-Za-z0-9._-]/g, '_')
            .slice(0, 64);

        // No project id available (e.g. .mrpack imports): derive a stable,
        // collision-free name from the URL hash so two modpacks never share a file.
        const cacheName = safeName || `icon_${crypto.createHash('sha1').update(iconUrl).digest('hex').slice(0, 16)}`;
        const destination = path.join(ICON_CACHE_DIR, `${cacheName}${ext}`);

        const response = await fetch(iconUrl, {
            headers: {
                'User-Agent': 'KaiLauncher/1.0 (Modrinth icon cache)'
            },
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok || !response.body) return null;

        const chunks = [];
        for await (const chunk of response.body) {
            chunks.push(Buffer.from(chunk));
        }
        const data = Buffer.concat(chunks);

        await fs.writeFile(destination, data);
        return destination;
    } catch (error) {
        console.warn('[Modrinth] Could not cache modpack icon locally:', error.message);
        return null;
    }
}

// Downloads a Modrinth icon and returns it as a base64 data URL so the
// renderer can display it without file:// or network access. Returns null on
// any failure (never throws).
async function fetchModpackIconDataUrl(iconUrl) {
    if (!iconUrl) return null;

    try {
        const valid = validateModrinthUrl(iconUrl);
        const response = await fetch(valid, {
            headers: { 'User-Agent': 'KaiLauncher/1.0 (Modrinth icon data URL)' },
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) return null;

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        if (!buffer.length || buffer.length > 6 * 1024 * 1024) return null;

        let mime = (response.headers.get('content-type') || '').split(';')[0].trim();

        if (!mime.startsWith('image/')) {
            const pathname = valid.pathname.toLowerCase();
            if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) mime = 'image/jpeg';
            else if (pathname.endsWith('.webp')) mime = 'image/webp';
            else mime = 'image/png';
        }

        return `data:${mime};base64,${buffer.toString('base64')}`;
    } catch (error) {
        console.warn('[Modrinth] Could not build icon data URL:', error.message);
        return null;
    }
}

// Normalises a stored `iconPath` value so it always resolves to a file inside
// ICON_CACHE_DIR. Accepts either:
//   - an absolute path inside ICON_CACHE_DIR
//   - a plain filename (no separators) which is resolved inside ICON_CACHE_DIR
// Returns the absolute resolved path, or null if invalid / outside the cache.
function resolveIconCachePath(iconPath) {
    if (typeof iconPath !== 'string') return null;

    const trimmed = iconPath.trim();
    if (!trimmed) return null;

    // Plain filename (no path separator and not a Windows drive path).
    if (!/[\\/]/.test(trimmed) && !/^[a-zA-Z]:/.test(trimmed)) {
        const candidate = path.resolve(ICON_CACHE_DIR, trimmed);
        if (!candidate.startsWith(ICON_CACHE_DIR + path.sep)) return null;
        return candidate;
    }

    // Absolute / relative path: must resolve inside ICON_CACHE_DIR.
    const resolved = path.resolve(trimmed);
    if (!resolved.startsWith(ICON_CACHE_DIR + path.sep)) return null;
    return resolved;
}

// Fetches a Modrinth project's icon_url using its project_id. Returns null on failure.
async function fetchModrinthProjectIconUrl(projectId) {
    try {
        const validId = validateModrinthIdentifier(projectId, 'project');
        const project = await modrinthFetchJson(
            `${MODRINTH_API_BASE}/project/${encodeURIComponent(validId)}`
        );

        if (project && typeof project.icon_url === 'string' && project.icon_url.trim()) {
            return validateModrinthUrl(project.icon_url.trim()).toString();
        }
    } catch (error) {
        console.warn('[Modrinth] Could not fetch project icon_url:', error.message);
    }

    return null;
}

// Modrinth-downloaded mod icon cache + jar icon extraction for the Mods modal.
const modIconService = createModIconService({
    iconDir: ICON_CACHE_DIR,
    metadataFile: path.join(ICON_CACHE_DIR, 'mod-icons.json'),
    validateIconUrl: validateModrinthUrl,
    fetchProject: projectId => modrinthFetchJson(
        `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}`
    ),
    userAgent: 'KaiLauncher/1.0 (mod icon cache)'
});

// ========================================
// PROFILE ICON OVERLAY (iconData / iconUrl)
// ========================================
// The profile manager may whitelist fields, which would drop iconData. This
// small overlay file guarantees icons survive a round-trip: it is merged into
// every profiles:load / profiles:get response and written whenever a profile
// is created or updated with icon fields.

const PROFILE_ICON_OVERLAY_PATH = path.join(app.getPath('userData'), 'profile-icons.json');
let profileIconOverlay = null;

async function loadProfileIconOverlay() {
    if (profileIconOverlay) return profileIconOverlay;
    try {
        const raw = await fs.readFile(PROFILE_ICON_OVERLAY_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        profileIconOverlay = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        profileIconOverlay = {};
    }
    return profileIconOverlay;
}

async function saveProfileIconOverlay() {
    try {
        await fs.mkdir(path.dirname(PROFILE_ICON_OVERLAY_PATH), { recursive: true });
        await fs.writeFile(
            PROFILE_ICON_OVERLAY_PATH,
            JSON.stringify(profileIconOverlay || {}, null, 2),
            'utf8'
        );
    } catch (error) {
        console.warn('[Profiles] Could not save icon overlay:', error.message);
    }
}

async function setProfileIconOverlay(profileId, patch = {}) {
    if (!profileId) return;
    const overlay = await loadProfileIconOverlay();
    const existing = overlay[profileId] || {};
    const next = { ...existing };
    if (patch.iconData) next.iconData = patch.iconData;
    if (patch.iconUrl) next.iconUrl = patch.iconUrl;
    if (patch.iconPath) next.iconPath = patch.iconPath;
    if (patch.modrinthProjectId) next.modrinthProjectId = patch.modrinthProjectId;
    overlay[profileId] = next;
    await saveProfileIconOverlay();
}

async function removeProfileIconOverlay(profileId) {
    if (!profileId) return;
    const overlay = await loadProfileIconOverlay();
    if (!Object.prototype.hasOwnProperty.call(overlay, profileId)) return;
    delete overlay[profileId];
    await saveProfileIconOverlay();
}

function normalizeLoaderKey(value) {
    const loader = String(value || 'vanilla').trim().toLowerCase();
    if (loader === 'neoforged') return 'neoforge';
    if (loader === 'mrpack') return 'modpack';
    return loader || 'vanilla';
}

// A "modpack profile" is one that was actually imported from a modpack (or
// explicitly linked to a Modrinth project + instance). A plain Fabric/Forge/
// Quilt/NeoForge/OptiFine/LabyMod profile is a loader profile and must always
// use the built-in official loader icon.
function isTrueModpackProfile(profile) {
    if (!profile || typeof profile !== 'object') return false;

    const loader = normalizeLoaderKey(profile.loader);
    const source = String(profile.source || '').trim().toLowerCase();
    const instanceId = String(profile.instance || profile.instanceId || '').trim();

    return loader === 'modpack' ||
        source === 'modrinth' ||
        source === 'mrpack' ||
        instanceId.startsWith('mp-');
}

function isBuiltinLoaderIconPath(value) {
    return typeof value === 'string' &&
        /^(?:\.\/)?assets\/loaders\/[A-Za-z0-9 ._()+-]+$/.test(value.trim());
}

function isVanillaOnlyProfile(profile) {
    return !isTrueModpackProfile(profile);
}

async function cleanupLoaderProfileIcons() {
    let profiles;
    try {
        const loaded = await profileManager.loadProfiles();
        profiles = Array.isArray(loaded)
            ? loaded
            : (Array.isArray(loaded?.profiles) ? loaded.profiles : []);
    } catch (error) {
        console.warn('[Profiles] Could not load profiles for icon cleanup:', error.message);
        return [];
    }

    const overlay = await loadProfileIconOverlay();
    let overlayChanged = false;

    for (const profile of profiles) {
        if (!profile || typeof profile !== 'object') continue;
        if (isTrueModpackProfile(profile)) continue;

        const patch = {};
        for (const key of ['iconData', 'iconUrl', 'iconPath', 'modrinthProjectId']) {
            if (profile[key]) {
                patch[key] = null;
                profile[key] = null;
            }
        }

        if (profile.icon && !isBuiltinLoaderIconPath(profile.icon)) {
            patch.icon = '';
            profile.icon = '';
        }

        if (Object.keys(patch).length > 0) {
            try {
                await profileManager.updateProfile(profile.id, patch);
            } catch (error) {
                console.warn(`[Profiles] Could not clean icon fields for "${profile.name}":`, error.message);
            }
        }

        if (profile.id && Object.prototype.hasOwnProperty.call(overlay, profile.id)) {
            delete overlay[profile.id];
            overlayChanged = true;
        }
    }

    // Remove overlay entries that point to profiles that no longer exist.
    const knownIds = new Set(profiles.map(profile => profile?.id).filter(Boolean));
    for (const id of Object.keys(overlay)) {
        if (!knownIds.has(id)) {
            delete overlay[id];
            overlayChanged = true;
        }
    }

    if (overlayChanged) {
        await saveProfileIconOverlay();
    }

    return profiles;
}

async function mergeProfileIconOverlay(profiles) {
    const overlay = await loadProfileIconOverlay();
    if (!Array.isArray(profiles)) return profiles;
    return profiles.map(profile => {
        if (!profile || typeof profile !== 'object') return profile;
        // Loader profiles always use built-in icons; never merge remote icons.
        if (!isTrueModpackProfile(profile)) {
            if (profile.icon && !isBuiltinLoaderIconPath(profile.icon)) {
                return { ...profile, icon: '' };
            }
            return profile;
        }
        const extra = overlay[profile.id];
        if (!extra) return profile;
        return {
            ...profile,
            iconData: profile.iconData || extra.iconData || null,
            iconUrl: profile.iconUrl || extra.iconUrl || null,
            iconPath: profile.iconPath || extra.iconPath || null,
            modrinthProjectId: profile.modrinthProjectId || extra.modrinthProjectId || null
        };
    });
}

// ========================================
// MODPACK ICON BACKFILL (profiles:load)
// ========================================
// Only resolve icons for real modpack profiles with an explicit Modrinth
// project id (or explicit icon URL). Never fuzzy-search by profile name: that
// used to attach random Modrinth project icons to loader profiles.

async function backfillProfileIconFromModrinth(profile) {
    try {
        if (!profile || typeof profile !== 'object') return null;
        if (profile.iconData) return null;
        if (!isTrueModpackProfile(profile)) return null;
        if (!profile.modrinthProjectId && !profile.iconUrl) return null;

        let iconUrl = null;
        const resolvedProjectId = profile.modrinthProjectId || null;

        if (typeof profile.iconUrl === 'string' && profile.iconUrl.trim()) {
            try {
                iconUrl = validateModrinthUrl(profile.iconUrl.trim()).toString();
            } catch {
                iconUrl = null;
            }
        }

        if (!iconUrl && resolvedProjectId) {
            iconUrl = await fetchModrinthProjectIconUrl(resolvedProjectId);
        }

        if (!iconUrl) return null;

        const iconData = await fetchModpackIconDataUrl(iconUrl);
        const iconPath = await saveModpackIconLocally(iconUrl, resolvedProjectId || null);

        const updates = { iconUrl };
        if (iconData) updates.iconData = iconData;
        if (iconPath) updates.iconPath = iconPath;
        if (resolvedProjectId) updates.modrinthProjectId = resolvedProjectId;

        if (profile.id && typeof profileManager.updateProfile === 'function') {
            try {
                await profileManager.updateProfile(profile.id, { ...updates });
            } catch (updateError) {
                console.warn(
                    `[Profiles] Icon backfill update failed for "${profile.name}":`,
                    updateError.message
                );
            }
        }

        if (profile.id) {
            await setProfileIconOverlay(profile.id, updates);
        }

        Object.assign(profile, updates);
        return updates;
    } catch (error) {
        console.warn('[Profiles] Modrinth icon backfill failed:', error.message);
        return null;
    }
}

function safeProfilePath(baseDir, relativePath) {
    const normalized = String(relativePath).replace(/\\/g, '/');

    if (
        normalized.startsWith('/') ||
        /^[a-zA-Z]:/.test(normalized) ||
        normalized.split('/').includes('..')
    ) {
        throw new Error('Unsafe profile file path.');
    }

    const resolved = path.resolve(baseDir, normalized);
    const root = path.resolve(baseDir) + path.sep;

    if (!resolved.startsWith(root)) {
        throw new Error('Profile path is outside the instance folder.');
    }

    return resolved;
}

const ALLOWED_HOSTS = new Set([
    'piston-meta.mojang.com',
    'piston-data.mojang.com',
    'launcher.mojang.com',
    'libraries.minecraft.net',
    'resources.download.minecraft.net'
]);

function validateVersionId(versionId) {
    if (typeof versionId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(versionId)) {
        throw new Error('Invalid Minecraft version.');
    }
}

function validateOfficialUrl(value) {
    const parsed = new URL(value);

    if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
        throw new Error('Untrusted download URL.');
    }

    return parsed;
}

async function readVersionMetadata(gameDirectory, versionId) {
    validateVersionId(versionId);

    const jsonPath = path.join(
        gameDirectory,
        'versions',
        versionId,
        `${versionId}.json`
    );

    const metadata = JSON.parse(await fs.readFile(jsonPath, 'utf8'));

    if (metadata.id !== versionId) {
        throw new Error('Version metadata ID mismatch.');
    }

    return metadata;
}

// ========================================
// SETTINGS IPC
// ========================================

ipcMain.handle('settings:get', async () => {
    try {
        return {
            success: true,
            ...launcherSettings,
            appVersion: app.getVersion(),
            defaults: { ...DEFAULT_SETTINGS }
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('profile:create', async (event, options = {}) => {
    try {
        return await createProfileWithInstall(options, (percent, status) => {
            const targetVersion = options?.mcVersion || options?.minecraftVersion || options?.gameVersion || '';
            sendProgress(event, 'minecraft:install-progress', targetVersion, percent, status);
        });
    } catch (error) {
        console.error('[Profiles] Create failed:', error);

        return {
            success: false,
            error: error.message
        };
    }
});

ipcMain.handle('profiles:get', async (_event, id) => {
    try {
        const profile = await profileManager.getProfile(id);
        if (!profile) {
            return { success: true, profile: null };
        }

        // Loader profiles never use cached Modrinth icons.
        if (!isTrueModpackProfile(profile)) {
            for (const key of ['iconData', 'iconUrl', 'iconPath', 'modrinthProjectId']) {
                profile[key] = null;
            }
        }

        const [mergedProfile] = await mergeProfileIconOverlay([profile]);

        return {
            success: true,
            profile: mergedProfile || profile
        };
    } catch (error) {
        return {
            success: false,
            error: error.message
        };
    }
});

ipcMain.handle('profiles:update', async (_event, id, updates = {}) => {
    try {
        if (!updates || typeof updates !== 'object') {
            throw new Error('Invalid profile updates.');
        }

        const currentProfile = await profileManager.getProfile(id);
        if (!currentProfile) {
            throw new Error('Profile not found.');
        }

        const touchingIconField = ['iconData', 'iconUrl', 'iconPath', 'modrinthProjectId']
            .some(key => updates[key] !== undefined);

        const candidate = {
            ...currentProfile,
            ...updates,
            instance: updates.instance !== undefined ? updates.instance : currentProfile.instance
        };
        const isModpack = isTrueModpackProfile(candidate);

        if (touchingIconField && !isModpack) {
            // Loader/vanilla profiles always use built-in icons. Ignore any
            // attempt (including old fuzzy-backfill code) to attach remote
            // Modrinth icons and clear existing stale fields.
            delete updates.iconUrl;
            delete updates.iconPath;
            delete updates.iconData;
            delete updates.modrinthProjectId;
        }

        // Only accept genuine Modrinth CDN icon URLs so a bad value can never
        // be cached into the profile data.
        if (updates.iconUrl !== undefined) {
            if (typeof updates.iconUrl === 'string' && updates.iconUrl.trim()) {
                try {
                    updates.iconUrl = validateModrinthUrl(updates.iconUrl.trim()).toString();
                } catch {
                    delete updates.iconUrl;
                }
            } else {
                updates.iconUrl = null;
            }
        }

        if (isModpack && updates.iconUrl === undefined && updates.modrinthProjectId) {
            const fetchedUrl = await fetchModrinthProjectIconUrl(updates.modrinthProjectId);
            if (fetchedUrl) updates.iconUrl = fetchedUrl;
        }

        // Validate iconData
        if (updates.iconData !== undefined) {
            if (typeof updates.iconData === 'string' && /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(updates.iconData) && updates.iconData.length < 6 * 1024 * 1024) {
                // keep
            } else {
                updates.iconData = null;
            }
        }

        if (isModpack && updates.iconData === undefined && updates.iconUrl) {
            try {
                const dataUrl = await fetchModpackIconDataUrl(updates.iconUrl);
                if (dataUrl) updates.iconData = dataUrl;
            } catch (iconError) {
                console.warn('[Profiles] Could not fetch icon data on update:', iconError.message);
            }
        }

        // If only an iconUrl was supplied (e.g. by the renderer backfill) cache
        // it locally right now and attach the resulting iconPath.
        if (isModpack && updates.iconUrl && updates.iconPath === undefined) {
            try {
                const cached = await saveModpackIconLocally(
                    updates.iconUrl,
                    updates.modrinthProjectId || null
                );
                if (cached) updates.iconPath = cached;
            } catch (cacheError) {
                console.warn('[Profiles] Could not cache iconUrl on update:', cacheError.message);
            }
        }

        const updateResult = await profileManager.updateProfile(id, updates);

        if (isModpack && touchingIconField) {
            await setProfileIconOverlay(id, {
                iconData: updates.iconData,
                iconUrl: updates.iconUrl,
                iconPath: updates.iconPath,
                modrinthProjectId: updates.modrinthProjectId
            });
        } else if (!isModpack) {
            await removeProfileIconOverlay(id);
        }

        return updateResult;
    } catch (error) {
        console.error('[Profiles] Update failed:', error);

        return {
            success: false,
            error: error.message
        };
    }
});

ipcMain.handle('profiles:delete', async (_event, id) => {
    try {
        return await profileManager.deleteProfile(id);
    } catch (error) {
        console.error('[Profiles] Delete failed:', error);

        return {
            success: false,
            error: error.message
        };
    }
});

// ========================================
// GAME CLOSE / TERMINATE PROCESS
// ========================================

ipcMain.handle('minecraft:close', async (_event, versionId) => {
    try {
        if (versionId) {
            validateVersionId(versionId);
        }
        return await stopMinecraft(versionId);
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// START APP
// ========================================

// Only one launcher window at a time; a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on('second-instance', () => {
        const [win] = BrowserWindow.getAllWindows();

        if (!win) return;
        if (win.isMinimized()) win.restore();
        win.focus();
    });
}

app.whenReady().then(async () => {
    app.setAppUserModelId('com.kailauncher.app');

    await loadLauncherSettings();

    // One-time copy-only repair for legacy/global Modrinth files and loader targets.
    try {
        await profileMigration.run();
    } catch (error) {
        console.warn('[KaiLauncher] Profile migration could not complete at startup:', error.message);
    }

    // Remove stale/random Modrinth icon fields cached onto loader profiles.
    try {
        await cleanupLoaderProfileIcons();
    } catch (error) {
        console.warn('[KaiLauncher] Profile icon cleanup failed:', error.message);
    }

    const savedActiveUuid = await loadSavedActiveAccountUuid();

    // Restore saved accounts without delaying window creation. A slow or
    // expired token refresh must never keep the launcher window hidden.
    savedAccountRestorePromise = restoreSavedAccountsInBackground(savedActiveUuid);

    async function createWindow() {
    if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        return mainWindow;
    }

    mainWindow = new BrowserWindow({
        width: 1200,
        height: 750,
        minWidth: 900,
        minHeight: 600,
        title: 'KaiLauncher',
        backgroundColor: '#16181c',
        autoHideMenuBar: true,
        frame: false,
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
        }
    });

    const win = mainWindow;
    win.removeMenu();

    win.on('closed', () => {
        if (mainWindow === win) mainWindow = null;
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
        try {
            if (new URL(url).protocol === 'https:') shell.openExternal(url);
        } catch { /* ignore */ }
        return { action: 'deny' };
    });

    win.webContents.on('will-navigate', event => event.preventDefault());
    // Register the packaged update check before loading so did-finish-load
    // always gates checkForUpdates() until renderer listeners are installed.
    if (app.isPackaged) setupAutoUpdater(win);
    //win.webContents.openDevTools({ mode: 'detach' });
    await win.loadFile(path.join(__dirname, 'index.html'));

    if (!win.isDestroyed()) {
        try {
            const zoomFactor = Number(launcherSettings.uiScale) / 100;
            if (Number.isFinite(zoomFactor) && zoomFactor >= 0.5 && zoomFactor <= 2) {
                win.webContents.setZoomFactor(zoomFactor);
            }
        } catch { /* ignore zoom errors */ }

        if (launcherSettings.startMaximized) {
            try { win.maximize(); } catch { /* ignore maximize errors */ }
        }

        win.show();
        win.focus();
    }

    return win;
}
    createWindow();
    startDiscordPresence();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
}).catch(error => {
    console.error('KaiLauncher startup failed:', error);
});

// Clear Discord Activity when KaiLauncher exits.
app.on('before-quit', () => {
    stopDiscordPresence({ final: true });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

// ========================================
// CREATE GAME INSTALL (all 7 loaders)
// ========================================

const CREATE_GAME_LOADER_MAP = {
    vanilla: 'vanilla',
    forge: 'forge',
    fabric: 'fabric',
    quilt: 'quilt',
    neoforge: 'neoforge',
    neoforged: 'neoforge',
    optifine: 'optifine',
    labymod: 'labymod'
};

ipcMain.handle('create-game:install', async (event, options = {}) => {
    try {
        if (!options || typeof options !== 'object') {
            throw new Error('Invalid create-game options.');
        }

        const rawMcVersion = String(options.mcVersion || options.minecraftVersion || '').trim();
        validateVersionId(rawMcVersion);

        const rawLoader = String(options.loader || 'vanilla').toLowerCase();
        const loader = CREATE_GAME_LOADER_MAP[rawLoader];
        if (!loader) {
            throw new Error(`Unsupported mod loader: ${rawLoader}`);
        }

        const onProgress = (percent, status) => {
            sendProgress(event, 'minecraft:install-progress', rawMcVersion, percent, status);
        };

        const result = await installAnyLoader({
            loader,
            gameVersion: rawMcVersion,
            loaderVersion: options.loaderVersion || options.loader_version || null,
            onProgress
        });

        if (!result?.success) {
            throw new Error(result?.error || 'Installation failed.');
        }

        const installedVersionId = result.id || result.versionId || rawMcVersion;
        if (loader !== 'vanilla' && (!installedVersionId || installedVersionId === rawMcVersion)) {
            throw new Error(`${loader} installation did not produce a launchable version.`);
        }

        return {
            success: true,
            versionId: installedVersionId,
            minecraftVersion: rawMcVersion,
            loader,
            loaderVersion: result.loaderVersion || options.loaderVersion || null,
            ...(result.alreadyInstalled ? { alreadyInstalled: true } : {})
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// APPENDED HANDLERS & HELPERS
// ========================================

const { autoUpdater } = require('electron-updater');
const { registerModrinthEnhancements } = require('./src/modrinth/modrinthEnhancements');

function sendToAll(channel, payload) {
    try {
        for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                win.webContents.send(channel, payload);
            }
        }
    } catch { /* ignore */ }
}

function broadcastGameStatus(status = {}) {
    const payload = {
        state: status.state || 'idle',
        isGameRunning: Boolean(status.isGameRunning),
        launching: Boolean(status.launching),
        versionId: status.versionId || null,
        profileId: status.profileId || null,
        instanceId: status.instanceId || null,
        pid: status.pid || null,
        ...(status.error ? { error: status.error } : {}),
        ...(status.code !== undefined ? { code: status.code } : {}),
        ...(status.signal !== undefined ? { signal: status.signal } : {}),
        timestamp: Date.now()
    };

    sendToAll('minecraft:status', payload);
    return payload;
}

function sendProgress(event, channel, version, percent, status, extra = null) {
    try {
        if (!event?.sender || event.sender.isDestroyed()) return;
        const value = Math.max(0, Math.min(100, Number(percent) || 0));
        const payload = {
            version,
            percent: value,
            status: status || ''
        };
        if (extra && typeof extra === 'object') {
            Object.assign(payload, extra);
        }
        event.sender.send(channel, payload);
    } catch { /* ignore */ }
}

function inferLoader(versionId, metadata) {
    const kai = metadata?.kaiLoader;
    if (kai && typeof kai === 'object' && kai.loader) {
        return normalizeLoaderKey(kai.loader);
    }
    if (typeof kai === 'string' && kai.trim()) {
        return normalizeLoaderKey(kai);
    }

    const id = String(versionId || '');
    const mainClass = String(metadata?.mainClass || '');
    const libraries = Array.isArray(metadata?.libraries) ? metadata.libraries : [];
    const libraryNames = libraries
        .map(library => String(library?.name || '').toLowerCase())
        .filter(Boolean);

    if (/labymod/i.test(id) || /labymod/i.test(mainClass) || libraryNames.some(name => name.includes('labymod'))) {
        return 'labymod';
    }
    if (
        /optifine/i.test(id) ||
        /optifine/i.test(mainClass) ||
        libraryNames.some(name => name.startsWith('optifine:')) ||
        (mainClass === 'net.minecraft.launchwrapper.Launch' && libraryNames.some(name => name.includes('launchwrapper-of')))
    ) {
        return 'optifine';
    }
    if (/^fabric-loader-/i.test(id)) return 'fabric';
    if (/^quilt-loader-/i.test(id)) return 'quilt';
    if (/^neoforge-/i.test(id) || /-neoforge-/i.test(id)) return 'neoforge';
    if (/-forge-/i.test(id)) return 'forge';
    return 'vanilla';
}

async function getInstanceDirectory(instanceId) {
    if (!instanceId) return getGameDirectory();

    const value = String(instanceId).trim();

    if (
        !/^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.test(value)
    ) {
        throw new Error('Invalid instance ID.');
    }

    const instancesRoot = path.resolve(app.getPath('userData'), 'instances');
    const resolved = path.resolve(instancesRoot, value);

    if (!resolved.startsWith(instancesRoot + path.sep)) {
        throw new Error('Invalid instance path.');
    }

    await fs.mkdir(resolved, { recursive: true });
    return resolved;
}

async function prepareKConfigForLaunch(versionId, instanceId) {
    if (!String(versionId || '').includes('1.21.11')) return { success: true, installed: false };

    try {
        const instanceDirectory = await getInstanceDirectory(instanceId);
        const modsDirectory = path.join(instanceDirectory, 'mods');
        await fs.mkdir(modsDirectory, { recursive: true });

        const bundledJar = app.isPackaged
            ? path.join(process.resourcesPath, 'kaiclient', 'KConfig-1.21.11.jar')
            : path.join(__dirname, 'resources', 'kaiclient', 'KConfig-1.21.11.jar');

        await fs.access(bundledJar);
        await fs.copyFile(bundledJar, path.join(modsDirectory, 'KConfig.jar'));

        const configDirectory = path.join(instanceDirectory, 'config', 'kconfig');
        await fs.mkdir(configDirectory, { recursive: true });

        return { success: true, installed: true, instanceDirectory };
    } catch (error) {
        throw new Error(`KConfig preparation failed: ${error.message}`);
    }
}

function getSafeChildPath(baseDir, fileName) {
    if (typeof fileName !== 'string' || !fileName.trim()) {
        throw new Error('Invalid file name.');
    }
    const trimmed = fileName.trim();
    if (
        trimmed !== path.basename(trimmed) ||
        trimmed.includes('..') ||
        /[\\/]/.test(trimmed) ||
        /^[a-zA-Z]:/.test(trimmed)
    ) {
        throw new Error('Invalid file name.');
    }
    const root = path.resolve(baseDir);
    const resolved = path.resolve(root, trimmed);
    if (!resolved.startsWith(root + path.sep)) {
        throw new Error('Invalid file path.');
    }
    return resolved;
}

async function findInstalledLoaderVersion(gameDirectory, { loader, gameVersion = '' }) {
    const normalizedLoader = normalizeLoaderKey(loader);
    const versionsDir = path.join(gameDirectory, 'versions');

    let entries = [];
    try {
        entries = await fs.readdir(versionsDir, { withFileTypes: true });
    } catch {
        return null;
    }

    const matches = [];

    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const id = entry.name;
        if (!/^[A-Za-z0-9._-]+$/.test(id)) continue;

        try {
            const metadata = await readVersionMetadata(gameDirectory, id);
            const detected = inferLoader(id, metadata);
            if (detected !== normalizedLoader) continue;

            const detectedGameVersion = metadata.kaiLoader?.gameVersion
                || metadata.inheritsFrom
                || (String(id).match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] || '');
            const inheritedGameVersion = metadata.inheritsFrom || '';

            if (
                gameVersion &&
                detectedGameVersion !== gameVersion &&
                inheritedGameVersion !== gameVersion &&
                !String(id).includes(gameVersion)
            ) {
                continue;
            }

            const stats = await fs.stat(path.join(versionsDir, id)).catch(() => null);
            matches.push({
                id,
                gameVersion: detectedGameVersion || gameVersion,
                mtimeMs: stats?.mtimeMs || 0,
                exact: detectedGameVersion === gameVersion
            });
        } catch {
            // Skip invalid/incomplete version folders.
        }
    }

    matches.sort((a, b) => {
        if (a.exact !== b.exact) return a.exact ? -1 : 1;
        if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
        return b.id.localeCompare(a.id);
    });

    return matches[0]?.id || null;
}

async function installAnyLoader({
    loader = 'vanilla',
    gameVersion,
    loaderVersion = null,
    onProgress = () => {}
} = {}) {
    const normalized = normalizeLoaderKey(loader);
    const version = String(gameVersion || '').trim();
    validateVersionId(version);

    const gameDirectory = getGameDirectory();
    const report = (percent, status) => {
        try { onProgress(percent, status); } catch { /* ignore */ }
    };

    if (normalized === 'vanilla') {
        const result = await installMinecraftVersion(version, gameDirectory, progress => {
            report(progress?.percent, progress?.status);
        });
        if (!result?.success) {
            throw new Error(result?.error || `Could not install Minecraft ${version}.`);
        }
        return {
            ...result,
            success: true,
            id: result.version || version
        };
    }

    if (normalized === 'fabric' || normalized === 'quilt') {
        const result = await installLoader({
            loader: normalized,
            gameVersion: version,
            loaderVersion,
            gameDirectory,
            installVanilla: (ver, cb) => installMinecraftVersion(ver, gameDirectory, cb),
            onProgress: report
        });
        return { ...result, success: true, id: result.id };
    }

    if (normalized === 'forge' || normalized === 'neoforge') {
        const result = await installForgeLike({
            loader: normalized,
            gameVersion: version,
            loaderVersion,
            gameDirectory,
            installVanilla: (ver, cb) => installMinecraftVersion(ver, gameDirectory, cb),
            detectJava: (ver, dir) => detectJava(ver, dir),
            onProgress: report
        });
        return { ...result, success: true, id: result.id };
    }

    if (normalized === 'optifine') {
        const result = await installOptiFine({
            gameVersion: version,
            loaderVersion,
            gameDirectory,
            installVanilla: (ver, cb) => installMinecraftVersion(ver, gameDirectory, cb),
            detectJava: (ver, dir) => detectJava(ver, dir),
            onProgress: report
        });
        return { ...result, success: true, id: result.id };
    }

    if (normalized === 'labymod') {
        // LabyMod does not publish a simple headless patcher API. If a LabyMod
        // version is already installed by the official installer we can use
        // it directly; otherwise return a clear error instead of silently
        // creating a profile that points at vanilla.
        const existing = await findInstalledLoaderVersion(gameDirectory, {
            loader: 'labymod',
            gameVersion: version
        });

        if (existing) {
            return {
                success: true,
                id: existing,
                loader: 'labymod',
                loaderVersion,
                gameVersion: version,
                alreadyInstalled: true
            };
        }

        throw new Error(
            'LabyMod cannot be installed automatically. Install LabyMod with the official LabyMod installer, then relaunch KaiLauncher.'
        );
    }

    throw new Error(`Unsupported mod loader: ${loader}`);
}

// MAIN -> RENDERER UPDATE EVENTS
// Kept separate from the legacy `updater:status` channel so the existing
// Settings/toast code keeps working unchanged.
function sendUpdate(channel, payload) {
    sendToAll(channel, payload);
}

let autoUpdaterInitialized = false;
let updaterLogQueue = Promise.resolve();

function logUpdaterEvent(eventName, details = '') {
    const detailText = details ? ` ${String(details).replace(/[\r\n]+/g, ' ').slice(0, 3000)}` : '';
    const line = `[${new Date().toISOString()}] ${eventName}${detailText}\n`;
    updaterLogQueue = updaterLogQueue.catch(() => {}).then(async () => {
        const logPath = path.join(app.getPath('userData'), 'auto-updater.log');
        await fs.mkdir(path.dirname(logPath), { recursive: true });
        await fs.appendFile(logPath, line, 'utf8');
    }).catch(error => {
        console.error('[Updater] Could not write auto-updater.log:', error);
    });
    return updaterLogQueue;
}

function setupAutoUpdater(startupWindow = mainWindow) {
    if (autoUpdaterInitialized) return;

    if (!app.isPackaged) {
        console.log('[Updater] Development mode: real GitHub checks are disabled; UI test helper is available.');
        return;
    }

    autoUpdaterInitialized = true;
    autoUpdater.autoDownload = false;       // show the prompt first, download only after "Update Now"
    autoUpdater.autoInstallOnAppQuit = true; // install the downloaded update on the next quit

    autoUpdater.on('checking-for-update', () => {
        void logUpdaterEvent('checking-for-update');
        console.log('[Updater] Checking for updates...');
        sendToAll('updater:status', { state: 'checking' });
    });

    autoUpdater.on('update-available', info => {
        const version = info?.version || null;
        void logUpdaterEvent('update-available', version || 'version unavailable');
        sendUpdate('update:available', { version });
        sendToAll('updater:status', { state: 'available', version });
    });

    autoUpdater.on('update-not-available', info => {
        const version = info?.version || app.getVersion();
        void logUpdaterEvent('update-not-available', version);
        console.log(`[Updater] Already up to date (${version}).`);
        sendToAll('updater:status', { state: 'not-available', version });
    });

    autoUpdater.on('download-progress', progress => {
        const payload = {
            percent: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
            bytesPerSecond: Number(progress?.bytesPerSecond) || 0,
            transferred: Number(progress?.transferred) || 0,
            total: Number(progress?.total) || 0
        };
        sendUpdate('update:progress', payload);
        sendToAll('updater:status', { state: 'downloading', percent: payload.percent });
    });

    autoUpdater.on('update-downloaded', info => {
        const version = info?.version || null;
        void logUpdaterEvent('update-downloaded', version || 'version unavailable');
        sendUpdate('update:downloaded', { version });
        sendToAll('updater:status', { state: 'downloaded', version });
    });

    autoUpdater.on('error', error => {
        const message = error?.message || String(error);
        void logUpdaterEvent('error', message);
        console.warn('[Updater] Error:', message);
        sendUpdate('update:error', { message });
        sendToAll('updater:status', { state: 'error', error: message });
    });

    const webContents = startupWindow && !startupWindow.isDestroyed()
        ? startupWindow.webContents
        : null;
    if (!webContents || webContents.isDestroyed()) {
        void logUpdaterEvent('startup-check-not-scheduled', 'main window webContents is unavailable');
        console.error('[Updater] Packaged startup check was not scheduled: main window is unavailable.');
        return;
    }

    // This listener is installed before loadFile(); checkForUpdates runs only
    // after renderer scripts and their update-popup listeners have loaded.
    webContents.once('did-finish-load', () => {
        void logUpdaterEvent('startup-check-started');
        autoUpdater.checkForUpdates().catch(error => {
            const message = error?.message || String(error);
            void logUpdaterEvent('startup-check-rejected', message);
            console.warn('[Updater] Startup check failed:', message);
            sendUpdate('update:error', { message });
            sendToAll('updater:status', { state: 'error', error: message });
        });
    });
}

// RENDERER -> MAIN UPDATE ACTIONS
ipcMain.handle('update:start-download', async () => {
    try {
        if (!app.isPackaged) {
            return { success: false, error: 'Updates are only available in packaged builds.' };
        }
        await autoUpdater.downloadUpdate();
        return { success: true };
    } catch (error) {
        const message = error?.message || String(error);
        sendUpdate('update:error', { message });
        return { success: false, error: message };
    }
});

ipcMain.handle('update:install', async () => {
    try {
        if (!app.isPackaged) {
            return { success: false, error: 'Updates are only available in packaged builds.' };
        }
        // quitAndInstall() is intentionally called without `isSilent` so the
        // NSIS installer can complete and the relaunch happens normally.
        autoUpdater.quitAndInstall();
        return { success: true };
    } catch (error) {
        const message = error?.message || String(error);
        console.warn('[Updater] Install failed:', message);
        return { success: false, error: message };
    }
});

// Lets preload decide whether to expose the test helper. One-time sync probe
// at window setup; the normal update flow is unaffected.
ipcMain.on('update:is-dev', event => {
    event.returnValue = !app.isPackaged;
});

// Dev-only hook used by preload's window.__testUpdateUI(version).
ipcMain.on('update:test-ui', (_event, version) => {
    if (app.isPackaged) return;

    const safeVersion = typeof version === 'string' && /^[A-Za-z0-9._-]{1,32}$/.test(version.trim())
        ? version.trim()
        : '1.0.3';

    sendUpdate('update:available', { version: safeVersion });
    console.log(`[Updater] Dev test: showing update UI for v${safeVersion}.`);
});

ipcMain.on('update:test-download', () => {
    if (app.isPackaged) return;

    let percent = 0;
    const timer = setInterval(() => {
        percent = Math.min(100, percent + 8 + Math.round(Math.random() * 12));
        sendUpdate('update:progress', {
            percent,
            bytesPerSecond: 3_500_000 + Math.round(Math.random() * 1_500_000),
            transferred: Math.round(48_000_000 * percent / 100),
            total: 48_000_000
        });

        if (percent >= 100) {
            clearInterval(timer);
            sendUpdate('update:downloaded', { version: '1.0.3' });
        }
    }, 180);
});

// ========================================
// SKIN IPC (extra texture helpers; base handlers registered below)
// ========================================

registerSkinHandlers(() => minecraftSession);

ipcMain.handle('skin:get-texture-data', async (_event, url) => {
    try {
        const dataUrl = await getTextureDataUrl(url);
        return { success: true, dataUrl };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('skin:get-public-skin', async (_event, uuid) => {
    try {
        const result = await getPublicSkin(uuid);
        if (result && typeof result === 'object' && 'success' in result) {
            return result;
        }
        return { success: true, ...(result && typeof result === 'object' ? result : {}) };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// SETTINGS IPC (save / choose directory)
// ========================================

ipcMain.handle('settings:save', async (_event, settings = {}) => {
    try {
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
            throw new Error('Invalid launcher settings.');
        }

        const incoming = {};
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
            if (settings[key] !== undefined) incoming[key] = settings[key];
        }

        if (incoming.gameDirectory !== undefined) {
            if (typeof incoming.gameDirectory !== 'string' || !incoming.gameDirectory.trim()) {
                throw new Error('Please choose a game directory.');
            }
            const candidate = incoming.gameDirectory.trim();
            if (candidate.includes('\0')) throw new Error('Invalid game directory.');
            incoming.gameDirectory = path.resolve(candidate);
        }

        if (incoming.server !== undefined) {
            if (typeof incoming.server !== 'string') {
                throw new Error('Invalid default server address.');
            }
            const trimmed = incoming.server.trim();
            if (trimmed && !SERVER_ADDRESS_PATTERN.test(trimmed)) {
                throw new Error('Invalid default server address. Use host or host:port.');
            }
            incoming.server = trimmed;
        }

        if (incoming.javaPath !== undefined) {
            if (typeof incoming.javaPath !== 'string') {
                throw new Error('Invalid Java path.');
            }
            const trimmed = incoming.javaPath.trim();
            if (trimmed) {
                if (trimmed.includes('\0')) throw new Error('Invalid Java path.');
                if (!path.isAbsolute(trimmed)) {
                    throw new Error('Java path must be an absolute path to a Java executable.');
                }
                incoming.javaPath = path.resolve(trimmed);
            } else {
                incoming.javaPath = '';
            }
        }

        for (const key of ['extraJvmArgs', 'extraGameArgs']) {
            if (incoming[key] !== undefined) {
                if (typeof incoming[key] !== 'string' || incoming[key].includes('\0')) {
                    throw new Error(`Invalid ${key === 'extraJvmArgs' ? 'JVM' : 'game'} arguments.`);
                }
            }
        }

        if (
            incoming.resolution !== undefined &&
            incoming.windowWidth === undefined &&
            incoming.windowHeight === undefined
        ) {
            const parsed = parseResolutionValue(incoming.resolution);
            if (!parsed) throw new Error('Invalid game resolution.');
            incoming.windowWidth = parsed.width;
            incoming.windowHeight = parsed.height;
        } else if (incoming.windowWidth !== undefined || incoming.windowHeight !== undefined) {
            if (
                incoming.windowWidth !== undefined &&
                !Number.isFinite(Number(incoming.windowWidth))
            ) {
                throw new Error('Window width must be a number.');
            }
            if (
                incoming.windowHeight !== undefined &&
                !Number.isFinite(Number(incoming.windowHeight))
            ) {
                throw new Error('Window height must be a number.');
            }
            if (incoming.windowWidth === undefined) incoming.windowWidth = launcherSettings.windowWidth;
            if (incoming.windowHeight === undefined) incoming.windowHeight = launcherSettings.windowHeight;
        }

        if (incoming.whilePlaying !== undefined) {
            const value = String(incoming.whilePlaying).toLowerCase();
            if (!ALLOWED_WHILE_PLAYING.includes(value)) {
                throw new Error('Invalid While Playing option.');
            }
            incoming.whilePlaying = value;
        }

        if (incoming.accentColor !== undefined) {
            const value = String(incoming.accentColor).toLowerCase();
            if (!ALLOWED_ACCENTS.includes(value)) {
                throw new Error('Invalid accent color.');
            }
            incoming.accentColor = value;
        }

        if (incoming.uiScale !== undefined) {
            const value = String(incoming.uiScale);
            if (!ALLOWED_UI_SCALES.includes(value)) {
                throw new Error('Invalid interface scale.');
            }
            incoming.uiScale = value;
        }

        if (incoming.ram !== undefined && !Number.isFinite(Number(incoming.ram))) {
            throw new Error('RAM must be between 2 GB and 16 GB.');
        }

        const previous = launcherSettings;
        const candidate = { ...launcherSettings, ...incoming };
        const next = normalizeLauncherSettings(candidate, launcherSettings);

        launcherSettings = next;
        try {
            await fs.mkdir(launcherSettings.gameDirectory, { recursive: true });
            await saveLauncherSettingsToDisk();
        } catch (error) {
            launcherSettings = previous;
            throw error;
        }

        if (next.discordRpc !== previous.discordRpc) {
            try {
                setDiscordPresenceEnabled(next.discordRpc);
            } catch (error) {
                console.warn('[KaiLauncher] Could not update Discord RPC state:', error.message);
            }
        }

        if (next.verboseLogging) {
            console.log('[KaiLauncher] Settings saved.');
        }

        return { success: true, settings: { ...launcherSettings } };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('settings:choose-game-directory', async () => {
    try {
        const result = await dialog.showOpenDialog({
            title: 'Choose Minecraft Game Directory',
            properties: ['openDirectory', 'createDirectory']
        });

        if (result.canceled || !result.filePaths?.length) {
            return { success: true, canceled: true };
        }

        const chosen = path.resolve(result.filePaths[0]);
        launcherSettings.gameDirectory = chosen;
        await fs.mkdir(chosen, { recursive: true });
        await saveLauncherSettingsToDisk();

        return { success: true, canceled: false, gameDirectory: chosen };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// SETTINGS HELPERS (Java / cache / zoom)
// ========================================

const SETTINGS_CACHE_DIRECTORY_NAMES = [
    'Cache',
    'Code Cache',
    'GPUCache',
    'DawnCache',
    'ShaderCache',
    'GrShaderCache',
    'GraphiteDawnCache'
];

function getSettingsCacheDirectories() {
    const userData = app.getPath('userData');
    const directories = [
        ICON_CACHE_DIR,
        ...SETTINGS_CACHE_DIRECTORY_NAMES.map(name => path.join(userData, name))
    ];
    return Array.from(new Set(directories));
}

async function getDirectorySizeBytes(directory) {
    let total = 0;

    let entries;
    try {
        entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
        return 0;
    }

    for (const entry of entries) {
        const fullPath = path.join(directory, entry.name);

        if (entry.isSymbolicLink()) continue;

        if (entry.isDirectory()) {
            total += await getDirectorySizeBytes(fullPath);
        } else if (entry.isFile()) {
            try {
                const stats = await fs.stat(fullPath);
                total += Number(stats.size) || 0;
            } catch { /* ignore locked or vanished files */ }
        }
    }

    return total;
}

function formatCacheBytes(bytes) {
    const value = Number(bytes) || 0;

    if (value < 1024) return `${value} B`;

    const units = ['KB', 'MB', 'GB', 'TB'];
    let size = value / 1024;
    let unitIndex = 0;

    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024;
        unitIndex += 1;
    }

    return `${size >= 100 ? size.toFixed(0) : size >= 10 ? size.toFixed(1) : size.toFixed(2)} ${units[unitIndex]}`;
}

async function getLauncherCacheInfo() {
    const directories = [];
    let bytes = 0;

    for (const directory of getSettingsCacheDirectories()) {
        const size = await getDirectorySizeBytes(directory);
        bytes += size;
        directories.push({ path: directory, bytes: size });
    }

    return { bytes, formatted: formatCacheBytes(bytes), directories };
}

async function resolveJavaForVersion(versionId, gameDirectory) {
    const customJavaPath = launcherSettings.javaPath;

    if (!customJavaPath) {
        return detectJava(versionId, gameDirectory);
    }

    try {
        const stats = await fs.stat(customJavaPath);
        if (!stats.isFile()) {
            throw new Error('The configured path is not a file.');
        }

        const javaInfo = await getJavaVersion(customJavaPath);

        let requiredVersion = null;
        try {
            const metadata = await getVersionMetadata(versionId, gameDirectory);
            requiredVersion = getRequiredJavaVersion(versionId, metadata);
        } catch {
            requiredVersion = null;
        }

        const compatible = requiredVersion == null || javaInfo.majorVersion >= requiredVersion;

        return {
            success: true,
            installed: true,
            compatible,
            javaPath: customJavaPath,
            javaVersion: javaInfo.version,
            majorVersion: javaInfo.majorVersion,
            requiredVersion: requiredVersion ?? undefined,
            source: 'Custom Java',
            custom: true,
            message: compatible
                ? 'Custom Java runtime detected and compatible.'
                : `Custom Java ${javaInfo.majorVersion} is older than the required Java ${requiredVersion}.`,
            error: compatible
                ? undefined
                : `Configured Java (${customJavaPath}) is Java ${javaInfo.majorVersion}, but Minecraft ${versionId} requires Java ${requiredVersion}.`
        };
    } catch (error) {
        return {
            success: false,
            installed: false,
            compatible: false,
            javaPath: customJavaPath,
            source: 'Custom Java',
            custom: true,
            error: `Configured Java executable is invalid (${customJavaPath}): ${error.message}`
        };
    }
}

ipcMain.handle('settings:choose-java', async () => {
    try {
        let defaultPath;
        if (launcherSettings.javaPath) {
            defaultPath = launcherSettings.javaPath;
        } else {
            try { defaultPath = (await findJavaExecutable()) || undefined; } catch { defaultPath = undefined; }
        }

        const filters = process.platform === 'win32'
            ? [
                { name: 'Java executable', extensions: ['exe'] },
                { name: 'All files', extensions: ['*'] }
            ]
            : undefined;

        const result = await dialog.showOpenDialog({
            title: 'Choose Java Executable',
            defaultPath,
            properties: ['openFile'],
            filters
        });

        if (result.canceled || !result.filePaths?.length) {
            return { success: true, canceled: true };
        }

        const chosen = path.resolve(result.filePaths[0]);
        const javaInfo = await getJavaVersion(chosen);

        launcherSettings.javaPath = chosen;
        await saveLauncherSettingsToDisk();

        return {
            success: true,
            canceled: false,
            javaPath: chosen,
            javaVersion: javaInfo.version,
            majorVersion: javaInfo.majorVersion,
            settings: { ...launcherSettings }
        };
    } catch (error) {
        return {
            success: false,
            error: `Selected file is not a valid Java executable: ${error.message}`
        };
    }
});

ipcMain.handle('settings:validate-java', async (_event, javaPath) => {
    try {
        if (typeof javaPath !== 'string' || !javaPath.trim()) {
            throw new Error('Java path is empty.');
        }

        const candidate = javaPath.trim();
        if (candidate.includes('\0') || !path.isAbsolute(candidate)) {
            throw new Error('Java path must be an absolute path to a Java executable.');
        }

        const resolved = path.resolve(candidate);
        const javaInfo = await getJavaVersion(resolved);

        return {
            success: true,
            valid: true,
            javaPath: resolved,
            javaVersion: javaInfo.version,
            majorVersion: javaInfo.majorVersion
        };
    } catch (error) {
        return { success: false, valid: false, error: error.message };
    }
});

ipcMain.handle('settings:detect-system-java', async () => {
    try {
        if (launcherSettings.javaPath) {
            const info = await getJavaVersion(launcherSettings.javaPath);
            return {
                success: true,
                installed: true,
                compatible: true,
                custom: true,
                source: 'Custom Java',
                javaPath: launcherSettings.javaPath,
                javaVersion: info.version,
                majorVersion: info.majorVersion,
                message: 'Custom Java runtime detected.'
            };
        }

        const systemJavaPath = await findJavaExecutable();
        if (!systemJavaPath) {
            return {
                success: false,
                installed: false,
                compatible: false,
                source: null,
                javaPath: null,
                error: 'No Java executable was found in PATH or JAVA_HOME. Choose a Java executable manually.'
            };
        }

        const info = await getJavaVersion(systemJavaPath);
        return {
            success: true,
            installed: true,
            compatible: true,
            source: 'System Java',
            javaPath: systemJavaPath,
            javaVersion: info.version,
            majorVersion: info.majorVersion,
            message: 'System Java detected.'
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('settings:get-cache-size', async () => {
    try {
        const info = await getLauncherCacheInfo();
        return { success: true, ...info, size: info.bytes };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('settings:clear-cache', async () => {
    try {
        const before = await getLauncherCacheInfo();
        let clearedBytes = 0;
        const errors = [];

        for (const directory of getSettingsCacheDirectories()) {
            const size = await getDirectorySizeBytes(directory);
            try {
                await fs.rm(directory, { recursive: true, force: true, maxRetries: 0 });
                clearedBytes += size;
            } catch (error) {
                errors.push(`${path.basename(directory)}: ${error.message}`);
            }
        }

        try {
            await session.defaultSession.clearCache();
        } catch (error) {
            errors.push(`Session cache: ${error.message}`);
        }

        const after = await getLauncherCacheInfo();
        const freedBytes = Math.max(clearedBytes, Math.max(0, before.bytes - after.bytes));

        return {
            success: true,
            cleared: true,
            freedBytes,
            clearedBytes: freedBytes,
            bytes: after.bytes,
            size: after.bytes,
            formatted: after.formatted,
            freedFormatted: formatCacheBytes(freedBytes),
            directories: after.directories,
            errors: errors.length ? errors : undefined
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('settings:set-ui-scale', async (event, scale) => {
    try {
        const value = String(scale);
        if (!ALLOWED_UI_SCALES.includes(value)) {
            throw new Error('Invalid interface scale.');
        }

        const win = getWindowForEvent(event) || mainWindow;
        if (win && !win.isDestroyed()) {
            win.webContents.setZoomFactor(Number(value) / 100);
        }

        return { success: true, uiScale: value };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// WINDOW / APP IPC
// ========================================

function getWindowForEvent(event) {
    return BrowserWindow.fromWebContents(event.sender);
}

function applyWhilePlayingBehavior() {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    if (launcherSettings.whilePlaying === 'minimize') {
        if (!mainWindow.isMinimized()) {
            minimizedForGame = true;
            mainWindow.minimize();
        }
    } else if (launcherSettings.whilePlaying === 'close') {
        mainWindow.close();
    }
}

function restoreAfterWhilePlaying() {
    if (!minimizedForGame) return;
    minimizedForGame = false;

    if (!mainWindow || mainWindow.isDestroyed()) return;

    try {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
    } catch { /* ignore restore errors */ }
}

ipcMain.handle('window:minimize', async event => {
    try {
        const win = getWindowForEvent(event);
        if (win) win.minimize();
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('window:maximize', async event => {
    try {
        const win = getWindowForEvent(event);
        if (win) {
            if (win.isMaximized()) win.unmaximize();
            else win.maximize();
        }
        return { success: true, maximized: Boolean(win?.isMaximized()) };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('window:close', async event => {
    try {
        const win = getWindowForEvent(event);
        if (win) win.close();
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('app:open-game-folder', async () => {
    try {
        const gameDirectory = getGameDirectory();
        await fs.mkdir(gameDirectory, { recursive: true });
        const error = await shell.openPath(gameDirectory);
        if (error) throw new Error(error);
        return { success: true, path: gameDirectory };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('app:open-logs-folder', async () => {
    try {
        const logsDirectory = path.join(getGameDirectory(), 'logs');
        await fs.mkdir(logsDirectory, { recursive: true });
        const error = await shell.openPath(logsDirectory);
        if (error) throw new Error(error);
        return { success: true, path: logsDirectory };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('app:toggle-devtools', async event => {
    try {
        const win = getWindowForEvent(event) || mainWindow;
        if (!win || win.isDestroyed()) {
            throw new Error('Launcher window is not available.');
        }

        if (win.webContents.isDevToolsOpened()) {
            win.webContents.closeDevTools();
            return { success: true, open: false };
        }

        win.webContents.openDevTools({ mode: 'detach' });
        return { success: true, open: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('app:open-feedback', async () => {
    try {
        await shell.openExternal('https://kailauncher-fb.kaizynx106-cc6.workers.dev');
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('app:open-help', async () => {
    try {
        await shell.openExternal('https://kailauncher-help.kaizynx106-cc6.workers.dev/');
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// PROFILE LOAD / CREATE (profiles:*)
// ========================================

async function versionJsonExists(gameDirectory, versionId) {
    if (typeof versionId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(versionId)) return false;
    try {
        await fs.access(path.join(gameDirectory, 'versions', versionId, `${versionId}.json`));
        return true;
    } catch {
        return false;
    }
}

async function resolveProfileLaunchVersion(profile) {
    const gameDirectory = getGameDirectory();
    const loader = normalizeLoaderKey(profile?.loader);
    const baseVersion = String(
        profile?.minecraftVersion || profile?.gameVersion || profile?.version || ''
    ).trim();

    const explicitCandidates = [profile?.versionId, profile?.version]
        .map(value => (typeof value === 'string' ? value.trim() : ''))
        .filter(Boolean);

    for (const candidate of explicitCandidates) {
        if (loader !== 'vanilla' && candidate === baseVersion) continue;
        if (await versionJsonExists(gameDirectory, candidate)) return candidate;
    }

    if (loader !== 'vanilla') {
        const installed = await findInstalledLoaderVersion(gameDirectory, {
            loader,
            gameVersion: baseVersion
        });
        if (installed) return installed;
        // Preserve the intended loader ID while it is missing; never rewrite a
        // modded profile to the base vanilla version during profile sync.
        return explicitCandidates.find(candidate => candidate !== baseVersion) ||
            explicitCandidates[0] || baseVersion;
    }

    for (const candidate of explicitCandidates) {
        if (await versionJsonExists(gameDirectory, candidate)) return candidate;
    }

    if (baseVersion && await versionJsonExists(gameDirectory, baseVersion)) {
        return baseVersion;
    }

    return explicitCandidates[0] || baseVersion;
}

async function isLoaderVersionLaunchable(gameDirectory, versionId, loader) {
    if (!(await versionJsonExists(gameDirectory, versionId))) return false;
    try {
        const metadata = await readVersionMetadata(gameDirectory, versionId);
        if (inferLoader(versionId, metadata) !== loader) return false;
        const mergedMetadata = await readMergedVersionMetadata(gameDirectory, versionId);
        if (typeof mergedMetadata.mainClass !== 'string' || !mergedMetadata.mainClass.trim()) return false;
        await generateClasspath(gameDirectory, versionId);
        return true;
    } catch (error) {
        console.warn(`[Minecraft] Loader metadata ${versionId} is incomplete:`, error.message);
        return false;
    }
}

async function resolveLaunchVersion(options = {}) {
    const gameDirectory = getGameDirectory();
    const requestedVersionId = String(options.versionId || options.id || '').trim();
    let profile = null;

    if (options.profileId && typeof profileManager.getProfile === 'function') {
        try { profile = await profileManager.getProfile(options.profileId); } catch { /* local-only profile */ }
    }

    let loader = normalizeLoaderKey(options.loader || profile?.loader || 'vanilla');
    let baseVersion = String(
        options.minecraftVersion || options.gameVersion || profile?.minecraftVersion || profile?.gameVersion || ''
    ).trim();

    if (!baseVersion && requestedVersionId && await versionJsonExists(gameDirectory, requestedVersionId)) {
        try {
            const metadata = await readVersionMetadata(gameDirectory, requestedVersionId);
            baseVersion = String(metadata.kaiLoader?.gameVersion || metadata.inheritsFrom || requestedVersionId).trim();
            if (loader === 'vanilla') loader = inferLoader(requestedVersionId, metadata);
        } catch { /* handled below with the best available version */ }
    }

    if (!baseVersion) baseVersion = requestedVersionId;
    validateVersionId(baseVersion);

    const persistLaunchVersion = async resolvedId => {
        if (profile?.id && profile.versionId !== resolvedId) {
            await profileManager.updateProfile(profile.id, { versionId: resolvedId }).catch(error => {
                console.warn(`[Profiles] Could not persist repaired versionId for ${profile.name || profile.id}:`, error.message);
            });
            profile.versionId = resolvedId;
        }
        return resolvedId;
    };

    if (loader === 'modpack') {
        if (requestedVersionId && await versionJsonExists(gameDirectory, requestedVersionId)) {
            const metadata = await readVersionMetadata(gameDirectory, requestedVersionId);
            const detectedLoader = inferLoader(requestedVersionId, metadata);
            if (detectedLoader !== 'vanilla') {
                loader = detectedLoader;
                if (await isLoaderVersionLaunchable(gameDirectory, requestedVersionId, loader)) {
                    return persistLaunchVersion(requestedVersionId);
                }
            }
        }
        if (loader === 'modpack') loader = normalizeLoaderKey(options.packLoader || profile?.packLoader || 'vanilla');
    }

    if (loader === 'vanilla') {
        if (requestedVersionId && await versionJsonExists(gameDirectory, requestedVersionId)) return requestedVersionId;
        return baseVersion;
    }

    if (requestedVersionId && requestedVersionId !== baseVersion &&
        await isLoaderVersionLaunchable(gameDirectory, requestedVersionId, loader)) {
        return persistLaunchVersion(requestedVersionId);
    }

    const installed = await findInstalledLoaderVersion(gameDirectory, { loader, gameVersion: baseVersion });
    if (installed && await isLoaderVersionLaunchable(gameDirectory, installed, loader)) {
        return persistLaunchVersion(installed);
    }

    console.log(`[Minecraft] ${loader} metadata for Minecraft ${baseVersion} is missing; installing before launch.`);
    const installResult = await installAnyLoader({
        loader,
        gameVersion: baseVersion,
        loaderVersion: options.loaderVersion || profile?.loaderVersion || null
    });

    const installedVersionId = String(installResult?.id || installResult?.versionId || '').trim();
    if (!installResult?.success || !installedVersionId || installedVersionId === baseVersion) {
        throw new Error(installResult?.error || `${loader} installation failed; refusing to launch vanilla Minecraft.`);
    }
    if (!(await versionJsonExists(gameDirectory, installedVersionId))) {
        throw new Error(`${loader} installation reported ${installedVersionId}, but its version JSON is missing.`);
    }

    const installedMetadata = await readVersionMetadata(gameDirectory, installedVersionId);
    if (inferLoader(installedVersionId, installedMetadata) !== loader) {
        throw new Error(`${loader} installation did not produce matching loader metadata (${installedVersionId}).`);
    }
    if (!(await isLoaderVersionLaunchable(gameDirectory, installedVersionId, loader))) {
        throw new Error(`${loader} metadata or required libraries are incomplete for ${installedVersionId}.`);
    }

    return persistLaunchVersion(installedVersionId);
}

async function synchronizeProfileVersions(profiles) {
    for (const profile of profiles) {
        if (!profile || typeof profile !== 'object') continue;
        try {
            const resolved = await resolveProfileLaunchVersion(profile);
            if (!resolved || profile.versionId === resolved) continue;

            profile.versionId = resolved;
            if (profile.id && typeof profileManager.updateProfile === 'function') {
                await profileManager.updateProfile(profile.id, { versionId: resolved }).catch(error => {
                    console.warn(`[Profiles] Could not persist versionId for "${profile.name}":`, error.message);
                });
            }
        } catch (error) {
            console.warn(`[Profiles] Could not resolve launch version for "${profile.name}":`, error.message);
        }
    }
    return profiles;
}

async function prepareProfileIconOptions(opts) {
    const loader = normalizeLoaderKey(opts.loader || 'vanilla');
    const source = String(opts.source || '').trim().toLowerCase();
    const instanceId = String(opts.instance || opts.instanceId || '').trim();
    const isModpack = loader === 'modpack' ||
        source === 'modrinth' ||
        source === 'mrpack' ||
        instanceId.startsWith('mp-');

    if (!isModpack) {
        // Loader profiles ALWAYS use the built-in official loader icon. Drop
        // any stale/random Modrinth icon data before it reaches profiles.json.
        delete opts.iconData;
        delete opts.iconUrl;
        delete opts.iconPath;
        delete opts.modrinthProjectId;
        if (opts.icon && !isBuiltinLoaderIconPath(opts.icon)) {
            opts.icon = '';
        }
        return opts;
    }

    // Validate / resolve iconUrl
    if (typeof opts.iconUrl === 'string' && opts.iconUrl.trim()) {
        try {
            opts.iconUrl = validateModrinthUrl(opts.iconUrl.trim()).toString();
        } catch {
            delete opts.iconUrl;
        }
    } else {
        delete opts.iconUrl;
    }

    if (!opts.iconUrl && opts.modrinthProjectId) {
        const fetchedUrl = await fetchModrinthProjectIconUrl(opts.modrinthProjectId);
        if (fetchedUrl) opts.iconUrl = fetchedUrl;
    }

    // Validate iconPath
    if (typeof opts.iconPath === 'string' && opts.iconPath.trim()) {
        const resolved = resolveIconCachePath(opts.iconPath.trim());
        if (resolved) opts.iconPath = resolved;
        else delete opts.iconPath;
    } else {
        delete opts.iconPath;
    }

    if (!opts.iconPath && opts.iconUrl) {
        try {
            const cached = await saveModpackIconLocally(
                opts.iconUrl,
                opts.modrinthProjectId || null
            );
            if (cached) opts.iconPath = cached;
        } catch (cacheError) {
            console.warn('[Profiles] Could not cache iconUrl on create:', cacheError.message);
        }
    }

    // Validate iconData
    if (
        typeof opts.iconData === 'string' &&
        /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(opts.iconData) &&
        opts.iconData.length < 6 * 1024 * 1024
    ) {
        // keep
    } else {
        delete opts.iconData;
    }

    if (!opts.iconData && opts.iconUrl) {
        try {
            const dataUrl = await fetchModpackIconDataUrl(opts.iconUrl);
            if (dataUrl) opts.iconData = dataUrl;
        } catch (iconError) {
            console.warn('[Profiles] Could not fetch icon data on create:', iconError.message);
        }
    }

    return opts;
}

async function createProfileWithInstall(options = {}, onProgress = () => {}) {
    if (!options || typeof options !== 'object') {
        throw new Error('Invalid profile options.');
    }

    const opts = { ...options };
    const loader = normalizeLoaderKey(opts.loader || 'vanilla');
    opts.loader = loader;

    const baseVersion = String(
        opts.minecraftVersion || opts.gameVersion || opts.versionId || opts.version || ''
    ).trim();
    validateVersionId(baseVersion);

    const gameDirectory = getGameDirectory();
    const requestedVersionId = String(opts.versionId || opts.version || '').trim();
    let launchVersionId = requestedVersionId;

    if (loader !== 'vanilla') {
        let resolved = null;

        if (launchVersionId && launchVersionId !== baseVersion && await versionJsonExists(gameDirectory, launchVersionId)) {
            resolved = launchVersionId;
        }

        if (!resolved) {
            resolved = await findInstalledLoaderVersion(gameDirectory, {
                loader,
                gameVersion: baseVersion
            });
        }

        if (!resolved) {
            const installResult = await installAnyLoader({
                loader,
                gameVersion: baseVersion,
                loaderVersion: opts.loaderVersion || opts.loader_version || null,
                onProgress
            });

            if (!installResult?.success || !installResult.id) {
                throw new Error(installResult?.error || `${loader} installation failed.`);
            }

            resolved = installResult.id;
        }

        launchVersionId = resolved;
    } else {
        if (!(await versionJsonExists(gameDirectory, baseVersion))) {
            const installResult = await installAnyLoader({
                loader: 'vanilla',
                gameVersion: baseVersion,
                onProgress
            });
            if (!installResult?.success) {
                throw new Error(installResult?.error || `Could not install Minecraft ${baseVersion}.`);
            }
        }
        launchVersionId = baseVersion;
    }

    opts.minecraftVersion = baseVersion;
    opts.versionId = launchVersionId;
    delete opts.version;

    await prepareProfileIconOptions(opts);

    const result = await profileManager.createProfile(opts);

    if (result?.success) {
        const targetProfile = result.profile || null;
        const createdId = targetProfile?.id || result.profileId || result.id || null;
        const isModpack = isTrueModpackProfile({
            ...opts,
            instance: opts.instance || opts.instanceId || targetProfile?.instance
        });

        if (targetProfile) {
            const patch = {};
            if (isModpack) {
                if (opts.iconUrl && targetProfile.iconUrl !== opts.iconUrl) patch.iconUrl = opts.iconUrl;
                if (opts.iconPath && targetProfile.iconPath !== opts.iconPath) patch.iconPath = opts.iconPath;
                if (opts.iconData && targetProfile.iconData !== opts.iconData) patch.iconData = opts.iconData;
                if (opts.modrinthProjectId && targetProfile.modrinthProjectId !== opts.modrinthProjectId) {
                    patch.modrinthProjectId = opts.modrinthProjectId;
                }
            }

            if (Object.keys(patch).length) {
                try {
                    await profileManager.updateProfile(targetProfile.id, patch);
                } catch (updateError) {
                    console.warn('[Profiles] Could not persist icon fields on create:', updateError.message);
                }
            }

            if (isModpack) {
                if (opts.iconData) targetProfile.iconData = opts.iconData;
                if (opts.iconUrl) targetProfile.iconUrl = opts.iconUrl;
                if (opts.iconPath) targetProfile.iconPath = opts.iconPath;
                if (opts.modrinthProjectId) targetProfile.modrinthProjectId = opts.modrinthProjectId;
            } else {
                targetProfile.iconData = null;
                targetProfile.iconUrl = null;
                targetProfile.iconPath = null;
                targetProfile.modrinthProjectId = null;
            }
        }

        if (createdId && isModpack) {
            await setProfileIconOverlay(createdId, {
                iconData: opts.iconData,
                iconUrl: opts.iconUrl,
                iconPath: opts.iconPath,
                modrinthProjectId: opts.modrinthProjectId
            });
        }
    }

    return result;
}

ipcMain.handle('profiles:migrate-before-launch', async (_event, options = {}) => {
    try {
        const profileId = typeof options?.profileId === 'string' ? options.profileId : null;
        return await profileMigration.run({ profileId });
    } catch (error) {
        console.error('[ProfileMigration] Pre-launch migration failed:', error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('profiles:load', async () => {
    try {
        await cleanupLoaderProfileIcons();
        const loaded = await profileManager.loadProfiles();
        let profiles = Array.isArray(loaded)
            ? loaded
            : (Array.isArray(loaded?.profiles) ? loaded.profiles : []);

        await synchronizeProfileVersions(profiles);
        profiles = await mergeProfileIconOverlay(profiles);

        // Only real modpack profiles with explicit project data get icon
        // backfill; never fuzzy-search by name (that produced random icons).
        for (const profile of profiles) {
            if (!profile || profile.iconData) continue;
            if (!isTrueModpackProfile(profile)) continue;
            if (!profile.modrinthProjectId && !profile.iconUrl) continue;
            try {
                await backfillProfileIconFromModrinth(profile);
            } catch (error) {
                console.warn('[Profiles] Icon backfill failed:', error.message);
            }
        }

        return { success: true, profiles };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('profiles:create', async (event, options = {}) => {
    try {
        return await createProfileWithInstall(options, (percent, status) => {
            sendProgress(event, 'minecraft:install-progress', options?.mcVersion || options?.minecraftVersion || '', percent, status);
        });
    } catch (error) {
        console.error('[Profiles] Create failed:', error);
        return { success: false, error: error.message };
    }
});

// ========================================
// MINECRAFT VERSIONS / LOADERS
// ========================================

ipcMain.handle('minecraft:get-versions', async () => {
    try {
        const parsed = validateOfficialUrl(MANIFEST_URL);
        const response = await fetch(parsed, {
            headers: { 'User-Agent': 'KaiLauncher/1.0' },
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) {
            throw new Error(`Could not load Minecraft versions (${response.status}).`);
        }

        const data = await response.json();
        const versions = (Array.isArray(data?.versions) ? data.versions : [])
            .filter(item => item && typeof item.id === 'string')
            .map(item => ({
                id: item.id,
                type: item.type || 'release',
                releaseTime: item.releaseTime || null
            }));

        return { success: true, versions };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:get-installed-versions', async () => {
    try {
        const versionsDir = path.join(getGameDirectory(), 'versions');
        let entries = [];
        try {
            entries = await fs.readdir(versionsDir, { withFileTypes: true });
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }

        const versions = [];

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const id = entry.name;
            if (!/^[A-Za-z0-9._-]+$/.test(id)) continue;

            try {
                const metadata = await readVersionMetadata(getGameDirectory(), id);
                const loader = inferLoader(id, metadata);
                versions.push({
                    id,
                    type: metadata.type || 'release',
                    loader,
                    gameVersion: metadata.kaiLoader?.gameVersion
                        || metadata.inheritsFrom
                        || id
                });
            } catch {
                // Skip incomplete or invalid version folders.
            }
        }

        return { success: true, versions };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:scan-installed-versions', async () => {
    try {
        const versionsDir = path.join(getGameDirectory(), 'versions');
        let entries = [];
        try {
            entries = await fs.readdir(versionsDir, { withFileTypes: true });
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }

        const versions = [];

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const id = entry.name;
            if (!/^[A-Za-z0-9._-]+$/.test(id)) continue;

            try {
                const metadata = await readVersionMetadata(getGameDirectory(), id);
                const loader = inferLoader(id, metadata);
                const gameVersion = metadata.kaiLoader?.gameVersion
                    || metadata.inheritsFrom
                    || (loader === 'vanilla' ? id : (String(id).match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] || id));

                versions.push({
                    id,
                    name: metadata.kaiLoader?.gameVersion
                        ? `${loader === 'vanilla' ? 'Minecraft' : loader.charAt(0).toUpperCase() + loader.slice(1)} ${gameVersion}`
                        : (metadata.id || id),
                    loader,
                    type: metadata.type || 'release',
                    gameVersion
                });
            } catch {
                // Skip incomplete folders.
            }
        }

        return { success: true, versions };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:delete-version', async (_event, id) => {
    try {
        const versionId = String(id || '').trim();
        validateVersionId(versionId);

        const versionsRoot = path.resolve(getGameDirectory(), 'versions');
        const target = path.resolve(versionsRoot, versionId);
        if (!target.startsWith(versionsRoot + path.sep)) {
            throw new Error('Invalid version path.');
        }

        await fs.rm(target, { recursive: true, force: true });
        return { success: true, id: versionId };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:download-client', async (event, id) => {
    try {
        const versionId = String(id || '').trim();
        validateVersionId(versionId);

        const result = await installMinecraftVersion(
            versionId,
            getGameDirectory(),
            progress => {
                sendProgress(
                    event,
                    'minecraft:download-progress',
                    versionId,
                    progress?.percent,
                    progress?.status
                );
            }
        );

        if (!result?.success) {
            throw new Error(result?.error || 'Client download failed.');
        }

        return { success: true, ...result };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:install-version', async (event, id) => {
    try {
        const versionId = String(id || '').trim();
        validateVersionId(versionId);

        const result = await installMinecraftVersion(
            versionId,
            getGameDirectory(),
            progress => {
                sendProgress(
                    event,
                    'minecraft:install-progress',
                    versionId,
                    progress?.percent,
                    progress?.status
                );
            }
        );

        if (!result?.success) {
            throw new Error(result?.error || 'Minecraft installation failed.');
        }

        return { success: true, ...result };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('loader:get-versions', async (_event, options = {}) => {
    try {
        if (!options || typeof options !== 'object') {
            throw new Error('Invalid loader options.');
        }

        const rawLoader = String(options.loader || '').trim().toLowerCase();
        if (!rawLoader) throw new Error('Loader is required.');
        const loader = normalizeLoaderKey(rawLoader);
        const gameVersion = String(options.gameVersion || options.mcVersion || options.minecraftVersion || '').trim();
        validateVersionId(gameVersion);

        let versions = [];

        if (loader === 'fabric' || loader === 'quilt') {
            versions = await getLoaderVersions(loader, gameVersion);
        } else if (loader === 'forge' || loader === 'neoforge') {
            versions = await getForgeLikeVersions(loader, gameVersion);
        } else if (loader === 'optifine') {
            versions = await getOptiFineVersions(gameVersion);
        } else if (loader === 'vanilla' || loader === 'labymod') {
            versions = [];
        } else {
            throw new Error(`Unsupported mod loader: ${loader}`);
        }

        return { success: true, versions: Array.isArray(versions) ? versions : [] };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('loader:install', async (event, options = {}) => {
    try {
        if (!options || typeof options !== 'object') {
            throw new Error('Invalid loader options.');
        }

        const loader = String(options.loader || 'vanilla').trim().toLowerCase();
        const gameVersion = String(
            options.gameVersion || options.mcVersion || options.minecraftVersion || ''
        ).trim();
        const loaderVersion = options.loaderVersion || options.version || null;

        validateVersionId(gameVersion);

        const onProgress = (percent, status) => {
            sendProgress(event, 'minecraft:install-progress', gameVersion, percent, status);
        };

        const result = await installAnyLoader({
            loader,
            gameVersion,
            loaderVersion,
            onProgress
        });

        if (!result?.success) {
            throw new Error(result?.error || 'Loader installation failed.');
        }

        return { success: true, ...result };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// MINECRAFT ARGUMENTS / JAVA / LAUNCH
// ========================================

function toArgumentArray(result, keys = []) {
    if (Array.isArray(result)) return result.slice();
    if (typeof result === 'string') return [result];
    if (result && typeof result === 'object') {
        // generateJvmArguments() and generateGameArguments() both return
        // { args: [...] }; check that first so launch never drops -cp/game args.
        if (Array.isArray(result.args)) return result.args.slice();
        for (const key of keys) {
            if (Array.isArray(result[key])) return result[key].slice();
        }
        if (Array.isArray(result.arguments)) return result.arguments.slice();
    }
    return [];
}

function splitLegacyArgumentString(value) {
    if (typeof value !== 'string') return [];
    const result = [];
    let current = '';
    let quote = null;
    let escaped = false;

    for (const char of value) {
        if (escaped) {
            current += char;
            escaped = false;
            continue;
        }
        if (char === '\\' && quote) {
            escaped = true;
            continue;
        }
        if (quote) {
            if (char === quote) quote = null;
            else current += char;
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (/\s/.test(char)) {
            if (current.length > 0) {
                result.push(current);
                current = '';
            }
            continue;
        }
        current += char;
    }

    if (current.length > 0) result.push(current);
    return result;
}

// Merge a parent-first version chain (from getVersionChain) into one metadata
// object for argument generation. classpath.js already walks inheritsFrom for
// libraries, but jvmArguments/gameArguments only receive one metadata object,
// so parent arguments, assetIndex, type and mainClass must be merged here.
function mergeVersionChainMetadata(versionChain) {
    if (!Array.isArray(versionChain) || versionChain.length === 0) {
        throw new Error('Version metadata chain is empty.');
    }

    let merged = {};

    for (const metadata of versionChain) {
        if (!metadata || typeof metadata !== 'object') continue;

        const previousArguments = merged.arguments && typeof merged.arguments === 'object'
            ? merged.arguments
            : {};
        const currentArguments = metadata.arguments && typeof metadata.arguments === 'object'
            ? metadata.arguments
            : {};

        let currentGameArgs = [];
        if (Array.isArray(currentArguments.game)) {
            currentGameArgs = currentArguments.game;
        } else if (Array.isArray(metadata.arguments)) {
            currentGameArgs = metadata.arguments;
        } else if (typeof metadata.minecraftArguments === 'string') {
            currentGameArgs = splitLegacyArgumentString(metadata.minecraftArguments);
        }

        const gameArgs = [
            ...(Array.isArray(previousArguments.game) ? previousArguments.game : []),
            ...(Array.isArray(currentGameArgs) ? currentGameArgs : [])
        ];
        const jvmArgs = [
            ...(Array.isArray(previousArguments.jvm) ? previousArguments.jvm : []),
            ...(Array.isArray(currentArguments.jvm) ? currentArguments.jvm : [])
        ];

        merged = {
            ...merged,
            ...metadata,
            libraries: [
                ...(Array.isArray(merged.libraries) ? merged.libraries : []),
                ...(Array.isArray(metadata.libraries) ? metadata.libraries : [])
            ]
        };

        if (gameArgs.length > 0 || jvmArgs.length > 0) {
            merged.arguments = {
                ...(merged.arguments && typeof merged.arguments === 'object' ? merged.arguments : {}),
                ...(gameArgs.length > 0 ? { game: gameArgs } : {}),
                ...(jvmArgs.length > 0 ? { jvm: jvmArgs } : {})
            };
        }

        if (typeof merged.minecraftArguments === 'string' && Array.isArray(merged.arguments?.game)) {
            delete merged.minecraftArguments;
        }
    }

    return merged;
}

async function readMergedVersionMetadata(gameDirectory, versionId) {
    const chain = await getVersionChain(gameDirectory, versionId);
    return mergeVersionChainMetadata(chain);
}

ipcMain.handle('minecraft:generate-classpath', async (_event, id) => {
    try {
        const versionId = String(id || '').trim();
        validateVersionId(versionId);

        const result = await generateClasspath(getGameDirectory(), versionId);

        if (typeof result === 'string') {
            return { success: true, classpath: result };
        }

        if (result && typeof result === 'object') {
            return { success: true, ...result };
        }

        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:generate-jvm-arguments', async (_event, options = {}) => {
    try {
        const gameDirectory = getGameDirectory();
        const versionId = String(options.versionId || options.id || '').trim();
        validateVersionId(versionId);

        const metadata = options.metadata || await readMergedVersionMetadata(gameDirectory, versionId);
        const cpInfo = await generateClasspath(gameDirectory, versionId);
        const classpath = typeof cpInfo === 'string' ? cpInfo : cpInfo?.classpath;
        const mainClass = options.mainClass || metadata.mainClass || cpInfo?.mainClass;
        const nativesDirectory = options.nativesDirectory
            || path.join(gameDirectory, 'versions', versionId, 'natives');

        const result = generateJvmArguments({
            ram: getRam(options.ram),
            gameDirectory,
            nativesDirectory,
            classpath,
            mainClass,
            metadata,
            versionId,
            features: options.features || {}
        });

        const args = toArgumentArray(result, ['jvmArguments', 'arguments']);

        return {
            success: true,
            arguments: args,
            jvmArguments: args,
            result
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:generate-game-arguments', async (_event, options = {}) => {
    try {
        const gameDirectory = getGameDirectory();
        const versionId = String(options.versionId || options.id || '').trim();
        validateVersionId(versionId);

        const metadata = options.metadata || await readMergedVersionMetadata(gameDirectory, versionId);
        const session = minecraftSession || {};
        const resolution = getResolution(options.resolution);
        const fullscreen = getFullscreen(options.fullscreen);
        const cpInfo = await generateClasspath(gameDirectory, versionId).catch(() => null);
        const classpath = options.classpath || (typeof cpInfo === 'string' ? cpInfo : cpInfo?.classpath) || '';
        const nativesDirectory = options.nativesDirectory
            || path.join(gameDirectory, 'versions', versionId, 'natives');
        const quickPlay = options.quickPlay || {};

        const result = generateGameArguments({
            metadata,
            versionId,
            gameDirectory,
            assetsDirectory: path.join(gameDirectory, 'assets'),
            assetIndex: options.assetIndex || metadata.assetIndex?.id,
            username: options.username || session.username || 'Player',
            uuid: options.uuid || session.uuid || '00000000-0000-0000-0000-000000000000',
            accessToken: options.accessToken || session.accessToken || '0',
            userType: options.userType || 'msa',
            versionType: metadata.type || 'release',
            userProperties: options.userProperties || '{}',
            clientId: options.clientId || '',
            xuid: options.xuid || '',
            resolution,
            quickPlay,
            nativesDirectory,
            libraryDirectory: path.join(gameDirectory, 'libraries'),
            classpath,
            features: options.features || {}
        });

        const args = toArgumentArray(result, ['gameArguments', 'arguments']);

        if (fullscreen && !args.includes('--fullscreen')) {
            args.push('--fullscreen');
        }

        return {
            success: true,
            arguments: args,
            gameArguments: args,
            result
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:detect-java', async (_event, id) => {
    try {
        const versionId = String(id || '').trim();
        validateVersionId(versionId);

        const result = await resolveJavaForVersion(versionId, getGameDirectory());
        const system = getSystemInformation();

        if (result && typeof result === 'object') {
            return { ...result, system };
        }

        return { success: false, error: 'Could not detect Java.', system };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

function getLaunchResolution(width, height, resolution) {
    const hasWidth = width !== undefined && width !== null && width !== '' && Number.isFinite(Number(width));
    const hasHeight = height !== undefined && height !== null && height !== '' && Number.isFinite(Number(height));

    if (hasWidth || hasHeight) {
        const requestedWidth = hasWidth ? Number(width) : launcherSettings.windowWidth;
        const requestedHeight = hasHeight ? Number(height) : launcherSettings.windowHeight;

        return {
            width: clampWindowDimension(requestedWidth, launcherSettings.windowWidth, MINECRAFT_WINDOW_LIMITS.width),
            height: clampWindowDimension(requestedHeight, launcherSettings.windowHeight, MINECRAFT_WINDOW_LIMITS.height)
        };
    }

    return getResolution(resolution);
}

async function prepareMinecraftLaunch({
    versionId,
    instanceId = null,
    ram,
    resolution,
    width,
    height,
    fullscreen,
    username,
    uuid,
    accessToken,
    userType = 'msa',
    server = null
}) {
    const gameDirectory = getGameDirectory();
    validateVersionId(versionId);

    const instanceDirectory = await getInstanceDirectory(instanceId);
    // Merge parent metadata for versions with inheritsFrom (Fabric/Forge/legacy
    // profiles) so parent jvm/game arguments and assetIndex are included.
    const metadata = await readMergedVersionMetadata(gameDirectory, versionId);

    const java = await resolveJavaForVersion(versionId, gameDirectory);
    if (!java?.success || !java.javaPath) {
        throw new Error(java?.error || 'A compatible Java runtime could not be found.');
    }
    if (java.compatible === false) {
        throw new Error(
            java.error ||
            java.message ||
            `Java ${java.javaVersion || ''} is not compatible with Minecraft ${versionId}.`
        );
    }

    await extractNatives(metadata, gameDirectory, versionId);

    const cpInfo = await generateClasspath(gameDirectory, versionId);
    const classpath = typeof cpInfo === 'string' ? cpInfo : cpInfo?.classpath;
    const mainClass = metadata.mainClass || cpInfo?.mainClass;
    if (!classpath || !mainClass) {
        throw new Error('Minecraft classpath or main class is missing.');
    }

    const nativesDirectory = path.join(gameDirectory, 'versions', versionId, 'natives');
    const libraryDirectory = path.join(gameDirectory, 'libraries');
    const finalResolution = getLaunchResolution(width, height, resolution);
    const finalFullscreen = getFullscreen(fullscreen);
    const finalRam = getRam(ram);

    const jvmResult = generateJvmArguments({
        ram: finalRam,
        gameDirectory,
        nativesDirectory,
        classpath,
        mainClass,
        metadata,
        versionId
    });
    const jvmArguments = toArgumentArray(jvmResult, ['jvmArguments', 'arguments']);
    if (jvmArguments.length === 0) {
        throw new Error('Minecraft JVM arguments are empty.');
    }

    if (typeof launcherSettings.extraJvmArgs === 'string' && launcherSettings.extraJvmArgs.trim()) {
        const extraJvmArguments = parseLegacyArguments(launcherSettings.extraJvmArgs);
        if (extraJvmArguments.length) jvmArguments.push(...extraJvmArguments);
    }

    const gameDefinitions = Array.isArray(metadata.arguments?.game)
        ? metadata.arguments.game
        : [];
    const effectiveServer = typeof server === 'string' && server.trim()
        ? server.trim()
        : (launcherSettings.server || '');
    let quickPlay = {};

    if (effectiveServer) {
        const value = effectiveServer;
        if (!SERVER_ADDRESS_PATTERN.test(value)) {
            throw new Error('Invalid server address.');
        }
        quickPlay = { multiplayer: value };
    }

    const gameResult = generateGameArguments({
        metadata,
        versionId,
        // Profile content, the actual --gameDir and process cwd must agree.
        gameDirectory: instanceDirectory,
        assetsDirectory: path.join(gameDirectory, 'assets'),
        assetIndex: metadata.assetIndex?.id,
        username,
        uuid,
        accessToken,
        userType,
        versionType: metadata.type || 'release',
        resolution: finalResolution,
        quickPlay,
        nativesDirectory,
        libraryDirectory,
        classpath
    });
    const gameArguments = toArgumentArray(gameResult, ['gameArguments', 'arguments']);
    if (gameArguments.length === 0) {
        throw new Error('Minecraft game arguments are empty.');
    }

    if (effectiveServer) {
        const value = effectiveServer;
        const [host, port] = value.split(':');
        const supportsQuickPlay = gameDefinitions.includes('--quickPlayMultiplayer');
        const supportsServerFlag = gameDefinitions.includes('--server');

        if (supportsServerFlag && !supportsQuickPlay) {
            if (!gameArguments.includes('--server')) {
                gameArguments.push('--server', host);
            }
            if (port && !gameArguments.includes('--port')) {
                gameArguments.push('--port', port);
            }
        } else if (!gameArguments.includes('--quickPlayMultiplayer')) {
            gameArguments.push('--quickPlayMultiplayer', value);
        }
    }

    if (finalFullscreen && !gameArguments.includes('--fullscreen')) {
        gameArguments.push('--fullscreen');
    }

    if (typeof launcherSettings.extraGameArgs === 'string' && launcherSettings.extraGameArgs.trim()) {
        const extraGameArguments = parseLegacyArguments(launcherSettings.extraGameArgs);
        if (extraGameArguments.length) gameArguments.push(...extraGameArguments);
    }

    if (launcherSettings.verboseLogging) {
        console.log(
            `[KaiLauncher] Prepared launch for ${versionId} using Java ${java.javaVersion || java.majorVersion || ''} (${java.javaPath})`
        );
    }

    return {
        gameDirectory,
        instanceDirectory,
        versionId,
        loader: inferLoader(versionId, metadata),
        metadata,
        javaPath: java.javaPath,
        classpath,
        mainClass,
        nativesDirectory,
        jvmArguments,
        gameArguments,
        ram: finalRam,
        resolution: finalResolution,
        fullscreen: finalFullscreen
    };
}

ipcMain.handle('minecraft:test-launch', async (_event, options = {}) => {
    let exitNotified = false;
    try {
        const versionId = String(options.versionId || options.id || '').trim();
        const prepared = await prepareMinecraftLaunch({
            versionId,
            instanceId: options.instanceId || null,
            ram: options.ram,
            resolution: options.resolution,
            width: options.windowWidth ?? options.width,
            height: options.windowHeight ?? options.height,
            fullscreen: options.fullscreen,
            username: 'KaiTest',
            uuid: '00000000-0000-0000-0000-000000000000',
            accessToken: 'LOCAL_TEST_ONLY',
            userType: 'legacy',
            server: options.server || options.quickPlayMultiplayer || null
        });

        const result = await launchMinecraft({
            ...prepared,
            mode: 'LOCAL_TEST',
            username: 'KaiTest',
            uuid: '00000000-0000-0000-0000-000000000000',
            accessToken: 'LOCAL_TEST_ONLY',
            onExit: info => {
                exitNotified = true;
                sendToAll('minecraft:exited', {
                    versionId,
                    version: versionId,
                    ...(info || {})
                });
            }
        });

        if (result?.success === false) return result;
        return { success: true, ...(result || {}), mode: 'LOCAL_TEST' };
    } catch (error) {
        console.error('[Minecraft] Local launch test failed:', error);
        const failedVersionId = String(options?.versionId || options?.id || '').trim();
        if (!exitNotified && failedVersionId && /^[A-Za-z0-9._-]+$/.test(failedVersionId)) {
            sendToAll('minecraft:exited', {
                versionId: failedVersionId,
                version: failedVersionId,
                code: null,
                signal: null,
                durationMs: 0,
                error: error.message,
                launchFailed: true
            });
        }
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:launch', async (_event, options = {}) => {
    let exitNotified = false;
    let launchAnnounced = false;
    let versionId = String(options.versionId || options.id || '').trim();
    const profileId = typeof options.profileId === 'string' && options.profileId.trim()
        ? options.profileId.trim()
        : null;
    const instanceId = options.instanceId || options.instance || (
        /^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.test(profileId || '')
            ? profileId
            : null
    );
    let launchToken = null;

    try {
        const session = minecraftSession;

        if (!session || session.authenticated !== true) {
            throw new Error('You must sign in with a Microsoft account before launching Minecraft.');
        }
        if (typeof session.username !== 'string' || !session.username.trim()) {
            throw new Error('The active account has no Minecraft username.');
        }
        if (typeof session.uuid !== 'string' || !/^[a-fA-F0-9-]{32,36}$/.test(session.uuid)) {
            throw new Error('The active account has an invalid Minecraft UUID.');
        }
        if (typeof session.accessToken !== 'string' || !session.accessToken.trim()) {
            throw new Error('The active account has no Minecraft access token.');
        }

        const migrationResult = await profileMigration.run({ profileId });
        if (migrationResult?.complete === false) {
            console.warn('[ProfileMigration] Some legacy files could not be copied; originals were retained.');
        }
        versionId = await resolveLaunchVersion({ ...options, versionId, profileId });
        validateVersionId(versionId);

        if (options.kconfig !== false && String(versionId).includes('1.21.11')) {
            await prepareKConfigForLaunch(versionId, instanceId);
        }

        if (
            (pendingGameLaunch && pendingGameLaunch.versionId === versionId) ||
            isMinecraftRunning(versionId)
        ) {
            throw new Error('This Minecraft version is already running.');
        }

        launchToken = { versionId, profileId, instanceId };
        pendingGameLaunch = launchToken;
        launchAnnounced = true;
        broadcastGameStatus({
            state: 'launching',
            isGameRunning: false,
            launching: true,
            versionId,
            profileId,
            instanceId,
            pid: null
        });

        const prepared = await prepareMinecraftLaunch({
            versionId,
            instanceId,
            ram: options.ram,
            resolution: options.resolution,
            width: options.windowWidth ?? options.width,
            height: options.windowHeight ?? options.height,
            fullscreen: options.fullscreen,
            username: session.username,
            uuid: session.uuid,
            accessToken: session.accessToken,
            userType: 'msa',
            server: options.server || options.quickPlayMultiplayer || null
        });

        let spawnAnnounced = false;

        const result = await launchMinecraft({
            ...prepared,
            versionId,
            profileId,
            username: session.username,
            uuid: session.uuid,
            accessToken: session.accessToken,
            userType: 'msa',
            onSpawn: info => {
                spawnAnnounced = true;
                if (pendingGameLaunch === launchToken) pendingGameLaunch = null;
                applyWhilePlayingBehavior();
                broadcastGameStatus({
                    state: 'running',
                    isGameRunning: true,
                    launching: false,
                    versionId,
                    profileId,
                    instanceId,
                    pid: info?.pid || null
                });
            },
            onExit: info => {
                exitNotified = true;
                if (pendingGameLaunch === launchToken) pendingGameLaunch = null;
                restoreAfterWhilePlaying();
                sendToAll('minecraft:exited', {
                    versionId,
                    version: versionId,
                    ...(info || {})
                });
                broadcastGameStatus({
                    state: 'stopped',
                    isGameRunning: false,
                    launching: false,
                    versionId,
                    profileId,
                    instanceId,
                    pid: info?.pid || null,
                    code: info?.code,
                    signal: info?.signal,
                    error: info?.error || undefined
                });
            }
        });

        if (pendingGameLaunch === launchToken) pendingGameLaunch = null;

        if (result?.success === false) {
            restoreAfterWhilePlaying();
            if (launchAnnounced && !exitNotified) {
                broadcastGameStatus({
                    state: 'stopped',
                    isGameRunning: false,
                    launching: false,
                    versionId,
                    profileId,
                    instanceId,
                    pid: result?.pid || null,
                    error: result?.error || 'Minecraft launch failed.'
                });
            }
            return result;
        }

        if (!spawnAnnounced) {
            broadcastGameStatus({
                state: 'running',
                isGameRunning: true,
                launching: false,
                versionId,
                profileId,
                instanceId,
                pid: result?.pid || null
            });
        }

        return { success: true, ...(result || {}), profileId, instanceId };
    } catch (error) {
        console.error('[Minecraft] Launch failed:', error);
        if (pendingGameLaunch === launchToken) pendingGameLaunch = null;
        restoreAfterWhilePlaying();

        if (launchAnnounced && !exitNotified) {
            broadcastGameStatus({
                state: 'stopped',
                isGameRunning: false,
                launching: false,
                versionId: /^[A-Za-z0-9._-]+$/.test(versionId) ? versionId : null,
                profileId,
                instanceId,
                pid: null,
                error: error.message
            });
        }

        const failedVersionId = versionId;
        if (!exitNotified && failedVersionId && /^[A-Za-z0-9._-]+$/.test(failedVersionId)) {
            sendToAll('minecraft:exited', {
                versionId: failedVersionId,
                version: failedVersionId,
                code: null,
                signal: null,
                durationMs: 0,
                error: error.message,
                launchFailed: true
            });
        }
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:is-running', async (_event, versionId) => {
    try {
        if (versionId) validateVersionId(String(versionId));
        return Boolean(isMinecraftRunning(versionId));
    } catch {
        return false;
    }
});

ipcMain.handle('minecraft:get-game-status', async () => {
    try {
        const active = getActiveGameStatus();

        if (active.running || active.isGameRunning) {
            return {
                success: true,
                ...active,
                launching: false,
                profileId: active.profileId || null
            };
        }

        if (pendingGameLaunch) {
            return {
                success: true,
                state: 'launching',
                running: false,
                isGameRunning: false,
                launching: true,
                versionId: pendingGameLaunch.versionId || null,
                profileId: pendingGameLaunch.profileId || null,
                instanceId: pendingGameLaunch.instanceId || null,
                pid: null
            };
        }

        return {
            success: true,
            state: 'idle',
            running: false,
            isGameRunning: false,
            launching: false,
            versionId: null,
            profileId: null,
            instanceId: null,
            pid: null
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:stop', async (_event, versionId) => {
    try {
        if (versionId) validateVersionId(String(versionId));
        return await stopMinecraft(versionId);
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:get-running-versions', async () => {
    try {
        return { success: true, versions: getRunningVersions() };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:read-log', async (_event, lines) => {
    try {
        const logPath = path.join(getGameDirectory(), 'logs', 'kailauncher-launch.log');
        let text = '';

        try {
            text = await fs.readFile(logPath, 'utf8');
        } catch (error) {
            if (error.code === 'ENOENT') return { success: true, text: '' };
            throw error;
        }

        const count = Math.max(1, Math.min(2000, Number(lines) || 200));
        const allLines = text.split(/\r?\n/);

        return {
            success: true,
            text: allLines.slice(-count).join('\n'),
            path: logPath
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('minecraft:analyze-crash', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const result = await analyzeCrash({
            gameDirectory: getGameDirectory(),
            instanceDirectory
        });

        if (result && typeof result === 'object' && 'success' in result) {
            return result;
        }

        return { success: true, ...(result && typeof result === 'object' ? result : {}) };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// AUTHENTICATION IPC
// ========================================

ipcMain.handle('auth:microsoft-login', async () => {
    try {
        await savedAccountRestorePromise;
        const authResult = await authProvider.login();

        if (!authResult?.accessToken) {
            throw new Error('Microsoft login did not return an access token.');
        }

        const session = await authenticateMinecraft(authResult.accessToken);

        if (!session?.username || !session?.uuid || !session?.accessToken) {
            throw new Error('Invalid Minecraft profile.');
        }

        session.authenticated = true;
        session.homeAccountId = authResult.account?.homeAccountId
            || authResult.homeAccountId
            || authResult.account?.localAccountId
            || null;

        minecraftAccounts.set(session.uuid, session);
        setActiveAccount(session.uuid);

        return {
            success: true,
            authenticated: true,
            username: session.username,
            uuid: session.uuid
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('auth:get-status', async () => {
    try {
        await savedAccountRestorePromise;

        if (minecraftSession?.authenticated === true && minecraftSession.username && minecraftSession.uuid) {
            return {
                success: true,
                authenticated: true,
                username: minecraftSession.username,
                uuid: minecraftSession.uuid
            };
        }

        return { success: true, authenticated: false };
    } catch (error) {
        return { success: false, authenticated: false, error: error.message };
    }
});

ipcMain.handle('auth:logout', async () => {
    try {
        await savedAccountRestorePromise;
        const session = minecraftSession;

        if (session) {
            try {
                const msalAccounts = await authProvider.getAccounts();
                const match = (msalAccounts || []).find(account => {
                    if (session.homeAccountId && account.homeAccountId === session.homeAccountId) return true;
                    return normalizeUuid(account.localAccountId) === normalizeUuid(session.uuid)
                        || String(account.username || '').toLowerCase() === String(session.username || '').toLowerCase();
                });
                if (typeof authProvider.logout === 'function') {
                    await authProvider.logout(match || undefined);
                }
            } catch (logoutError) {
                console.warn('[Auth] Microsoft logout failed:', logoutError.message);
            }
        } else if (typeof authProvider.logout === 'function') {
            try { await authProvider.logout(); } catch { /* ignore */ }
        }

        minecraftAccounts.clear();
        minecraftSession = null;
        activeAccountUuid = null;
        saveActiveAccountUuid(null);

        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('auth:get-accounts', async () => {
    try {
        await savedAccountRestorePromise;
        return { success: true, accounts: getPublicAccounts() };
    } catch (error) {
        return { success: false, error: error.message, accounts: [] };
    }
});

ipcMain.handle('auth:select-account', async (_event, uuid) => {
    try {
        await savedAccountRestorePromise;
        const session = setActiveAccount(uuid);
        return {
            success: true,
            uuid: session.uuid,
            username: session.username
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('auth:remove-account', async (_event, uuid) => {
    try {
        await savedAccountRestorePromise;
        const resolvedUuid = findAccountUuid(uuid);
        if (!resolvedUuid) throw new Error('Account not found.');

        const session = minecraftAccounts.get(resolvedUuid);

        try {
            const msalAccounts = await authProvider.getAccounts();
            const match = (msalAccounts || []).find(account => {
                if (session?.homeAccountId && account.homeAccountId === session.homeAccountId) return true;
                return normalizeUuid(account.localAccountId) === normalizeUuid(resolvedUuid)
                    || String(account.username || '').toLowerCase() === String(session?.username || '').toLowerCase();
            });

            if (match && typeof authProvider.removeAccount === 'function') {
                await authProvider.removeAccount(match);
            }
        } catch (msalError) {
            console.warn('[Auth] Could not remove cached Microsoft account:', msalError.message);
        }

        const removed = removeMinecraftAccount(resolvedUuid);

        return {
            success: true,
            ...(removed && typeof removed === 'object' ? removed : {})
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// MODRINTH IPC
// ========================================

ipcMain.handle('modrinth:search', async (_event, options = {}) => {
    try {
        if (!options || typeof options !== 'object') {
            throw new Error('Invalid search options.');
        }

        const projectType = validateModrinthProjectType(
            String(options.projectType || 'mod').trim().toLowerCase()
        );
        const query = typeof options.query === 'string' ? options.query.trim() : '';
        const gameVersion = typeof options.gameVersion === 'string' ? options.gameVersion.trim() : '';
        const loader = typeof options.loader === 'string' ? options.loader.trim().toLowerCase() : '';
        const limit = Math.max(1, Math.min(50, Number(options.limit) || 20));
        const offset = Math.max(0, Number(options.offset) || 0);

        const facets = [[`project_type:${projectType}`]];
        if (gameVersion) {
            if (!/^[A-Za-z0-9._-]+$/.test(gameVersion)) throw new Error('Invalid game version filter.');
            facets.push([`versions:${gameVersion}`]);
        }
        if (loader && projectType !== 'shader') {
            if (!/^[a-z0-9_-]+$/.test(loader)) throw new Error('Invalid loader filter.');
            facets.push([`categories:${loader}`]);
        }

        const params = new URLSearchParams({
            query,
            facets: JSON.stringify(facets),
            index: 'relevance',
            limit: String(limit),
            offset: String(offset)
        });

        const data = await modrinthFetchJson(
            `${MODRINTH_API_BASE}/search?${params.toString()}`
        );

        return {
            success: true,
            hits: Array.isArray(data?.hits) ? data.hits : [],
            offset: data?.offset ?? offset,
            limit: data?.limit ?? limit,
            total_hits: data?.total_hits ?? 0,
            totalHits: data?.total_hits ?? 0
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('modrinth:get-project', async (_event, idOrOptions) => {
    try {
        const rawId = typeof idOrOptions === 'string'
            ? idOrOptions
            : (idOrOptions?.projectId || idOrOptions?.id || '');
        const projectId = validateModrinthIdentifier(String(rawId || '').trim(), 'project');

        const data = await modrinthFetchJson(
            `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}`
        );

        return { success: true, project: data, ...(data || {}) };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('modrinth:get-project-versions', async (_event, options = {}) => {
    try {
        const rawId = typeof options === 'string'
            ? options
            : (options?.projectId || options?.id || '');
        const projectId = validateModrinthIdentifier(String(rawId || '').trim(), 'project');
        const gameVersion = typeof options?.gameVersion === 'string' ? options.gameVersion.trim() : '';
        const loader = typeof options?.loader === 'string' ? options.loader.trim().toLowerCase() : '';
        const rawProjectType = typeof options?.projectType === 'string'
            ? options.projectType.trim()
            : '';
        const explicitProjectType = rawProjectType ? normalizeModrinthProjectType(rawProjectType) : '';

        const buildVersionsUrl = applyFilters => {
            const params = new URLSearchParams();

            if (applyFilters) {
                if (loader) {
                    if (!/^[a-z0-9_-]+$/.test(loader)) throw new Error('Invalid loader filter.');
                    params.set('loaders', JSON.stringify([loader]));
                }
                if (gameVersion) {
                    if (!/^[A-Za-z0-9._-]+$/.test(gameVersion)) throw new Error('Invalid game version filter.');
                    params.set('game_versions', JSON.stringify([gameVersion]));
                }
            }

            const query = params.toString();
            return `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}/version${query ? `?${query}` : ''}`;
        };

        let data;

        if (explicitProjectType === 'shader') {
            // Shader versions use iris/optifine/minecraft loaders, and strict
            // loader/game-version filters routinely return an empty array.
            data = await modrinthFetchJson(buildVersionsUrl(false));
        } else {
            data = await modrinthFetchJson(buildVersionsUrl(true));

            // Callers that do not send projectType (or send a mismatched type)
            // keep the original filtered behavior for mods/modpacks/resource
            // packs/datapacks. If that filtered query is empty, check whether
            // the project is a shader and retry without the incompatible
            // loader/game-version filters.
            if (
                (loader || gameVersion) &&
                (!Array.isArray(data) || data.length === 0)
            ) {
                try {
                    const project = await modrinthFetchJson(
                        `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}`
                    );

                    if (normalizeModrinthProjectType(project?.project_type) === 'shader') {
                        data = await modrinthFetchJson(buildVersionsUrl(false));
                    }
                } catch {
                    // Keep the original empty (non-shader) result.
                }
            }
        }

        return { success: true, versions: Array.isArray(data) ? data : [] };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('modrinth:download-version', async (event, options = {}) => {
    try {
        if (!options || typeof options !== 'object') {
            throw new Error('Invalid download options.');
        }

        const versionId = validateModrinthIdentifier(
            String(options.versionId || options.id || '').trim(),
            'version'
        );

        sendProgress(event, 'modrinth:download-progress', versionId, 1, 'Fetching version info...');

        const version = await modrinthFetchJson(
            `${MODRINTH_API_BASE}/version/${encodeURIComponent(versionId)}`
        );

        const files = Array.isArray(version?.files) ? version.files : [];
        const file = files.find(item => item?.primary && item?.url) || files.find(item => item?.url);
        if (!file) throw new Error('This Modrinth version has no downloadable file.');

        const fileUrl = validateModrinthUrl(file.url);
        const fileName = path.basename(String(file.filename || 'download.bin'))
            .replace(/[^A-Za-z0-9._ -]/g, '_');
        if (!fileName || fileName === '.' || fileName === '..') {
            throw new Error('Invalid download filename.');
        }

        const downloadDirectory = getModrinthDownloadDirectory();
        await fs.mkdir(downloadDirectory, { recursive: true });
        const destination = path.join(downloadDirectory, fileName);

        sendProgress(event, 'modrinth:download-progress', versionId, 5, `Downloading ${fileName}...`);

        const response = await fetch(fileUrl, {
            headers: { 'User-Agent': 'KaiLauncher/1.0 (Modrinth download)' },
            signal: AbortSignal.timeout(120000)
        });
        if (!response.ok || !response.body) {
            throw new Error(`Download failed (${response.status}).`);
        }

        const chunks = [];
        let received = 0;
        const total = Number(response.headers.get('content-length')) || 0;

        for await (const chunk of response.body) {
            const buffer = Buffer.from(chunk);
            chunks.push(buffer);
            received += buffer.length;
            const percent = total > 0
                ? Math.min(99, 5 + (received / total) * 90)
                : 50;
            sendProgress(event, 'modrinth:download-progress', versionId, percent, `Downloading ${fileName}...`);
        }

        const data = Buffer.concat(chunks);
        await fs.writeFile(destination, data);

        // The file is fully written and closed before this completion event.
        sendProgress(event, 'modrinth:download-progress', versionId, 100, 'completed', {
            message: 'Download completed.'
        });

        return {
            success: true,
            versionId,
            projectId: version.project_id || null,
            fileName,
            filePath: destination,
            size: data.length
        };
    } catch (error) {
        sendProgress(event, 'modrinth:download-progress', options?.versionId || options?.id, 0, 'error', {
            message: error.message
        });
        return { success: false, error: error.message };
    }
});

ipcMain.handle('modrinth:save-icon', async (_event, iconUrl, projectId = null) => {
    try {
        if (typeof iconUrl !== 'string' || !iconUrl.trim()) {
            throw new Error('Icon URL is required.');
        }
        const validUrl = validateModrinthUrl(iconUrl.trim()).toString();
        const safeProjectId = projectId
            ? validateModrinthIdentifier(String(projectId), 'project')
            : null;

        const iconPath = await saveModpackIconLocally(validUrl, safeProjectId);
        const iconData = await fetchModpackIconDataUrl(validUrl);

        return {
            success: Boolean(iconPath || iconData),
            iconPath: iconPath || null,
            iconData: iconData || null
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('modrinth:icon-data', async (_event, iconPath) => {
    try {
        const resolved = resolveIconCachePath(iconPath);
        if (!resolved) throw new Error('Invalid icon path.');

        const stat = await fs.stat(resolved);
        if (!stat.isFile() || stat.size <= 0 || stat.size > 6 * 1024 * 1024) {
            throw new Error('Icon file is missing or too large.');
        }

        const data = await fs.readFile(resolved);
        const ext = path.extname(resolved).toLowerCase();
        const mime = ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
                ? 'image/webp'
                : ext === '.gif'
                    ? 'image/gif'
                    : 'image/png';

        const dataUrl = `data:${mime};base64,${data.toString('base64')}`;
        return { success: true, dataUrl, iconData: dataUrl };
    } catch (error) {
        return { success: false, error: error.message, dataUrl: null, iconData: null };
    }
});

// ========================================
// MODS / INSTANCES / SCREENSHOTS IPC
// ========================================

ipcMain.handle('mods:list', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const modsDirectory = path.join(instanceDirectory, 'mods');
        let entries = [];

        try {
            entries = await fs.readdir(modsDirectory, { withFileTypes: true });
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }

        const mods = [];

        for (const entry of entries) {
            if (!entry.isFile()) continue;
            const file = entry.name;
            if (!file.endsWith('.jar') && !file.endsWith('.jar.disabled')) continue;

            const fullPath = path.join(modsDirectory, file);
            let size = 0;
            try {
                const stat = await fs.stat(fullPath);
                size = stat.size;
            } catch { /* ignore */ }

            const enabled = file.endsWith('.jar');
            const name = enabled ? file.slice(0, -4) : file.slice(0, -'.jar.disabled'.length);

            mods.push({ file, name, size, enabled, fullPath });
        }

        mods.sort((a, b) => a.name.localeCompare(b.name));

        // Resolve icons with a small worker pool so large modpacks stay snappy.
        let nextModIndex = 0;
        const resolveModIcons = async () => {
            while (nextModIndex < mods.length) {
                const index = nextModIndex++;
                const mod = mods[index];
                let iconData = null;
                let iconSource = null;
                try {
                    const resolved = await modIconService.resolveForJar(mod.fullPath, mod.file);
                    iconData = resolved?.iconData || null;
                    iconSource = resolved?.iconSource || null;
                } catch { /* icon is optional */ }
                mods[index] = {
                    file: mod.file,
                    name: mod.name,
                    size: mod.size,
                    enabled: mod.enabled,
                    iconData,
                    iconSource
                };
            }
        };

        await Promise.all(
            Array.from({ length: Math.min(6, mods.length) }, () => resolveModIcons())
        );

        return { success: true, mods };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('mods:toggle', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const modsDirectory = path.join(instanceDirectory, 'mods');
        const file = options?.file;

        if (typeof file !== 'string' || (!file.endsWith('.jar') && !file.endsWith('.jar.disabled'))) {
            throw new Error('Invalid mod file.');
        }

        const source = getSafeChildPath(modsDirectory, file);
        const currentlyEnabled = file.endsWith('.jar') && !file.endsWith('.jar.disabled');
        const wantEnabled = typeof options.enabled === 'boolean' ? options.enabled : !currentlyEnabled;

        const targetName = wantEnabled
            ? (file.endsWith('.disabled') ? file.slice(0, -'.disabled'.length) : file)
            : (file.endsWith('.disabled') ? file : `${file}.disabled`);

        if (!targetName.endsWith('.jar') && !targetName.endsWith('.jar.disabled')) {
            throw new Error('Invalid mod file.');
        }

        const target = getSafeChildPath(modsDirectory, targetName);

        if (source !== target) {
            if (fsSync.existsSync(target)) {
                throw new Error('A mod with that name already exists.');
            }
            await fs.rename(source, target);
        }

        return { success: true, file: targetName, enabled: wantEnabled };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('mods:delete', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const modsDirectory = path.join(instanceDirectory, 'mods');
        const file = options?.file;

        if (typeof file !== 'string' || (!file.endsWith('.jar') && !file.endsWith('.jar.disabled'))) {
            throw new Error('Invalid mod file.');
        }

        const target = getSafeChildPath(modsDirectory, file);
        await fs.rm(target, { force: true });
        await modIconService.removeMetadataKey(file).catch(() => {});

        return { success: true, file };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('mods:check-updates', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const modsDirectory = path.join(instanceDirectory, 'mods');
        const loader = String(options?.loader || 'fabric').trim().toLowerCase();
        const gameVersion = String(options?.gameVersion || options?.versionId || '').trim();

        if (!/^[a-z]+$/.test(loader)) throw new Error('Invalid mod loader.');
        if (!/^[A-Za-z0-9._-]+$/.test(gameVersion)) throw new Error('Invalid game version.');

        return await checkModUpdates({
            directory: modsDirectory,
            loader,
            gameVersion
        });
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('mods:apply-update', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const modsDirectory = path.join(instanceDirectory, 'mods');

        const file = options?.file;
        const url = options?.url;
        if (typeof file !== 'string' || !file.endsWith('.jar')) {
            throw new Error('Invalid mod file.');
        }

        const result = await applyModUpdate({
            directory: modsDirectory,
            file,
            url,
            filename: options?.filename || null,
            sha512: options?.sha512 || null
        });

        if (result?.success && result.file) {
            await modIconService.copyMetadataKey(file, result.file).catch(() => {});
        }

        return result;
    } catch (error) {
        return { success: false, error: error.message };
    }
});

const INSTANCE_OPEN_FOLDERS = new Set([
    'mods',
    'saves',
    'screenshots',
    'logs',
    'crash-reports',
    'resourcepacks',
    'shaderpacks',
    'config',
    'versions',
    'libraries',
    'assets',
    'kai-downloads'
]);

ipcMain.handle('instance:open-folder', async (_event, options = {}) => {
    try {
        const instanceDirectory = await getInstanceDirectory(options?.instanceId || null);
        const folder = typeof options?.folder === 'string' ? options.folder.trim() : '';

        let target = instanceDirectory;

        if (folder) {
            if (
                folder.includes('..') ||
                /[\\/]/.test(folder) ||
                !INSTANCE_OPEN_FOLDERS.has(folder)
            ) {
                throw new Error('Invalid instance folder.');
            }

            const root = path.resolve(instanceDirectory);
            target = path.resolve(root, folder);
            if (!target.startsWith(root + path.sep)) {
                throw new Error('Invalid instance folder.');
            }
        }

        await fs.mkdir(target, { recursive: true });
        const error = await shell.openPath(target);
        if (error) throw new Error(error);

        return { success: true, path: target };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('screenshots:list', async () => {
    try {
        const screenshotsDirectory = path.join(getGameDirectory(), 'screenshots');
        let entries = [];

        try {
            entries = await fs.readdir(screenshotsDirectory, { withFileTypes: true });
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }

        const files = entries
            .filter(entry => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name))
            .map(entry => entry.name);

        const screenshots = [];

        for (const name of files) {
            const fullPath = path.join(screenshotsDirectory, name);
            try {
                const stat = await fs.stat(fullPath);
                if (!stat.isFile() || stat.size <= 0 || stat.size > 15 * 1024 * 1024) continue;

                const data = await fs.readFile(fullPath);
                const ext = path.extname(name).toLowerCase();
                const mime = ext === '.png'
                    ? 'image/png'
                    : ext === '.webp'
                        ? 'image/webp'
                        : 'image/jpeg';

                screenshots.push({
                    name,
                    path: fullPath,
                    thumbnail: `data:${mime};base64,${data.toString('base64')}`,
                    mtimeMs: stat.mtimeMs
                });
            } catch { /* skip unreadable screenshot */ }
        }

        screenshots.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

        return { success: true, screenshots };
    } catch (error) {
        return { success: false, error: error.message, screenshots: [] };
    }
});

ipcMain.handle('screenshots:open', async (_event, filePath) => {
    try {
        if (typeof filePath !== 'string' || !filePath.trim()) {
            throw new Error('Screenshot path is required.');
        }

        const screenshotsRoot = path.resolve(getGameDirectory(), 'screenshots');
        const resolved = path.resolve(filePath.trim());

        if (!resolved.startsWith(screenshotsRoot + path.sep)) {
            throw new Error('Screenshot is outside the screenshots folder.');
        }

        const stat = await fs.stat(resolved);
        if (!stat.isFile()) throw new Error('Screenshot not found.');

        const error = await shell.openPath(resolved);
        if (error) throw new Error(error);

        return { success: true, path: resolved };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// MRPACK IMPORT (fallback; enhancement module overrides)
// ========================================

ipcMain.handle('mrpack:import', async (event, options = {}) => {
    try {
        const filePath = options?.filePath || options?.path;
        if (typeof filePath !== 'string' || !filePath.trim()) {
            throw new Error('Modpack file path is required.');
        }

        const resolvedFile = path.resolve(filePath.trim());
        const stat = await fs.stat(resolvedFile);
        if (!stat.isFile()) throw new Error('Modpack file not found.');
        if (path.extname(resolvedFile).toLowerCase() !== '.mrpack') {
            throw new Error('Please select a .mrpack file.');
        }

        const requestedId = typeof options?.instanceId === 'string' ? options.instanceId.trim() : '';
        const instanceId = /^(?:mp-[A-Za-z0-9_-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.test(requestedId)
            ? requestedId
            : `mp-${crypto.randomUUID().slice(0, 8)}`;

        const instanceDirectory = await getInstanceDirectory(instanceId);

        const send = (percent, status) => {
            try {
                if (!event?.sender || event.sender.isDestroyed()) return;
                event.sender.send('mrpack:progress', {
                    percent: Math.max(0, Math.min(100, Number(percent) || 0)),
                    status: status || ''
                });
            } catch { /* ignore */ }
        };

        const result = await importMrpack({
            filePath: resolvedFile,
            instanceDirectory,
            ensureLoader: async (a, b, c) => {
                const opts = a && typeof a === 'object'
                    ? a
                    : { loader: a, gameVersion: b, loaderVersion: c };
                return installAnyLoader({
                    loader: opts.loader || 'vanilla',
                    gameVersion: opts.gameVersion || opts.minecraftVersion,
                    loaderVersion: opts.loaderVersion || null,
                    onProgress: (percent, status) => send(percent, status)
                });
            },
            iconUrl: options.iconUrl || null,
            iconData: options.iconData || null,
            modrinthProjectId: options.modrinthProjectId || null,
            projectId: options.projectId || options.modrinthProjectId || null,
            onProgress: (percent, status) => send(percent, status)
        });

        if (result?.success === false) return result;
        return { success: true, ...(result || {}), instanceId };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// UPDATER IPC (legacy helpers used by Settings)
// ========================================

// Settings' "Check for updates" button uses this. With autoDownload disabled,
// it only reports availability; the download is started from the update popup.
ipcMain.handle('updater:check', async () => {
    const current = app.getVersion();

    if (!app.isPackaged) {
        return { success: true, available: false, current, version: null };
    }

    try {
        const result = await autoUpdater.checkForUpdates();
        const latestVersion = result?.updateInfo?.version || null;
        return {
            success: true,
            available: Boolean(latestVersion && latestVersion !== current),
            current,
            version: latestVersion
        };
    } catch (error) {
        return { success: false, error: error.message, current };
    }
});

ipcMain.handle('updater:install', async () => {
    try {
        if (!app.isPackaged) return { success: true, installed: false };
        autoUpdater.quitAndInstall();
        return { success: true, installed: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ========================================
// MODRINTH ENHANCEMENTS (overrides download-version / mrpack:import)
// ========================================

registerModrinthEnhancements({
    getGameDirectory,
    validateVersionId,
    inferLoader,
    getInstanceDirectory,
    getModrinthDownloadDirectory,
    sendProgress,
    installAnyLoader,
    modrinthFetchJson,
    validateModrinthUrl,
    validateModrinthIdentifier,
    validateModrinthProjectType,
    MODRINTH_API_BASE,
    modIconService
});