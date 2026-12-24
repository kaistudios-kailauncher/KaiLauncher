(() => {
    if (!window.kaiLauncher) return;

    if (!document.getElementById('kaiLoaderSyncStyles')) {
        const style = document.createElement('style');
        style.id = 'kaiLoaderSyncStyles';
        style.textContent = `
            .kai-install-overlay {
                position: absolute; inset: 0; z-index: 100;
                background: rgba(20, 20, 25, 0.92); backdrop-filter: blur(8px);
                display: flex; flex-direction: column; align-items: center; justify-content: center;
                border-radius: 18px; opacity: 0; pointer-events: none; transition: opacity 0.2s ease;
            }
            .kai-install-overlay.active { opacity: 1; pointer-events: auto; }
            .kai-install-spinner {
                width: 44px; height: 44px; border: 3px solid rgba(255,255,255,0.1);
                border-top-color: var(--accent, #8b5cf6); border-radius: 50%;
                animation: kai-spin 1s linear infinite; margin-bottom: 16px;
            }
            @keyframes kai-spin { to { transform: rotate(360deg); } }
            .kai-install-text { color: #fff; font-weight: 800; font-size: 16px; margin-bottom: 6px; }
            .kai-install-sub { color: #aaa; font-size: 13px; margin-bottom: 20px; text-align: center; padding: 0 20px; min-height: 18px; }
            .kai-install-track { width: 70%; height: 8px; border-radius: 99px; background: rgba(255,255,255,0.1); overflow: hidden; }
            .kai-install-fill { height: 100%; width: 0%; border-radius: 99px; background: var(--accent, #8b5cf6); transition: width 0.2s ease; }
        `;
        document.head.appendChild(style);
    }

    if (!window.kaiLoaderProgressBound) {
        window.kaiLoaderProgressBound = true;
        window.kaiLauncher.onInstallProgress?.((data) => {
            const o = document.querySelector('.kai-install-overlay.active');
            if (!o) return;
            const fill = o.querySelector('.kai-install-fill');
            const status = o.querySelector('.kai-install-status');
            if (fill && typeof data.percent === 'number') {
                fill.style.width = `${Math.min(100, Math.max(0, data.percent))}%`;
            }
            if (status && data.status) status.textContent = data.status;
        });
    }

    function openModal() {
        const modal = document.getElementById('createGameModal');
        if (!modal) return;
        modal.classList.remove('hidden', 'modal-closing');
        modal.classList.add('modal-visible');
        modal.style.display = 'flex';
    }

    function closeModal() {
        const modal = document.getElementById('createGameModal');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('modal-visible', 'modal-closing');
        modal.style.display = '';
    }

    function setup() {
        const modal = document.getElementById('createGameModal');
        if (!modal) { setTimeout(setup, 100); return; }

        modal.querySelectorAll('.helper-text').forEach(el => {
            const t = (el.textContent || '').toLowerCase();
            if (t.includes('not connected') || t.includes('only vanilla') || t.includes('not supported')) {
                el.style.display = 'none';
            }
        });

        if (!window.kaiCreateGameBound) {
            window.kaiCreateGameBound = true;

            document.addEventListener('click', (e) => {
                if (e.target.closest('#quickActionButton')) {
                    e.preventDefault(); e.stopImmediatePropagation(); openModal(); return;
                }
                if (e.target.closest('#openCreateGameButton, #createGameToolbarButton')) {
                    e.preventDefault(); e.stopImmediatePropagation(); openModal(); return;
                }
                if (e.target.closest('#closeCreateGameButton, #cancelCreateGameButton')) {
                    e.preventDefault(); e.stopImmediatePropagation(); closeModal(); return;
                }
                if (e.target.id === 'createGameModal') {
                    closeModal(); return;
                }
                const tile = e.target.closest('.loader-tile');
                if (tile) {
                    e.stopPropagation();
                    modal.querySelectorAll('.loader-tile').forEach(t => t.classList.remove('selected'));
                    tile.classList.add('selected');
                    return;
                }
            }, true);
        }

        let overlay = modal.querySelector('.kai-install-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.className = 'kai-install-overlay';
            overlay.innerHTML = `
                <div class="kai-install-spinner"></div>
                <div class="kai-install-text kai-install-title">Preparing installation...</div>
                <div class="kai-install-sub kai-install-status">Please wait...</div>
                <div class="kai-install-track"><div class="kai-install-fill"></div></div>
            `;
            modal.style.position = modal.style.position || 'relative';
            modal.appendChild(overlay);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(setup, 100));
    } else {
        setTimeout(setup, 100);
    }
})();