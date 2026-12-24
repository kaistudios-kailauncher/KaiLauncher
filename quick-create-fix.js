(() => {
    console.log('[FIX] Script loaded!');
    
    // 1. Force-enable pointer events on the whole page
    const style = document.createElement('style');
    style.textContent = `
        body, body.app-starting, .app-shell, .titlebar, #quickActionButton {
            pointer-events: auto !important;
        }
        #quickActionButton {
            position: relative !important;
            z-index: 99999 !important;
            background: #ff0000 !important; /* TEMPORARY RED BACKGROUND */
            color: white !important;
        }
    `;
    document.head.appendChild(style);

    // 2. Wait for page to load, then attach direct clicks
    function setup() {
        const qa = document.getElementById('quickActionButton');
        const modal = document.getElementById('createGameModal');
        
        if (!qa || !modal) {
            setTimeout(setup, 100);
            return;
        }

        // Directly attach the event to the button, bypassing all other scripts
        qa.onclick = (e) => {
            e.preventDefault();
            console.log('[FIX] Quick Action clicked directly!');
            modal.classList.remove('hidden');
            modal.style.display = 'flex';
            modal.style.opacity = '1';
            modal.style.zIndex = '999999';
        };

        // Attach close buttons
        const closeBtn = document.getElementById('closeCreateGameButton');
        const cancelBtn = document.getElementById('cancelCreateGameButton');
        if (closeBtn) closeBtn.onclick = () => { modal.style.display = 'none'; };
        if (cancelBtn) cancelBtn.onclick = () => { modal.style.display = 'none'; };

        // Attach Loader Tiles
        document.querySelectorAll('.loader-tile').forEach(tile => {
            tile.onclick = (e) => {
                document.querySelectorAll('.loader-tile').forEach(t => t.classList.remove('selected'));
                tile.classList.add('selected');
            };
        });

        // Attach Create Button
        const createBtn = document.getElementById('createGameButton');
        if (createBtn) {
            createBtn.onclick = async () => {
                const name = document.getElementById('gameName')?.value || 'New Profile';
                const ver = document.getElementById('createMinecraftVersion')?.value;
                const loader = document.querySelector('.loader-tile.selected')?.dataset.loader || 'vanilla';
                const msg = document.getElementById('createGameMessage');
                
                if (!ver) return alert('Select a version');
                
                if (msg) msg.textContent = 'Installing...';
                createBtn.disabled = true;

                try {
                    const res = await window.kaiLauncher.createGameInstall({ mcVersion: ver, loader });
                    if (res.success) {
                        window.kaiProfileStore?.addProfile({
                            version: res.versionId || ver,
                            loader: loader,
                            name: name,
                            instance: 'profile-' + Date.now(),
                            isolated: true,
                            unique: true
                        });
                        if (msg) msg.textContent = 'Success!';
                        setTimeout(() => { modal.style.display = 'none'; }, 1000);
                    } else {
                        if (msg) msg.textContent = 'Error: ' + res.error;
                    }
                } catch (err) {
                    if (msg) msg.textContent = 'Error: ' + err.message;
                } finally {
                    createBtn.disabled = false;
                }
            };
        }
        
        console.log('[FIX] All buttons bound directly.');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setup);
    } else {
        setup();
    }
})();