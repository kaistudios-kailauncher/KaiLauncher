// ============================================================
// KAILAUNCHER AUTO-UPDATE POPUP UI
// ------------------------------------------------------------
// Isolated module: it only talks to window.kaiLauncher update APIs
// and never touches launcher tabs, game launch logic or other IPC.
// ============================================================
(() => {
    'use strict';

    const STYLE_ID = 'kaiUpdateUIStyles';
    const ROOT_ID = 'kaiUpdateUI';

    const api = window.kaiLauncher || {};
    let updateVersion = null;
    let downloadVisible = false;
    let downloadFinished = false;
    let transitionTimer = null;

    function ensureStyles() {
        if (document.getElementById(STYLE_ID) || !document.head) return;

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            #${ROOT_ID} {
                position: fixed;
                top: 66px;
                left: 50%;
                z-index: 2147483000;
                width: min(460px, calc(100vw - 40px));
                pointer-events: none;
                font-family: inherit;
            }

            #${ROOT_ID} * { box-sizing: border-box; }

            .kui-card {
                position: absolute;
                top: 0;
                left: 50%;
                width: 100%;
                pointer-events: auto;
                padding: 15px 16px;
                border-radius: 15px;
                color: var(--text-primary, #f4f4f5);
                background: var(--bg-modal, rgba(18, 18, 22, 0.95));
                border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
                box-shadow: 0 22px 60px rgba(0, 0, 0, 0.5);
                backdrop-filter: blur(20px) saturate(150%);
                -webkit-backdrop-filter: blur(20px) saturate(150%);
                opacity: 0;
                transform: translate(-50%, -22px) scale(0.97);
                transition: opacity 0.32s ease, transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
                will-change: opacity, transform;
            }

            .kui-card.visible {
                opacity: 1;
                transform: translate(-50%, 0) scale(1);
            }

            .kui-card.leaving {
                opacity: 0;
                transform: translate(-50%, -16px) scale(0.97);
            }

            .kui-prompt {
                display: flex;
                align-items: center;
                gap: 13px;
            }

            .kui-prompt-icon {
                width: 40px;
                height: 40px;
                flex-shrink: 0;
                display: grid;
                place-items: center;
                border-radius: 11px;
                color: var(--accent, #ffffff);
                background: var(--accent-soft, rgba(255, 255, 255, 0.1));
                font-size: 19px;
                font-weight: 800;
            }

            .kui-copy {
                flex: 1;
                min-width: 0;
            }

            .kui-eyebrow {
                display: block;
                margin-bottom: 3px;
                color: var(--accent, #ffffff);
                font-size: 9px;
                font-weight: 800;
                letter-spacing: 0.14em;
                text-transform: uppercase;
                opacity: 0.85;
            }

            .kui-title {
                display: block;
                overflow: hidden;
                color: var(--text-primary, #ffffff);
                font-size: 14px;
                font-weight: 700;
                line-height: 1.35;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .kui-subtitle {
                display: block;
                margin-top: 3px;
                overflow: hidden;
                color: var(--text-muted, #a1a1aa);
                font-size: 11px;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .kui-update-btn {
                flex-shrink: 0;
                padding: 9px 14px;
                border: 1px solid transparent;
                border-radius: 9px;
                color: var(--accent-contrast, #0a0a0c);
                background: var(--accent, #ffffff);
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                transition: transform 0.18s ease, opacity 0.18s ease;
            }

            .kui-update-btn:hover { transform: translateY(-1px); opacity: 0.9; }
            .kui-update-btn:active { transform: translateY(0); }

            .kui-dismiss {
                width: 25px;
                height: 25px;
                flex-shrink: 0;
                display: grid;
                place-items: center;
                padding: 0;
                border: 0;
                border-radius: 7px;
                color: var(--text-muted, #a1a1aa);
                background: transparent;
                font-size: 17px;
                line-height: 1;
                cursor: pointer;
                opacity: 0.65;
                transition: opacity 0.18s ease, background 0.18s ease;
            }

            .kui-dismiss:hover {
                opacity: 1;
                background: var(--accent-soft, rgba(255, 255, 255, 0.08));
            }

            .kui-download-head {
                display: flex;
                align-items: center;
                gap: 10px;
                margin-bottom: 11px;
            }

            .kui-spinner {
                width: 15px;
                height: 15px;
                flex-shrink: 0;
                border: 2px solid var(--border-subtle, rgba(255, 255, 255, 0.18));
                border-top-color: var(--accent, #ffffff);
                border-radius: 50%;
                animation: kuiSpin 0.7s linear infinite;
            }

            .kui-download-head .kui-title { font-size: 13px; }

            .kui-percent {
                flex-shrink: 0;
                min-width: 42px;
                color: var(--accent, #ffffff);
                font-size: 12px;
                font-weight: 800;
                font-variant-numeric: tabular-nums;
                text-align: right;
            }

            .kui-track {
                position: relative;
                width: 100%;
                height: 7px;
                overflow: hidden;
                border-radius: 999px;
                background: var(--border-subtle, rgba(255, 255, 255, 0.12));
            }

            .kui-bar {
                position: relative;
                width: 0%;
                height: 100%;
                overflow: hidden;
                border-radius: inherit;
                background: var(--accent, #ffffff);
                transition: width 0.24s cubic-bezier(0.22, 1, 0.36, 1), background 0.3s ease;
            }

            .kui-bar::after {
                position: absolute;
                inset: 0;
                content: '';
                background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), transparent);
                animation: kuiShimmer 1.1s ease-in-out infinite;
            }

            .kui-detail {
                margin: 9px 0 0;
                overflow: hidden;
                color: var(--text-muted, #a1a1aa);
                font-size: 10px;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .kui-restart {
                width: 100%;
                margin-top: 11px;
                padding: 9px 12px;
                border: 1px solid transparent;
                border-radius: 9px;
                color: var(--accent-contrast, #0a0a0c);
                background: var(--accent, #ffffff);
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                transition: opacity 0.18s ease, transform 0.18s ease;
            }

            .kui-restart:hover { transform: translateY(-1px); opacity: 0.9; }

            .kui-card.ready .kui-bar { background: #34d399; }
            .kui-card.ready .kui-spinner { display: none; }
            .kui-card.ready .kui-bar::after,
            .kui-card.error .kui-bar::after { animation: none; }

            .kui-card.error .kui-bar { background: #f87171; }
            .kui-card.error .kui-spinner { display: none; }

            .kui-hidden { display: none !important; }

            @keyframes kuiSpin { to { transform: rotate(360deg); } }
            @keyframes kuiShimmer {
                0% { transform: translateX(-110%); }
                100% { transform: translateX(210%); }
            }

            @media (prefers-reduced-motion: reduce) {
                .kui-card,
                .kui-bar,
                .kui-update-btn,
                .kui-restart { transition-duration: 0.01ms !important; }
                .kui-spinner,
                .kui-bar::after { animation-duration: 0.01ms !important; }
            }
        `;
        document.head.appendChild(style);
    }

    function ensureDOM() {
        ensureStyles();

        let root = document.getElementById(ROOT_ID);
        if (root) return root;

        root = document.createElement('div');
        root.id = ROOT_ID;
        root.innerHTML = `
            <div id="kuiPrompt" class="kui-card kui-prompt kui-hidden" role="status" aria-live="polite">
                <div class="kui-prompt-icon" aria-hidden="true">&#8593;</div>
                <div class="kui-copy">
                    <span class="kui-eyebrow">KaiLauncher Update</span>
                    <strong id="kuiPromptTitle" class="kui-title">Version ready to update</strong>
                    <span class="kui-subtitle">A newer version of KaiLauncher is available.</span>
                </div>
                <button id="kuiUpdateNow" class="kui-update-btn" type="button">Update Now</button>
                <button id="kuiPromptDismiss" class="kui-dismiss" type="button" aria-label="Dismiss update">&#215;</button>
            </div>

            <div id="kuiDownload" class="kui-card kui-hidden" role="status" aria-live="polite">
                <div class="kui-download-head">
                    <span class="kui-spinner" aria-hidden="true"></span>
                    <strong id="kuiDownloadTitle" class="kui-title">Downloading...</strong>
                    <span id="kuiPercent" class="kui-percent">0%</span>
                    <button id="kuiDownloadDismiss" class="kui-dismiss" type="button" aria-label="Dismiss download">&#215;</button>
                </div>
                <div class="kui-track"><div id="kuiBar" class="kui-bar"></div></div>
                <p id="kuiDetail" class="kui-detail">Preparing download...</p>
                <button id="kuiRestart" class="kui-restart kui-hidden" type="button">Restart &amp; Install</button>
            </div>
        `;

        document.body.appendChild(root);

        root.querySelector('#kuiUpdateNow').addEventListener('click', beginDownload);
        root.querySelector('#kuiPromptDismiss').addEventListener('click', hidePrompt);
        root.querySelector('#kuiDownloadDismiss').addEventListener('click', hideDownload);
        root.querySelector('#kuiRestart').addEventListener('click', installUpdate);

        return root;
    }

    function versionLabel(version, withV = true) {
        const value = typeof version === 'string' ? version.trim() : '';
        if (!value) return withV ? 'the new version' : 'a new version';
        const clean = value.replace(/^v/i, '');
        return withV ? `v${clean}` : clean;
    }

    function hideCard(card) {
        if (!card || card.classList.contains('kui-hidden')) return;
        window.clearTimeout(card._kuiHideTimer);
        card.classList.remove('visible');
        card.classList.add('leaving');
        card._kuiHideTimer = window.setTimeout(() => {
            card.classList.add('kui-hidden');
            card.classList.remove('leaving');
        }, 280);
    }

    function hidePrompt() {
        const prompt = document.querySelector('#kuiPrompt');
        hideCard(prompt);
    }

    function hideDownload() {
        const download = document.querySelector('#kuiDownload');
        hideCard(download);
        downloadVisible = false;
        downloadFinished = false;
    }

    function resetCards() {
        window.clearTimeout(transitionTimer);

        const prompt = document.querySelector('#kuiPrompt');
        const download = document.querySelector('#kuiDownload');
        const bar = document.querySelector('#kuiBar');
        const percent = document.querySelector('#kuiPercent');
        const detail = document.querySelector('#kuiDetail');
        const restart = document.querySelector('#kuiRestart');
        const title = document.querySelector('#kuiDownloadTitle');

        downloadVisible = false;
        downloadFinished = false;

        window.clearTimeout(prompt._kuiHideTimer);
        window.clearTimeout(download._kuiHideTimer);
        download.classList.add('kui-hidden');
        download.classList.remove('visible', 'leaving', 'ready', 'error');
        restart.classList.add('kui-hidden');
        bar.style.width = '0%';
        percent.textContent = '0%';
        detail.textContent = 'Preparing download...';
        title.textContent = 'Downloading...';

        return prompt;
    }

    function showPrompt(version) {
        updateVersion = version || updateVersion;
        const root = ensureDOM();
        const prompt = resetCards();

        document.getElementById('kuiPromptTitle').textContent = updateVersion
            ? `Version ${versionLabel(updateVersion, false)} ready to update`
            : 'A new version is ready to update';

        prompt.classList.remove('kui-hidden', 'leaving', 'visible');
        // Double rAF guarantees the browser paints the starting transform first.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (!prompt.classList.contains('kui-hidden')) prompt.classList.add('visible');
        }));

        void root;
    }

    function revealDownload() {
        const download = document.getElementById('kuiDownload');
        if (!download) return;

        if (downloadVisible) return;
        downloadVisible = true;

        const prompt = document.getElementById('kuiPrompt');
        const wasPromptVisible = prompt && !prompt.classList.contains('kui-hidden');
        window.clearTimeout(download._kuiHideTimer);

        if (wasPromptVisible) {
            prompt.classList.remove('visible');
            prompt.classList.add('leaving');
        }

        const reveal = () => {
            download.classList.remove('kui-hidden', 'leaving');
            requestAnimationFrame(() => requestAnimationFrame(() => download.classList.add('visible')));
        };

        window.clearTimeout(transitionTimer);
        if (wasPromptVisible) transitionTimer = window.setTimeout(reveal, 270);
        else reveal();
    }

    function setProgress(value) {
        const percent = Math.max(0, Math.min(100, Number(value) || 0));
        const rounded = Math.round(percent);

        const bar = document.getElementById('kuiBar');
        const readout = document.getElementById('kuiPercent');

        if (bar) bar.style.width = `${percent}%`;
        if (readout) readout.textContent = `${rounded}%`;
    }

    function formatBytes(bytes) {
        const value = Number(bytes) || 0;
        if (value < 1024) return `${value} B`;

        const units = ['KB', 'MB', 'GB'];
        let size = value / 1024;
        let index = 0;
        while (size >= 1024 && index < units.length - 1) {
            size /= 1024;
            index += 1;
        }
        return `${size >= 100 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
    }

    function beginDownload() {
        const download = document.getElementById('kuiDownload');
        const title = document.getElementById('kuiDownloadTitle');
        const detail = document.getElementById('kuiDetail');
        const restart = document.getElementById('kuiRestart');

        download.classList.remove('ready', 'error');
        restart.classList.add('kui-hidden');
        downloadFinished = false;
        title.textContent = `Downloading ${versionLabel(updateVersion)}`;
        detail.textContent = 'Preparing download...';
        setProgress(0);
        revealDownload();

        // Dev preview: drive the animation without contacting GitHub.
        if (typeof window.__testUpdateProgress === 'function') {
            window.__testUpdateProgress();
            return;
        }

        const result = api.startUpdateDownload?.();
        if (result && typeof result.then === 'function') {
            result.then(response => {
                if (response && response.success === false) {
                    showError(response.error || 'Could not start the update download.');
                }
            }).catch(error => showError(error?.message || 'Could not start the update download.'));
        }
    }

    function markDownloaded(version) {
        updateVersion = version || updateVersion;
        ensureDOM();
        revealDownload();
        setProgress(100);
        downloadFinished = true;

        const download = document.getElementById('kuiDownload');
        const title = document.getElementById('kuiDownloadTitle');
        const detail = document.getElementById('kuiDetail');
        const restart = document.getElementById('kuiRestart');

        download.classList.remove('error');
        download.classList.add('ready');
        title.textContent = updateVersion
            ? `${versionLabel(updateVersion)} ready — Restart & Install`
            : 'Update ready — Restart & Install';
        detail.textContent = 'Update downloaded successfully.';
        restart.classList.remove('kui-hidden');
    }

    function showError(message) {
        ensureDOM();
        revealDownload();
        downloadFinished = false;

        const download = document.getElementById('kuiDownload');
        const title = document.getElementById('kuiDownloadTitle');
        const detail = document.getElementById('kuiDetail');
        const restart = document.getElementById('kuiRestart');

        download.classList.remove('ready');
        download.classList.add('error');
        title.textContent = 'Update could not be downloaded';
        detail.textContent = String(message || 'An unknown updater error occurred.');
        restart.classList.add('kui-hidden');
    }

    function installUpdate() {
        const title = document.getElementById('kuiDownloadTitle');
        const detail = document.getElementById('kuiDetail');
        const restart = document.getElementById('kuiRestart');

        title.textContent = updateVersion
            ? `${versionLabel(updateVersion)} ready — Restarting...`
            : 'Update ready — Restarting...';
        detail.textContent = 'Installing the update and relaunching KaiLauncher.';
        restart.classList.add('kui-hidden');

        const result = api.installUpdate?.();
        if (result && typeof result.then === 'function') {
            result.then(response => {
                if (response && response.success === false) {
                    showError(response.error || 'Could not start the installer.');
                }
            }).catch(error => showError(error?.message || 'Could not start the installer.'));
        }
    }

    function init() {
        api.onUpdateAvailable?.(info => showPrompt(info?.version || null));

        api.onUpdateProgress?.(progress => {
            ensureDOM();
            revealDownload();
            setProgress(progress?.percent || 0);

            const download = document.getElementById('kuiDownload');
            const title = document.getElementById('kuiDownloadTitle');
            const detail = document.getElementById('kuiDetail');

            if (!downloadFinished) {
                download.classList.remove('ready', 'error');
                title.textContent = `Downloading ${versionLabel(updateVersion)}`;
            }

            const speed = Number(progress?.bytesPerSecond) || 0;
            const transferred = Number(progress?.transferred) || 0;
            const total = Number(progress?.total) || 0;
            detail.textContent = speed > 0
                ? `${formatBytes(speed)}/s · ${formatBytes(transferred)} of ${formatBytes(total)}`
                : 'Downloading update...';
        });

        api.onUpdateDownloaded?.(info => markDownloaded(info?.version || null));

        api.onUpdateError?.(info => showError(info?.message || null));
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
