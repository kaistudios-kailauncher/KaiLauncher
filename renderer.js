window.kaiDownloadToast = (() => {
    const STYLE_ID = 'kaiDownloadToastStyles';
    const CONTAINER_ID = 'kaiDownloadToastContainer';
    const toasts = new Map();

    function ensureStyles() {
        if (document.getElementById(STYLE_ID) || !document.head) return;

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            #${CONTAINER_ID} {
                position: fixed;
                right: 20px;
                bottom: 20px;
                z-index: 999999;
                display: flex;
                flex-direction: column;
                gap: 10px;
                width: min(340px, calc(100vw - 40px));
                pointer-events: none;
            }

            .kai-dl-toast {
                pointer-events: auto;
                padding: 13px 15px;
                color: var(--text-primary, #ffffff);
                background: var(--toast-bg, rgba(12, 12, 15, 0.72));
                backdrop-filter: blur(18px) saturate(150%);
                -webkit-backdrop-filter: blur(18px) saturate(150%);
                border: 1px solid var(--toast-border, rgba(255, 255, 255, 0.16));
                border-radius: 14px;
                box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
                transform: translateY(20px) scale(0.96);
                opacity: 0;
                transition: transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease;
                will-change: transform, opacity;
            }

            .kai-dl-toast.visible {
                transform: translateY(0) scale(1);
                opacity: 1;
            }

            .kai-dl-toast-top {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                margin-bottom: 4px;
            }

            .kai-dl-toast-title {
                font-size: 13px;
                font-weight: 700;
                color: var(--text-primary, #ffffff);
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .kai-dl-toast-percent {
                flex-shrink: 0;
                font-size: 12px;
                font-weight: 700;
                color: var(--accent, #ffffff);
                font-variant-numeric: tabular-nums;
            }

            .kai-dl-toast-status {
                font-size: 11px;
                color: var(--text-muted, #a1a1aa);
                margin-bottom: 9px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .kai-dl-toast-track {
                position: relative;
                width: 100%;
                height: 6px;
                border-radius: 999px;
                background: var(--border-subtle, rgba(255, 255, 255, 0.12));
                overflow: hidden;
            }

            .kai-dl-toast-bar {
                height: 100%;
                width: 0%;
                border-radius: inherit;
                background: var(--accent, #ffffff);
                transition: width 0.18s ease, background 0.2s ease;
            }

            .kai-dl-toast-bar.indeterminate {
                width: 45% !important;
                background: linear-gradient(
                    90deg,
                    transparent,
                    var(--accent, #ffffff),
                    transparent
                );
                animation: kaiToastShimmer 1.15s ease-in-out infinite;
            }

            .kai-dl-toast.done .kai-dl-toast-bar {
                background: linear-gradient(90deg, #10b981, #34d399);
            }

            .kai-dl-toast.error .kai-dl-toast-bar {
                background: linear-gradient(90deg, #ef4444, #f87171);
            }

            @keyframes kaiToastShimmer {
                0% { transform: translateX(-110%); }
                100% { transform: translateX(240%); }
            }
        `;
        document.head.appendChild(style);
    }

    function ensureContainer() {
        ensureStyles();
        if (!document.body) return null;

        let container = document.getElementById(CONTAINER_ID);
        if (!container) {
            container = document.createElement('div');
            container.id = CONTAINER_ID;
            document.body.appendChild(container);
        }
        return container;
    }

    function createToastEntry(id, title) {
        const container = ensureContainer();
        if (!container) return null;

        const el = document.createElement('div');
        el.className = 'kai-dl-toast';

        const top = document.createElement('div');
        top.className = 'kai-dl-toast-top';

        const titleEl = document.createElement('div');
        titleEl.className = 'kai-dl-toast-title';
        titleEl.textContent = title || 'Downloading';

        const percentEl = document.createElement('div');
        percentEl.className = 'kai-dl-toast-percent';
        percentEl.textContent = '0%';

        top.append(titleEl, percentEl);

        const statusEl = document.createElement('div');
        statusEl.className = 'kai-dl-toast-status';
        statusEl.textContent = 'Preparing download...';

        const track = document.createElement('div');
        track.className = 'kai-dl-toast-track';

        const bar = document.createElement('div');
        bar.className = 'kai-dl-toast-bar indeterminate';
        track.appendChild(bar);

        el.append(top, statusEl, track);
        container.appendChild(el);

        const entry = {
            id,
            el,
            titleEl,
            percentEl,
            statusEl,
            bar,
            timer: null,
            removeTimer: null
        };

        toasts.set(id, entry);
        return entry;
    }

    function showToast(entry) {
        if (!entry || entry.el.classList.contains('visible')) return;
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (entry.el.isConnected) entry.el.classList.add('visible');
            });
        });
    }

    function clearEntryTimers(entry) {
        if (!entry) return;
        if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = null;
        }
        if (entry.removeTimer) {
            clearTimeout(entry.removeTimer);
            entry.removeTimer = null;
        }
    }

    function isCompletionText(value) {
        const text = String(value ?? '').trim().replace(/[.!]+$/g, '').toLowerCase();
        if (!text) return false;
        return /^(?:completed?|done|downloaded|(?:download(?:ed)?|install(?:ation)?|installed)(?:[\s_-]+(?:completed?|done))?)$/.test(text);
    }

    function getOrCreate(id, title) {
        const key = String(id || 'default');
        let entry = toasts.get(key);
        if (!entry || !entry.el.isConnected) {
            entry = createToastEntry(key, title);
        } else if (title) {
            entry.titleEl.textContent = title;
        }
        if (!entry) return null;
        clearEntryTimers(entry);
        showToast(entry);
        return entry;
    }

    function scheduleDismiss(entry, delayMs) {
        if (!entry) return;
        clearEntryTimers(entry);
        entry.timer = setTimeout(() => {
            entry.timer = null;
            entry.el.classList.remove('visible');
            entry.removeTimer = setTimeout(() => {
                entry.removeTimer = null;
                entry.el.remove();
                if (toasts.get(entry.id) === entry) {
                    toasts.delete(entry.id);
                }
            }, 340);
        }, delayMs);
    }

    function start(id, title, statusText = 'Preparing download...') {
        const entry = getOrCreate(id, title);
        if (!entry) return;

        entry.el.classList.remove('done', 'error');
        entry.titleEl.textContent = title || 'Downloading';
        entry.statusEl.textContent = statusText || 'Preparing download...';
        entry.percentEl.textContent = '0%';
        entry.bar.classList.add('indeterminate');
        entry.bar.style.width = '0%';
    }

    function progress(id, percent, statusText, title) {
        const statusString = String(statusText ?? '').trim();
        const numeric = Number(percent);
        const hasNumeric = percent !== null && percent !== undefined && percent !== '' && Number.isFinite(numeric);

        // Completion events may arrive with percent omitted, with 100, or with
        // a status/message like "completed" / "Download completed.". Never let
        // the 99% streaming clamp hold a finished download at 99%.
        if ((hasNumeric && numeric >= 100) || isCompletionText(statusString)) {
            const finalStatus = isCompletionText(statusString) && !/^(?:completed?|done)$/i.test(statusString)
                ? statusString
                : 'Downloaded';
            complete(id, finalStatus, title);
            return;
        }

        const entry = getOrCreate(id, title);
        if (!entry) return;

        entry.el.classList.remove('done', 'error');
        if (statusString) entry.statusEl.textContent = statusString;

        if (hasNumeric && numeric > 0) {
            const clamped = Math.max(0, Math.min(99, Math.round(numeric)));
            entry.bar.classList.remove('indeterminate');
            entry.bar.style.width = `${clamped}%`;
            entry.percentEl.textContent = `${clamped}%`;
        } else {
            entry.bar.classList.add('indeterminate');
            entry.bar.style.width = '0%';
            entry.percentEl.textContent = '0%';
        }
    }

    function complete(id, statusText = 'Downloaded', title) {
        const entry = getOrCreate(id, title);
        if (!entry) return;

        const currentTitle = String(entry.titleEl.textContent || '').trim();
        if (!title && (!currentTitle || /^(?:downloading|preparing download)/i.test(currentTitle))) {
            entry.titleEl.textContent = 'Downloaded';
        }

        entry.el.classList.remove('error');
        entry.el.classList.add('done');
        entry.bar.classList.remove('indeterminate');
        entry.bar.style.width = '100%';
        entry.percentEl.textContent = '100%';
        entry.statusEl.textContent = statusText || 'Downloaded';
        scheduleDismiss(entry, 2500);
    }

    function error(id, errorText = 'Download failed.', title) {
        const entry = getOrCreate(id, title);
        if (!entry) return;

        const currentTitle = String(entry.titleEl.textContent || '').trim();
        if (!title && (!currentTitle || /^downloading$/i.test(currentTitle))) {
            entry.titleEl.textContent = 'Download failed';
        }

        entry.el.classList.remove('done');
        entry.el.classList.add('error');
        entry.bar.classList.remove('indeterminate');
        entry.statusEl.textContent = errorText || 'Download failed.';
        scheduleDismiss(entry, 3200);
    }

    function has(id) {
        return toasts.has(String(id || 'default'));
    }

    return { start, progress, complete, error, has };
})();

window.kaiMsLoginModal = (() => {
    let overlay = null;
    let titleEl, statusEl, iconEl, closeBtn;

    function ensureCreated() {
        if (overlay && overlay.isConnected) return overlay;

        if (!document.getElementById('kaiMsModalStyles')) {
            const st = document.createElement('style');
            st.id = 'kaiMsModalStyles';
            st.textContent = `
                @keyframes msModalSpin { to { transform: rotate(360deg); } }
                .kai-ms-spinner {
                    width: 22px; height: 22px;
                    border: 3px solid var(--accent-soft, rgba(255,255,255,0.18));
                    border-top-color: var(--accent, #ffffff);
                    border-radius: 50%;
                    animation: msModalSpin 0.8s linear infinite;
                    display: inline-block;
                }
            `;
            document.head.appendChild(st);
        }

        overlay = document.createElement('div');
        overlay.id = 'kaiMsLoginModal';
        overlay.style.cssText = `
            position: fixed; inset: 0; z-index: 999999;
            display: flex; align-items: center; justify-content: center;
            padding: 24px; background: rgba(0, 0, 0, 0.68);
            backdrop-filter: blur(18px) saturate(150%);
            -webkit-backdrop-filter: blur(18px) saturate(150%);
            opacity: 0; pointer-events: none;
            transition: opacity 0.28s ease;
        `;

        const card = document.createElement('div');
        card.style.cssText = `
            width: min(420px, 100%); padding: 30px 26px;
            background: var(--bg-modal, rgba(18, 18, 22, 0.94));
            border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.16));
            border-radius: 16px;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.5);
            color: var(--text-primary, #ffffff);
            transform: translateY(18px) scale(0.96);
            transition: transform 0.32s cubic-bezier(0.22, 1, 0.36, 1);
            display: flex; flex-direction: column; align-items: center; text-align: center;
        `;

        iconEl = document.createElement('div');
        iconEl.style.cssText = `
            width: 52px; height: 52px; border-radius: 50%;
            display: grid; place-items: center; font-size: 24px;
            margin-bottom: 16px; background: var(--accent-soft, rgba(255, 255, 255, 0.1));
            color: var(--accent, #ffffff); transition: all 0.25s ease;
        `;

        titleEl = document.createElement('h3');
        titleEl.style.cssText = `
            margin: 0 0 8px; font-size: 17px; font-weight: 800;
            color: var(--text-primary, #ffffff);
        `;

        statusEl = document.createElement('p');
        statusEl.style.cssText = `
            margin: 0 0 16px; font-size: 12px;
            color: var(--text-muted, #a1a1aa); line-height: 1.6;
        `;

        closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = 'Close';
        closeBtn.className = 'btn btn-secondary';
        closeBtn.style.cssText = 'display: none; width: 100%; min-height: 38px; border-radius: 10px; margin-top: 6px;';
        closeBtn.onclick = hide;

        card.append(iconEl, titleEl, statusEl, closeBtn);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
        return overlay;
    }

    function show(title, statusText) {
        ensureCreated();
        titleEl.textContent = title || 'Sign in with Microsoft';
        statusEl.textContent = statusText || 'Login screen opened in browser';
        iconEl.innerHTML = '<span class="kai-ms-spinner"></span>';
        iconEl.style.background = 'var(--accent-soft, rgba(255, 255, 255, 0.1))';
        iconEl.style.color = 'var(--accent, #ffffff)';
        closeBtn.style.display = 'none';
        overlay.style.pointerEvents = 'auto';
        overlay.style.opacity = '1';
        overlay.firstElementChild.style.transform = 'translateY(0) scale(1)';
    }

    function update(statusText) {
        if (!overlay) return;
        statusEl.textContent = statusText;
    }

    function success(msg, cb) {
        if (!overlay) return;
        iconEl.innerHTML = '✓';
        iconEl.style.background = 'rgba(16, 185, 129, 0.18)';
        iconEl.style.color = '#10b981';
        statusEl.textContent = msg || 'Account added';
        setTimeout(() => {
            hide();
            if (typeof cb === 'function') cb();
        }, 1400);
    }

    function error(errText) {
        if (!overlay) return;
        iconEl.innerHTML = '!';
        iconEl.style.background = 'rgba(239, 68, 68, 0.18)';
        iconEl.style.color = '#ef4444';
        statusEl.textContent = errText || 'Authentication canceled or failed.';
        closeBtn.style.display = 'block';
    }

    function hide() {
        if (!overlay) return;
        overlay.style.opacity = '0';
        overlay.firstElementChild.style.transform = 'translateY(18px) scale(0.96)';
        overlay.style.pointerEvents = 'none';
    }

    return { show, update, success, error, hide };
})();

window.kaiSkinDisplay = (() => {
    const api = window.kaiLauncher;
    const tCache = new Map();
    const sCache = new Map();

    // Bundled local default skin (64x64 classic Steve). Stored as a data URL so
    // skinview3d can load it from file:// with no network or CORS dependency.
    const DEFAULT_SKIN_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAHo0lEQVR4nO2aTYwcxRXHfzPqnp2ZntneYCeC1YYL5IAcEUNi2SGLyEr4EisHhFgkh9ywlIMPlnLgyJmDIw5ckBWRg3ESSw5SJBSJEDkfVlaLCQFLyEbkRJZBRqyzvTM9X92mc+ipmqqanu8eZpHmL1mu7nrdXf/3VbXzXoYhOHJ/OQLI5yya7RAxBmi2QzaPfXfg8y9e2coM+8Y8YY0ilM9ZlDoKEONaRxkCfrOtXTv5XHqrnCGyowiZhL+oNeXYzeV6yEOsEDd38JUwkgJq7VBaH7rhIK6/zhhJAU3F+mYoQLK7f11CYKgJ1YRnKgLAaye7upvLEdlRWuucGUbOAaq75zs5odYOWXZsvHabZccGkP9HdsS+H8xgyeliqAc0jWwvEqK4v+8HLDs2b23d0OROPPyQVMZBRkbd5yEm3GoHLOXixYv7JSPh1YyQEM+o7xFQzxCqXLMd8uEn1bmeE7LqAgV5cS+fs/BqDQBtG6y1QxkWh0t5SbrVDuR7zB3icCkvx+Ib6r15wVKzebMdSusIV1/K2fziiRPc+61vYhXLhPUqjVaA5+3x6t+3pTIoFaSVD5fy1DpKEPeEApdytlSAeZiaBzJH7i9Hpvt6tYYMgXMn13HdFQpL8XWj1U1snrfHy3++BsRWdUsFQA8jNSRUhUDsZf/6z//mHwJi4RAv9OzGcc6dXI9JuSs8c/4Sr107Ii3/u+tHeeb8JVx3hVY74NzJdc5uHNfIqe/0ag0ttKAbBvNG5vsPfiOCroW8WoMXTm1oQq67AsBf37sJwI8ffQiIPUDFS29exe2EgplUAekRIq8s5ey5J8HMg/fmIxGXZzeO4xSL1AKffT/gUNkmbGWI7Ii3tm7w8Le/A8D1jz/kpxs/kDK71XgrLNkOfr3OK1e3ZayrMS/CSr2etwKsn//oEXmSE+RLtgOOz261S7DVbHPjvx/TarZZyufk/h+2MpJ8LfApFR3ObhwH4lOiwOtbHxCEdwHIZrP87IffA+DFT7a+Yso6erT/2CMvaefXu7k/AOB5HgC3bt0abLF3340uXzqP5+3h1+tArFjXXWHz9C957MxfBj7+z3+/MPj9b7wRr8/3uXD1dRmem7/67USeNPQkKIi7rjvyS1XygDZOE6670vOtcTFUAYK4UMRBQLFcpu77QKwE4QWTYCYeIBZkhkAq8H2EvcUuNI0HZDaOXYgAWuEdlqx7sO2inKw1dliy7pFzAkKm1tjhnedL2gvD1VXwfS6/96ZcoOuusPnoKXAcrEolUR7AUrwsdF1wHH21HTl5//339fmjR7vjp54aKSdkBflRoSqoVFgDIFOtkqlWu0KOw+kH1qV7nn5gXSOTJI/jEK6uErpurJR+5E3cvh3/GybXBzIEVAsPumciU63y5f4+0NGm78dkXJfNxzexP/ootmZnzpS3KpWYsFiQ5xF2yMs50/K+H8v1W9QYSpjoR70giGPOtouSDMCX+/tdAp3FRuWyHFue1yN/d22t78JD1+11czEHuuVv3+4rOwg9CgiCugwJ4QFqHqg1dqRsUuhkqlXpBUlzg34kszyv6y0dXNh5R479eh2nWJTjHng35fyZAd/RvmneUGPctouaQqCrDDHOLkddl15e7r6ojxKyy8uafEZxeUB7xvK8nt1DXKtnAEF6kp0mMQRUJQgIb7DtojG/qxFXXV66tKEMTVEKNOt3nvW8PY20gPmHmHp/HEVkYbRk1w9RuayN1eyuubTvE5XLPfKJGDOTQzckxvUCy4x3AZHoxNywrVIlY1UqXeKmN6Aryox59UygKrOfZYX7Twpr5b6/AbD32RNA/zOBkOvFqURLSgLC/R0HlIOO9oxCOnRdjXw/i4ocIDCpIqzd3V3y+bxG0HEcfMMNfd+n2WySz+dxOlb1fZ/Hf5OTO0SsvAxQ63jUIVrhp1x/NiJY6x6ajv0+PqTFMg2uPb0rvcJSZEqFNTjxQc+iB8X5uDnAAmg2m5KcSVrMC5hjVe9qooQ4jEqFNdav1Ln2dLx9rl85RIs7muzGH8Vuk+H6s1XWrxzCLhQ1QsLigpy6A4j/+yXGBRZYYIEFFlggEQe6hQ2g+Pbbff+CrouTJoDjUFROl/Unnzzw3BZYYIEFFlhggfki9cOC2V9wp/Ea0C2ubm9vD/7mxYuR+B3x8j8uA/GPH2d+/aeZHGxm3u49TXm98lkl3cpyAmaugEnK68VymXq1yup9q8OFp8SB9ABxxhceMEtMHVf9+gvUuoLaX6BWlYKgztWf7KBB1PjNirCJEev/wzBSu/w4UCvHKtmkeoOcN2v8Kswq0QRVo0FIXQFJRMcpvVmVil5MAb3GmDJSzwGjkFW9xKzxhwCffz76By9e1H8vMH4XSEK9WpUhlIoCzB4i0UOQpAyzv+Bl76YuoNT41dK3Cr9e55y4eO65nlwwTstUah6gKkFNeGoyFHNqQdYk268fYNi9SZFKDjAt3dtDoM+VCmuUCmuJMmp5K6kfIO3y11eSBKF/bhi3xy/tU+HUIZDUXxAE9R7rDusv6HfgGbfaOy6mVoDZXwAxWZNwv/4Ck/igfoBZYGoFTNtfAMl5IK36/zCksgtM018ARa3Or8LsB1DHaeH/5actqe2IA5IAAAAASUVORK5CYII=';
    const DEF = DEFAULT_SKIN_DATA_URL;

    const loadImg = (src, useCors = false) => new Promise((res, rej) => {
        const i = new Image();
        if (useCors) i.crossOrigin = 'anonymous';
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('Could not load image.'));
        i.src = src;
    });

    // Slim (Alex) models leave the outer 2px of each arm unused; mirror the
    // skinview3d heuristic so the flat 2D fallback picks the right arm width.
    function isSlimTexture(img) {
        if (!img || img.height < 64) return false;
        try {
            const c = document.createElement('canvas');
            c.width = 64; c.height = 64;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (!ctx) return false;
            ctx.drawImage(img, 0, 0, 64, 64);
            const rects = [[50, 16, 2, 4], [54, 20, 2, 12], [42, 48, 2, 4], [46, 52, 2, 12]];
            const hasNonOpaque = ([x, y, w, h]) => {
                const data = ctx.getImageData(x, y, w, h).data;
                for (let i = 3; i < data.length; i += 4) {
                    if (data[i] !== 255) return true;
                }
                return false;
            };
            const isUniformOpaque = ([x, y, w, h], r, g, b) => {
                const data = ctx.getImageData(x, y, w, h).data;
                for (let i = 0; i < data.length; i += 4) {
                    if (data[i] !== r || data[i + 1] !== g || data[i + 2] !== b || data[i + 3] !== 255) return false;
                }
                return true;
            };
            if (rects.some(hasNonOpaque)) return true;
            if (rects.every(rect => isUniformOpaque(rect, 0, 0, 0))) return true;
            if (rects.every(rect => isUniformOpaque(rect, 255, 255, 255))) return true;
            return false;
        } catch {
            return false;
        }
    }

    async function textureFromUrl(url) {
        if (!url) return null;
        if (tCache.has(url)) return tCache.get(url);
        try {
            const r = await api?.getSkinTexture?.(url);
            if (r?.success && r.dataUrl) { tCache.set(url, r.dataUrl); return r.dataUrl; }
        } catch {}
        return null;
    }

    async function skinFromUuid(uuid) {
        if (!uuid) return { dataUrl: DEF, slim: false };
        const id = String(uuid).replace(/-/g, '').toLowerCase();
        if (sCache.has(id)) return sCache.get(id);
        try {
            const r = await api?.getPublicSkin?.(id);
            if (r?.success && r.dataUrl) {
                const v = { dataUrl: r.dataUrl, slim: Boolean(r.slim) };
                sCache.set(id, v);
                return v;
            }
        } catch {}
        return { dataUrl: DEF, slim: false };
    }

    async function drawHead(canvas, url) {
        if (!canvas) return false;
        try {
            const img = await loadImg(url || DEF);
            canvas.width = 64; canvas.height = 64;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, 64, 64);
            ctx.drawImage(img, 8, 8, 8, 8, 4, 4, 56, 56);
            if (img.height >= 32) ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
            return true;
        } catch { return false; }
    }

    async function drawBody(box, url, slim = null) {
        if (!box) return false;
        try {
            const src = url || DEF;
            let img;
            try {
                img = await loadImg(src, /^https?:/i.test(src));
            } catch (error) {
                if (src === DEF) throw error;
                img = await loadImg(DEF);
            }
            const isSlim = typeof slim === 'boolean' ? slim : isSlimTexture(img);
            const c = document.createElement('canvas');
            c.width = 128; c.height = 256;
            c.style.cssText = 'height:86%;max-height:100%;width:auto;max-width:100%;image-rendering:pixelated;filter:drop-shadow(0 14px 22px rgba(0,0,0,.5))';
            const ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            const aw = isSlim ? 3 : 4, is64 = img.height >= 64;
            ctx.drawImage(img, 8, 8, 8, 8, 32, 8, 64, 64);
            ctx.drawImage(img, 40, 8, 8, 8, 28, 4, 72, 72);
            ctx.drawImage(img, 20, 20, 8, 12, 32, 72, 64, 96);
            ctx.drawImage(img, 44, 20, aw, 12, 32 - aw * 8, 72, aw * 8, 96);
            ctx.drawImage(img, is64 ? 36 : 44, is64 ? 52 : 20, aw, 12, 96, 72, aw * 8, 96);
            ctx.drawImage(img, 4, 20, 4, 12, 32, 168, 32, 84);
            ctx.drawImage(img, is64 ? 20 : 4, is64 ? 52 : 20, 4, 12, 64, 168, 32, 84);
            box.replaceChildren(c);
            return true;
        } catch { return false; }
    }

    return { textureFromUrl, skinFromUuid, drawHead, drawBody, defaultSkin: DEF };
})();

(() => {
    'use strict';

    const api = window.kaiLauncher;
    const $ = id => document.getElementById(id);

    let minecraftVersions = [];
    let launcherProfiles = [];
    let activeProfileId = null;
    let startupAuthRequest = 0;
    const startupStartedAt = performance.now();

    function updateStartupSplash(percent, status) {
        const fill = $('startupProgressFill');
        const value = $('startupProgressValue');
        const label = $('startupStatus');
        const progress = document.querySelector('.startup-progress-track');
        if (fill) fill.style.width = `${percent}%`;
        if (value) value.textContent = `${percent}%`;
        if (label) label.textContent = status;
        if (progress) progress.setAttribute('aria-valuenow', String(percent));
    }

    function runStartupCheck(label, task, timeoutMs = 3500) {
        return new Promise(resolve => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                console.warn(`[Startup] ${label} timed out after ${timeoutMs}ms.`);
                resolve({ timedOut: true });
            }, timeoutMs);

            Promise.resolve().then(task).then(result => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve({ result });
            }).catch(error => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                console.warn(`[Startup] ${label} check failed:`, error);
                resolve({ error });
            });
        });
    }

    async function finishStartupSplash() {
        updateStartupSplash(100, 'Ready');
        const remaining = Math.max(0, 1200 - (performance.now() - startupStartedAt));
        if (remaining) await new Promise(resolve => setTimeout(resolve, remaining));

        document.body.classList.remove('app-starting');
        document.body.classList.add('app-ready');

        const splash = $('startupSplash');
        if (!splash) return;
        splash.classList.add('is-exiting');
        await new Promise(resolve => setTimeout(resolve, 420));
        splash.style.pointerEvents = 'none';
        splash.remove();
    }

async function loadLauncherProfiles() {
    try {
        const result = await api.loadProfiles();

        if (!result?.success) {
            throw new Error(result?.error || 'Could not load profiles.');
        }

        launcherProfiles = result.profiles || [];

        if (!activeProfileId && launcherProfiles.length) {
            activeProfileId = launcherProfiles[0].id;
        }

        renderLauncherProfiles();
    } catch (error) {
        console.error('Profiles loading error:', error);

        launcherProfiles = [];
        renderLauncherProfiles();
    }
}

// ========================================
// MODPACK LOGO (profile.iconUrl / iconPath) BACKFILL
// ========================================

const modpackIconBackfillInFlight = new Set();
const modpackIconAttempted = new Set();

function isModpackProfile(profile) {
    if (!profile) return false;

    const loader = String(profile.loader || '').trim().toLowerCase();
    const source = String(profile.source || '').trim().toLowerCase();
    const instanceId = String(profile.instance || profile.instanceId || '').trim();

    // Only profiles actually imported from Modrinth / .mrpack count as
    // modpacks. A Fabric/Forge/Quilt/NeoForge/OptiFine/LabyMod profile is a
    // loader profile and must keep its official built-in icon.
    return loader === 'modpack'
        || loader === 'mrpack'
        || source === 'modrinth'
        || source === 'mrpack'
        || instanceId.startsWith('mp-');
}

async function fetchModrinthModpackIconUrl(profile) {
    // Resolve icons ONLY by an explicit Modrinth project id. Never search by
    // profile name: imported packs often have custom names and the first
    // search hit used to attach unrelated project icons.
    const projectId = profile?.modrinthProjectId || null;
    if (!projectId) return null;

    if (typeof api?.getModrinthProject === 'function') {
        try {
            const projectRes = await api.getModrinthProject(projectId);
            if (projectRes?.success && typeof projectRes.project?.icon_url === 'string' && projectRes.project.icon_url.trim()) {
                return {
                    iconUrl: projectRes.project.icon_url.trim(),
                    projectId: projectRes.project.id || projectId,
                    slug: projectRes.project.slug || null
                };
            }
        } catch { /* fall through */ }
    }

    try {
        const response = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}`, {
            headers: { 'User-Agent': 'KaiLauncher/1.0 (Modrinth integration)' }
        });
        if (response.ok) {
            const project = await response.json();
            if (typeof project?.icon_url === 'string' && project.icon_url.trim()) {
                return {
                    iconUrl: project.icon_url.trim(),
                    projectId: project.id || projectId,
                    slug: project.slug || null
                };
            }
        }
    } catch { /* ignore */ }

    return null;
}

async function backfillModpackIconUrl(profile, iconImg, iconBox) {
    const profileId = profile.id;
    if (!profileId || modpackIconBackfillInFlight.has(profileId)) return;
    if (modpackIconAttempted.has(profileId)) return;

    modpackIconAttempted.add(profileId);
    modpackIconBackfillInFlight.add(profileId);

    try {
        const found = await fetchModrinthModpackIconUrl(profile);
        const updates = { iconUrlChecked: true };

        if (found?.iconUrl) {
            updates.iconUrl = found.iconUrl;
            if (found.projectId) updates.modrinthProjectId = found.projectId;
            if (found.slug) updates.modrinthSlug = found.slug;

            if (typeof api?.saveModrinthIcon === 'function') {
                try {
                    const cacheResult = await api.saveModrinthIcon(
                        found.iconUrl,
                        found.projectId || null
                    );
                    if (cacheResult?.success) {
                        if (cacheResult.iconPath) {
                            updates.iconPath = cacheResult.iconPath;
                        }
                        if (cacheResult.iconData) {
                            updates.iconData = cacheResult.iconData;
                        }
                    }
                } catch (cacheError) {
                    console.warn('[Profiles] Could not cache modpack icon:', cacheError.message);
                }
            }
        }

        if (typeof api.updateProfile === 'function') {
            await api.updateProfile(profileId, updates);
        }

        const current = launcherProfiles.find(item => item.id === profileId);
        if (current) Object.assign(current, updates);

        if (found?.iconUrl && iconImg && iconBox && iconBox.isConnected) {
            const updatedProfile = current || profile;
            applyProfileIcon(updatedProfile, iconImg, iconBox);
        }
    } catch (error) {
        console.warn('[Profiles] Modpack icon backfill failed:', error.message);
    } finally {
        modpackIconBackfillInFlight.delete(profileId);
    }
}

(function injectModpackLogoStyles() {
    if (document.getElementById('kaiModpackLogoStyles')) return;

    const style = document.createElement('style');
    style.id = 'kaiModpackLogoStyles';
    style.textContent = `
.instance-icon.has-custom-logo {
    padding: 0;
    overflow: hidden;
    border-radius: 10px;
}
.instance-loader-image.modpack-logo {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 10px;
    display: block;
}
`;
    document.head.appendChild(style);
})();

function applyProfileIcon(profile, iconImg, iconBox) {
    if (!iconImg || !iconBox) return;

    console.log('[ICON DEBUG]', profile?.name, Boolean(profile?.iconData), profile?.iconUrl);

    const loaderKey = String(profile?.loader || 'vanilla').toLowerCase();
    const loaderIcon = LOADER_ICONS[loaderKey] || LOADER_ICONS.vanilla;

    iconImg.onload = null;
    iconImg.onerror = null;
    iconImg.style.width = '';
    iconImg.style.height = '';
    iconImg.style.objectFit = '';
    iconImg.style.borderRadius = '';
    iconImg.style.display = '';
    iconImg.classList.remove('modpack-logo');
    iconBox.classList.remove('has-custom-logo');
    iconImg.alt = `${loaderKey} icon`;
    iconImg.src = loaderIcon;

    // Loader profiles always show the official built-in loader icon. Only
    // true modpack profiles may replace it with their Modrinth project logo.
    const customIcon = isModpackProfile(profile)
        ? (profile?.iconData || profile?.iconUrl || profile?.iconPath || profile?.icon || null)
        : null;

    if (!customIcon) return;

    const preload = new Image();
    preload.onload = () => {
        const customImg = document.createElement('img');
        customImg.className = 'instance-loader-image modpack-logo';
        customImg.alt = '';
        customImg.draggable = false;
        customImg.style.width = '100%';
        customImg.style.height = '100%';
        customImg.style.objectFit = 'cover';
        customImg.style.borderRadius = 'inherit';
        customImg.style.display = 'block';
        customImg.src = customIcon;

        iconBox.classList.add('has-custom-logo');
        iconBox.replaceChildren(customImg);
    };
    preload.onerror = () => {
        // Leave original loader icon untouched.
    };
    preload.src = customIcon;
}

function renderLauncherProfiles() {
    const container = $('instancesList');
    if (!container) return;

    container.replaceChildren();

    if (!launcherProfiles.length) {
        const empty = document.createElement('p');
        empty.className = 'message-text';
        empty.textContent = 'No profiles yet. Click Create Game to make one.';
        container.appendChild(empty);
        return;
    }

    launcherProfiles.forEach(profile => {
        const card = document.createElement('div');
        card.className = 'instance-card';
        card.dataset.profileId = profile.id;
        card.style.cursor = 'pointer';
        card.style.border = profile.id === activeProfileId
            ? '1px solid var(--accent)'
            : '';

        const loaderKey = String(profile.loader || 'vanilla').toLowerCase();
        const profileIconData = typeof profile.iconData === 'string' && profile.iconData.startsWith('data:image/')
            ? profile.iconData
            : null;
        const localIconPath = profile.iconPath || profile.icon || null;

        const iconBox = document.createElement('div');
        iconBox.className = 'instance-icon';

        const iconImg = document.createElement('img');
        iconImg.className = 'instance-loader-image';
        iconImg.alt = `${loaderKey} icon`;
        iconImg.draggable = false;

        iconBox.appendChild(iconImg);

        applyProfileIcon(profile, iconImg, iconBox);

        if (!profile.iconUrl && !localIconPath && !profileIconData && !profile.iconUrlChecked &&
            isModpackProfile(profile) && profile.modrinthProjectId) {
            backfillModpackIconUrl(profile, iconImg, iconBox);
        }

        const details = document.createElement('div');
        details.className = 'instance-details';

        const name = document.createElement('strong');
        name.textContent = profile.name;

        const version = document.createElement('span');
        version.textContent = `Minecraft ${profile.minecraftVersion || 'Unknown'}`;

        const loader = document.createElement('span');
        loader.textContent = `Loader: ${profile.loader || 'Vanilla'}`;

        details.append(name, version, loader);

        const status = document.createElement('span');
        status.className = 'instance-status';
        status.textContent = profile.id === activeProfileId
            ? 'Selected'
            : 'Select';

        card.append(iconBox, details, status);

        card.addEventListener('click', () => {
            activeProfileId = profile.id;
            // Launch the actual installed version JSON (loader/modpack version
            // id), not the base Minecraft version used to create the profile.
            selectedVersionId = profile.versionId || profile.version || profile.minecraftVersion || selectedVersionId;
            updateVersionLabels();
            renderLauncherProfiles();
        });

        container.appendChild(card);
    });
}
    let installedMinecraftVersions = [];
    let selectedVersionId = '';
    async function loadInstalledMinecraftVersions() {
    const container = document.getElementById('instancesList');

    if (!container) return;

    try {
        const result = await api.getInstalledMinecraftVersions();

        if (!result || !result.success) {
            throw new Error(result?.error || 'Failed to load installed versions');
        }

        installedMinecraftVersions = result.versions || [];

        renderInstalledMinecraftVersions();
    } catch (error) {
        console.error('Installed versions error:', error);

        container.innerHTML = `
            <div class="instance-card">
                <div class="instance-details">
                    <strong>Unable to load installed versions</strong>
                    <span>${error.message}</span>
                </div>
            </div>
        `;
    }
}

function renderInstalledMinecraftVersions() {
    const container = document.getElementById('instancesList');

    if (!container) return;

    if (!installedMinecraftVersions.length) {
        container.innerHTML = `
            <div class="instance-card">
                <div class="instance-details">
                    <strong>No installed versions yet</strong>
                    <span>Download a version from Version Library.</span>
                </div>
            </div>
        `;
        return;
    }

    container.innerHTML = installedMinecraftVersions.map(version => `
        <div class="instance-card" data-version-id="${version.id}">
            <div class="instance-icon">
                <img
                    class="instance-loader-image"
                    src="./assets/loaders/vanilla.png"
                    alt="Minecraft"
                >
            </div>

            <div class="instance-details">
                <strong>Minecraft Java Edition</strong>
                <span>Version ${version.id}</span>
                <div class="instance-meta">
                    <span>${version.type || 'release'}</span>
                    <span class="meta-separator">•</span>
                    <span>Installed</span>
                </div>
            </div>

            <span class="instance-status">Ready</span>
        </div>
    `).join('');

    container.querySelectorAll('[data-version-id]').forEach(card => {
        card.addEventListener('click', () => {
            const versionId = card.dataset.versionId;
            selectedVersionId = versionId;

            const versionSelect = document.getElementById('version');

            if (versionSelect) {
                versionSelect.value = versionId;
            }

            if (typeof updateVersionLabels === 'function') {
                updateVersionLabels();
            }
        });
    });
}
    let ram = 4;
    let authenticated = false;
    let previewMode = false;
    let isInstalling = false;
    let isLaunching = false;
    let isDetectingJava = false;

    // Skins & Capes state
    let skinProfile = null;
    let isLoadingSkinProfile = false;
    let isUploadingSkin = false;
    let skinViewer = null;
    let skinResizeObserver = null;
    let skinIdleAnimationFrame = null;
    let avatarToken = 0;
    let previewToken = 0;
    let currentAccountUuid = null;
    let currentAccountUsername = '';

    let launcherSettings = {
        gameDirectory: '',
        ram: 4,
        resolution: '1280x720',
        fullscreen: false,
        appVersion: ''
    };

    const themes = {
        monochrome: {
            name: 'Black + White',
            themeColor: '#0a0a0c'
        },
        purple: {
            name: 'Purple + Black',
            themeColor: '#101018'
        },
        white: {
            name: 'White + Black',
            themeColor: '#eeeeee'
        },
        original: {
            name: 'Green',
            themeColor: '#16181c'
        },
        neon: {
            name: 'Neon',
            themeColor: '#080d18'
        },
        'cyan-pulse': {
            name: 'Cyan Pulse',
            themeColor: '#070d14'
        },
        'crimson-night': {
            name: 'Crimson Night',
            themeColor: '#0c080a'
        },
        'sunset-amber': {
            name: 'Sunset Amber',
            themeColor: '#0d0a07'
        },
        'sakura-dusk': {
            name: 'Sakura Dusk',
            themeColor: '#0e090d'
        },
        'oceanic-cobalt': {
            name: 'Oceanic Cobalt',
            themeColor: '#070b14'
        },
        'nether-gold': {
            name: 'Nether Gold',
            themeColor: '#0d0907'
        },
        'enderman-void': {
            name: 'Enderman Void',
            themeColor: '#07050c'
        },
        'arctic-frost': {
            name: 'Arctic Frost',
            themeColor: '#eef4f8'
        },
        'copper-forge': {
            name: 'Copper Forge',
            themeColor: '#080d0c'
        },
        'nordic-slate': {
            name: 'Nordic Slate',
            themeColor: '#0e1319'
        }
    };

    const ALLOWED_RESOLUTIONS = [
        '854x480',
        '1280x720',
        '1600x900',
        '1920x1080'
    ];

    let previewThemeId = 'monochrome';
    let committedThemeId = 'monochrome';
    let startupThemeSelection = true;
    let authCheckStarted = false;

    function setText(id, value) {
        const el = $(id);
        if (el) el.textContent = value ?? '';
    }

    function showMessage(id, message) {
        setText(id, message);
    }

    function setButtonState(id, disabled, text) {
        const button = $(id);
        if (!button) return;

        button.disabled = disabled;

        if (text !== undefined) {
            button.textContent = text;
        }
    }

    function getFirstElement(ids) {
        for (const id of ids) {
            const element = $(id);
            if (element) return element;
        }

        return null;
    }

    function setFirstText(ids, value) {
        const element = getFirstElement(ids);
        if (element) element.textContent = value ?? '';
    }

    function setFirstValue(ids, value) {
        const element = getFirstElement(ids);
        if (element) element.value = value ?? '';
    }

    function getFirstValue(ids, fallback = '') {
        const element = getFirstElement(ids);
        return element ? element.value : fallback;
    }

    function setFirstChecked(ids, value) {
        const element = getFirstElement(ids);
        if (element) element.checked = Boolean(value);
    }

    function getFirstChecked(ids, fallback = false) {
        const element = getFirstElement(ids);
        return element ? element.checked : fallback;
    }

    // ========================================
    // INSTANCE LOADER ICON FIX
    // ========================================

    const LOADER_ICONS = {
        vanilla: './assets/loaders/vanilla.png',
        forge: './assets/loaders/images (1).png',
        fabric: './assets/loaders/636829723898798601.png',
        quilt: './assets/loaders/images.png',
        neoforge: './assets/loaders/173360952.png',
        neoforged: './assets/loaders/173360952.png',
        optifine: './assets/loaders/4V3EDj0x_400x400.png',
        labymod: './assets/loaders/51895430-6193cf00-23aa-11e9-9ca5-eecb7904fb41.png'
    };

    function setupInstanceLoaderIcons() {
        const iconContainer = document.querySelector(
            '.instance-card .instance-icon'
        );

        if (!iconContainer) return;

        const image = document.createElement('img');
        image.src = LOADER_ICONS.vanilla;
        image.alt = 'Vanilla Minecraft';
        image.draggable = false;

        image.style.width = '100%';
        image.style.height = '100%';
        image.style.objectFit = 'contain';
        image.style.display = 'block';

        image.onerror = () => {
            image.remove();
            iconContainer.textContent = 'M';
        };

        iconContainer.textContent = '';
        iconContainer.style.display = 'grid';
        iconContainer.style.placeItems = 'center';
        iconContainer.style.padding = '7px';
        iconContainer.style.overflow = 'hidden';

        iconContainer.appendChild(image);
    }

    // ========================================
    // THEME-COLORED LOGO ACCENT
    // ========================================

    const launcherLogoSource = new Image();
    let launcherLogoCanvas = null;
    let launcherLogoPixels = null;
    let launcherLogoLoading = false;
    let launcherLogoAccent = '';

    function parseThemeRgb(color) {
        const hex = String(color || '').trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i);
        if (hex) {
            const value = hex[1].length === 3
                ? hex[1].split('').map(channel => channel + channel).join('')
                : hex[1];
            return [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16));
        }
        const rgb = String(color || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
        return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
    }

    function rgbToHsl(red, green, blue) {
        const r = red / 255, g = green / 255, b = blue / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const delta = max - min;
        const lightness = (max + min) / 2;
        if (!delta) return { h: 0, s: 0, l: lightness };
        const saturation = delta / (1 - Math.abs(2 * lightness - 1));
        let hue = max === r ? 60 * (((g - b) / delta) % 6)
            : max === g ? 60 * ((b - r) / delta + 2)
                : 60 * ((r - g) / delta + 4);
        if (hue < 0) hue += 360;
        return { h: hue, s: saturation, l: lightness };
    }

    function hslToRgb(hue, saturation, lightness) {
        const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
        const section = hue / 60;
        const secondary = chroma * (1 - Math.abs(section % 2 - 1));
        const offset = lightness - chroma / 2;
        const channels = section < 1 ? [chroma, secondary, 0]
            : section < 2 ? [secondary, chroma, 0]
                : section < 3 ? [0, chroma, secondary]
                    : section < 4 ? [0, secondary, chroma]
                        : section < 5 ? [secondary, 0, chroma]
                            : [chroma, 0, secondary];
        return channels.map(channel => Math.round((channel + offset) * 255));
    }

    function updateThemedLauncherLogos() {
        const logos = [...document.querySelectorAll('img[data-kai-theme-logo]')];
        if (!logos.length) return;

        if (!launcherLogoPixels) {
            if (launcherLogoLoading) return;
            launcherLogoLoading = true;
            launcherLogoSource.onload = () => {
                launcherLogoCanvas = document.createElement('canvas');
                launcherLogoCanvas.width = launcherLogoSource.naturalWidth;
                launcherLogoCanvas.height = launcherLogoSource.naturalHeight;
                const context = launcherLogoCanvas.getContext('2d', { willReadFrequently: true });
                context.drawImage(launcherLogoSource, 0, 0);
                launcherLogoPixels = new Uint8ClampedArray(
                    context.getImageData(0, 0, launcherLogoCanvas.width, launcherLogoCanvas.height).data
                );
                launcherLogoLoading = false;
                updateThemedLauncherLogos();
            };
            launcherLogoSource.onerror = () => { launcherLogoLoading = false; };
            launcherLogoSource.src = './assets/logo.png';
            return;
        }

        const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
        const target = parseThemeRgb(accent);
        if (!target || (accent === launcherLogoAccent && logos.every(logo => logo.dataset.kaiThemeLogoAccent === accent))) return;

        const targetHsl = rgbToHsl(...target);
        const pixels = new Uint8ClampedArray(launcherLogoPixels);
        for (let index = 0; index < pixels.length; index += 4) {
            if (pixels[index + 3] < 16) continue;
            const red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2];
            if (blue <= red) continue;
            const source = rgbToHsl(red, green, blue);
            if (source.s < .28 || source.h < 165 || source.h > 235) continue;
            const recolored = hslToRgb(targetHsl.h, Math.min(targetHsl.s, source.s), source.l);
            pixels[index] = recolored[0];
            pixels[index + 1] = recolored[1];
            pixels[index + 2] = recolored[2];
        }

        const outputCanvas = document.createElement('canvas');
        outputCanvas.width = launcherLogoCanvas.width;
        outputCanvas.height = launcherLogoCanvas.height;
        const outputContext = outputCanvas.getContext('2d');
        const output = outputContext.createImageData(outputCanvas.width, outputCanvas.height);
        output.data.set(pixels);
        outputContext.putImageData(output, 0, 0);
        const themedLogo = outputCanvas.toDataURL('image/png');
        logos.forEach(logo => {
            logo.src = themedLogo;
            logo.dataset.kaiThemeLogoAccent = accent;
        });
        launcherLogoAccent = accent;
    }

    // ========================================
    // THEMES
    // ========================================

    function applyTheme(themeId) {
        const validId = themes[themeId] ? themeId : 'monochrome';
        const theme = themes[validId];
        const root = document.documentElement;

        root.dataset.theme = validId;
        updateThemedLauncherLogos();

        setText('currentThemeName', theme.name);

        document.querySelectorAll('[data-theme-choice]').forEach(button => {
            const selected = button.dataset.themeChoice === validId;
            button.classList.toggle('theme-selected', selected);
            button.setAttribute('aria-pressed', String(selected));
        });

        const meta = document.querySelector('meta[name="theme-color"]');

        if (meta) meta.content = theme.themeColor;
    }

    function previewTheme(themeId) {
        if (!themes[themeId]) return;

        previewThemeId = themeId;
        applyTheme(themeId);

        setText(
            'themePreviewStatus',
            `${themes[themeId].name} preview active`
        );
    }

    async function confirmThemeSelection() {
        if (!themes[previewThemeId]) return;

        committedThemeId = previewThemeId;

        try {
            localStorage.setItem('kaiLauncherTheme', committedThemeId);
            localStorage.setItem('kaiLauncherOnboardingComplete', 'true');
        } catch (error) {
            console.warn('Could not save theme preference:', error);
        }

        applyTheme(committedThemeId);
        $('themePicker')?.classList.add('hidden');
        refreshSettingsResetStates();

        startupThemeSelection = false;
        document.body.classList.remove('theme-selecting');

        showMessage(
            'message',
            `${themes[committedThemeId].name} theme selected.`
        );

        if (!authCheckStarted) {
            authCheckStarted = true;
            await refreshAuthStatus();
        }
    }

    function closeThemePicker() {
        if (startupThemeSelection) return;

        previewThemeId = committedThemeId;
        applyTheme(committedThemeId);

        $('themePicker')?.classList.add('hidden');
    }

    function setupThemeSystem() {
        let saved = null;
        let onboardingComplete = false;

        try {
            saved = localStorage.getItem('kaiLauncherTheme');

            onboardingComplete =
                localStorage.getItem('kaiLauncherOnboardingComplete') === 'true';
        } catch (error) {
            console.warn('Could not read saved preferences:', error);
        }

        committedThemeId = themes[saved] ? saved : 'monochrome';
        previewThemeId = committedThemeId;

        startupThemeSelection = !onboardingComplete;

        applyTheme(previewThemeId);

        const picker = $('themePicker');

        if (!picker) {
            console.error('Theme picker element not found.');
            return;
        }

        if (onboardingComplete) {
            picker.classList.add('hidden');
            document.body.classList.remove('theme-selecting');
        } else {
            document.body.classList.add('theme-selecting');
            picker.classList.remove('hidden');
        }

        document.querySelectorAll('[data-theme-choice]').forEach(button => {
            button.addEventListener('click', () => {
                previewTheme(button.dataset.themeChoice);
            });
        });

        $('selectThemeButton')?.addEventListener(
            'click',
            confirmThemeSelection
        );

        $('openThemePicker')?.addEventListener('click', () => {
            startupThemeSelection = false;
            previewThemeId = committedThemeId;

            applyTheme(committedThemeId);

            setText(
                'themePreviewStatus',
                'Select a theme to preview it.'
            );

            picker.classList.remove('hidden');
        });

        $('closeThemePicker')?.addEventListener(
            'click',
            closeThemePicker
        );

        picker.addEventListener('click', event => {
            if (event.target === picker) closeThemePicker();
        });

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') closeThemePicker();
        });
    }

    // ========================================
    // NAVIGATION
    // ========================================

    function showPage(pageName) {
        document.querySelectorAll('.page').forEach(page => {
            page.classList.toggle('active', page.id === pageName);
        });

        document.querySelectorAll('[data-page]').forEach(button => {
            button.classList.toggle(
                'active',
                button.dataset.page === pageName
            );
        });

        document.querySelectorAll('.nav-item[data-page]').forEach(button => {
            button.classList.toggle(
                'active',
                button.dataset.page === pageName
            );
        });

        if (pageName === 'settings') {
            refreshSettingsInformation();
            renderMsAccountsList();
        }

        if (pageName === 'skins') {
            refreshSkinProfile();
        }
        if (pageName === 'friends') {
            window.kaiFriendsView?.open();
        }
        if (pageName === 'profiles') {
            window.renderProfiles?.();
        }

        // Run the shared Home/Profiles game-button sync right after switching
        // tabs so a live game immediately shows Close Game.
        if (pageName === 'home' || pageName === 'profiles') {
            window.kaiSyncGameUI?.();
        }
    }

    function setupNavigation() {
        document.querySelectorAll('[data-page]').forEach(button => {
            button.addEventListener('click', () => {
                showPage(button.dataset.page);

                if (button.dataset.page === 'java') {
                    detectJava();
                }
            });
        });
    }

    // ========================================
    // WINDOW CONTROLS
    // ========================================

    function setupWindowControls() {
        $('minimizeButton')?.addEventListener(
            'click',
            () => api?.minimizeWindow()
        );

        $('maximizeButton')?.addEventListener(
            'click',
            () => api?.maximizeWindow()
        );

        $('closeButton')?.addEventListener(
            'click',
            () => api?.closeWindow()
        );

        $('startupMinimizeButton')?.addEventListener('click', () => api?.minimizeWindow());
        $('startupMaximizeButton')?.addEventListener('click', () => api?.maximizeWindow());
        $('startupCloseButton')?.addEventListener('click', () => api?.closeWindow());
    }

    // ========================================
    // AUTHENTICATION
    // ========================================

    function showLoginScreen(show) {
        const login = $('loginScreen');

        if (!login) return;

        if (show) {
            login.classList.remove('hidden');
            document.body.classList.add('login-required');

            requestAnimationFrame(() => {
                login.classList.add('screen-visible');
            });
        } else {
            login.classList.remove('screen-visible');
            document.body.classList.remove('login-required');
            login.classList.add('hidden');
        }
    }

function renderProfileAvatar(skinUrl, options = {}) {
    const avatar = $('profileAvatar');
    if (!avatar) return;

    const token = ++avatarToken;
    const fallback = avatar.dataset.fallback || 'K';
    const display = window.kaiSkinDisplay;

    const showFallback = () => {
        avatar.replaceChildren();
        avatar.textContent = fallback;
        avatar.style.background = '';
        avatar.style.overflow = '';
    };

    showFallback();

    if ((!skinUrl && !options.uuid) || !display) return;

    (async () => {
        let dataUrl = skinUrl ? await display.textureFromUrl(skinUrl) : null;

        if (!dataUrl && options.uuid) {
            dataUrl = (await display.skinFromUuid(options.uuid))?.dataUrl || null;
        }

        if (token !== avatarToken || !dataUrl) return;

        const canvas = document.createElement('canvas');

        canvas.setAttribute('aria-hidden', 'true');
        Object.assign(canvas.style, {
            width: '100%',
            height: '100%',
            display: 'block',
            imageRendering: 'pixelated',
            borderRadius: 'inherit'
        });

        if (!(await display.drawHead(canvas, dataUrl)) || token !== avatarToken) return;

        avatar.replaceChildren(canvas);
        avatar.style.overflow = 'hidden';
        avatar.style.background = 'transparent';
    })();
}

    const ACTIVE_ACCOUNT_STORAGE_KEY = 'kaiLauncherActiveAccountUuid';

    function normalizeAccountUuid(value) {
        return typeof value === 'string'
            ? value.replace(/-/g, '').trim().toLowerCase()
            : '';
    }

    function saveActiveAccountUuidToStorage(uuid) {
        try {
            if (uuid) {
                localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, uuid);
            } else {
                localStorage.removeItem(ACTIVE_ACCOUNT_STORAGE_KEY);
            }
        } catch (error) {
            console.warn('Could not save active account UUID:', error);
        }
    }

    function loadActiveAccountUuidFromStorage() {
        try {
            return localStorage.getItem(ACTIVE_ACCOUNT_STORAGE_KEY) || null;
        } catch (error) {
            console.warn('Could not read active account UUID:', error);
            return null;
        }
    }

    function clearActiveAccountUuidFromStorage() {
        saveActiveAccountUuidToStorage(null);
    }

    let restoringSavedAccount = false;
    async function restoreSavedActiveAccount(activeUuid) {
        if (restoringSavedAccount) return;

        const savedUuid = loadActiveAccountUuidFromStorage();
        if (!savedUuid) return;

        if (normalizeAccountUuid(savedUuid) === normalizeAccountUuid(activeUuid)) {
            saveActiveAccountUuidToStorage(activeUuid && savedUuid ? savedUuid : activeUuid);
            return;
        }

        restoringSavedAccount = true;

        try {
            const result = await api.selectAccount(savedUuid);
            if (result?.success) {
                saveActiveAccountUuidToStorage(result.uuid || savedUuid);
            }
        } catch (error) {
            console.warn('[Accounts] Could not restore saved active account:', error);
        } finally {
            restoringSavedAccount = false;
        }
    }

   function updateAccountUI(username, mode, uuid) {
    setText('profileName', username);
    setText('profileMode', mode);
    setText('authStatus', mode);
    setText('settingsAuthStatus', mode);
    setText('settingsAccountName', username || 'Not signed in');
    updateSettingsAccountAvatar(username, mode);

    currentAccountUsername = String(username || '').trim();
    const heroPlayerName = $('heroPlayerName');
    if (heroPlayerName) {
        const displayName = currentAccountUsername && !/^not signed in$/i.test(currentAccountUsername)
            ? currentAccountUsername
            : 'Guest Player';
        heroPlayerName.textContent = displayName;
        heroPlayerName.title = displayName;
    }

    const avatar = $('profileAvatar');

    if (avatar) {
        avatar.dataset.fallback = (username || 'K')
            .charAt(0)
            .toUpperCase();

        currentAccountUuid = uuid || null;
        renderProfileAvatar(null, { uuid: currentAccountUuid });
    }

    if ($('settingsAccountDescription')) {
        $('settingsAccountDescription').textContent =
            mode === 'Preview Mode'
                ? 'You are exploring KaiLauncher without signing in.'
                : mode === 'Microsoft Account'
                    ? 'Your Microsoft account is connected.'
                    : 'Sign in to connect your Microsoft account.';
    }
}

    function updateAuthButtons() {
        const signedIn = authenticated && !previewMode;

        if ($('microsoftLoginButton')) {
            $('microsoftLoginButton').hidden = signedIn;
        }

        if ($('microsoftLogoutButton')) {
            $('microsoftLogoutButton').hidden = !signedIn;
        }

        if ($('settingsLoginButton')) {
            $('settingsLoginButton').hidden = signedIn;
        }

        if ($('settingsLogoutButton')) {
            $('settingsLogoutButton').hidden = !signedIn;
        }

        setButtonState(
            'launchButton',
            (!signedIn && !previewMode) || !selectedVersionId || isLaunching
        );
    }

    async function refreshAuthStatus(options = {}) {
        const startupRequest = options.startup ? ++startupAuthRequest : null;
        const startupRequestIsStale = () => options.startup && startupRequest !== startupAuthRequest;

        try {
            const result = await api.getAuthStatus();
            if (startupRequestIsStale()) return;

            if (result?.authenticated) {
                await restoreSavedActiveAccount(result.uuid);
                if (startupRequestIsStale()) return;

                const activeStatus = await api.getAuthStatus();
                if (startupRequestIsStale()) return;

                const activeUsername = activeStatus?.authenticated
                    ? activeStatus.username
                    : result.username;
                const activeUuid = activeStatus?.authenticated
                    ? activeStatus.uuid
                    : result.uuid;

                authenticated = true;
                previewMode = false;

                saveActiveAccountUuidToStorage(activeUuid);

                try {
                    localStorage.setItem('kaiLauncherOnboardingComplete', 'true');
                    localStorage.removeItem('kaiLauncherPreviewMode');
                } catch (error) {
                    console.warn('Could not save authentication state:', error);
                }

                updateAccountUI(
                    activeUsername || 'Minecraft Player',
                    'Microsoft Account',
                    activeUuid
                );

                showLoginScreen(false);
                if (options.startup && startupThemeSelection) {
                    startupThemeSelection = false;
                    $('themePicker')?.classList.add('hidden');
                    document.body.classList.remove('theme-selecting');
                }
            } else {
                authenticated = false;

                let savedPreviewMode = false;
                try {
                    savedPreviewMode = localStorage.getItem('kaiLauncherPreviewMode') === 'true';
                } catch (error) {
                    console.warn('Could not read Preview Mode:', error);
                }

                if (savedPreviewMode) {
                    previewMode = true;
                    updateAccountUI('Guest Player', 'Preview Mode');
                    showLoginScreen(false);
                } else {
                    previewMode = false;
                    updateAccountUI('Not signed in', 'Not signed in');
                    showLoginScreen(true);
                }
            }
        } catch (error) {
            if (startupRequestIsStale()) return;
            console.error('Auth status error:', error);
            authenticated = false;

            let savedPreviewMode = false;
            try {
                savedPreviewMode = localStorage.getItem('kaiLauncherPreviewMode') === 'true';
            } catch (storageError) {
                console.warn(storageError);
            }

            previewMode = savedPreviewMode;
            if (previewMode) {
                updateAccountUI('Guest Player', 'Preview Mode');
                showLoginScreen(false);
            } else {
                updateAccountUI('Not signed in', 'Not signed in');
                showLoginScreen(true);
            }
        }

        updateAuthButtons();
        await renderMsAccountsList();
        if (startupRequestIsStale()) return;

        if (authenticated && !previewMode) {
            refreshSkinProfile();
        } else {
            renderSkinProfile(null);
        }
    }

    // ========================================
    // SETTINGS MICROSOFT ACCOUNTS LIST
    // ========================================

    async function selectMsAccount(uuid) {
        if (!uuid) return;
        try {
            const res = await api?.selectAccount?.(uuid);
            if (res?.success) {
                saveActiveAccountUuidToStorage(res.uuid || uuid);
                await refreshAuthStatus();
            }
        } catch (err) {
            console.warn('[Accounts] Switch account error:', err.message);
        }
    }

    async function removeMsAccount(uuid) {
        if (!uuid) return;
        try {
            const res = await api?.removeAccount?.(uuid);
            if (res?.success) {
                await refreshAuthStatus();
            }
        } catch (err) {
            console.warn('[Accounts] Remove account error:', err.message);
        }
    }

    async function renderMsAccountsList() {
        const container = $('msAccountsList');
        if (!container) return;

        let accounts = [];
        try {
            const res = await api?.getAccounts?.();
            if (res?.success && Array.isArray(res.accounts)) {
                accounts = res.accounts;
            }
        } catch (err) {
            console.warn('[Accounts] Could not read accounts:', err);
        }

        container.replaceChildren();

        container.style.cssText = `
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin-top: 16px;
            width: 100%;
            box-sizing: border-box;
        `;

        if (!accounts.length) {
            return;
        }

        accounts.forEach(account => {
            const card = document.createElement('div');
            card.className = 'account-card ms-account-row';
            card.style.cssText = `
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                padding: 12px 16px;
                margin: 0;
                width: 100%;
                box-sizing: border-box;
                background: var(--bg-card, #18181c);
                border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
                border-radius: 10px;
                transition: border-color 0.2s ease, background 0.2s ease;
            `;
            if (account.active) {
                card.style.borderColor = 'var(--border-active, #ffffff)';
            }

            const leftGroup = document.createElement('div');
            leftGroup.style.cssText = 'display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1;';

            const headImg = document.createElement('img');
            headImg.width = 36;
            headImg.height = 36;
            headImg.style.cssText = 'width: 36px; height: 36px; border-radius: 8px; flex-shrink: 0; image-rendering: pixelated; object-fit: contain; background: var(--panel-light, #1e1e24); display: block;';
            const safeUsername = encodeURIComponent(account.username || 'Steve');
            headImg.src = `https://mc-heads.net/avatar/${safeUsername}/64`;
            headImg.onerror = () => {
                headImg.onerror = () => {
                    if (window.kaiSkinDisplay && account.uuid) {
                        window.kaiSkinDisplay.skinFromUuid(account.uuid).then(skin => {
                            if (skin?.dataUrl) headImg.src = skin.dataUrl;
                        });
                    }
                };
                headImg.src = `https://minotar.net/helm/${safeUsername}/64.png`;
            };

            const info = document.createElement('div');
            info.style.cssText = 'min-width: 0; flex: 1; text-align: left;';

            const nameWrap = document.createElement('div');
            nameWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; flex-wrap: wrap;';

            const name = document.createElement('strong');
            name.style.cssText = 'font-size: 13px; font-weight: 700; color: var(--text-primary, #ffffff); overflow-wrap: anywhere; word-break: break-word;';
            name.textContent = account.username || 'Minecraft Player';
            nameWrap.appendChild(name);

            if (account.active) {
                const activeTag = document.createElement('span');
                activeTag.style.cssText = 'display: inline-block; padding: 2px 8px; border-radius: 999px; background: var(--accent-soft, rgba(255,255,255,0.12)); color: var(--accent, #ffffff); font-size: 9px; font-weight: 800; letter-spacing: 0.6px;';
                activeTag.textContent = 'ACTIVE';
                nameWrap.appendChild(activeTag);
            }

            info.appendChild(nameWrap);
            leftGroup.append(headImg, info);

            const actions = document.createElement('div');
            actions.style.cssText = 'display: flex; align-items: center; gap: 8px; flex-shrink: 0;';

            if (!account.active) {
                const switchBtn = document.createElement('button');
                switchBtn.type = 'button';
                switchBtn.className = 'btn btn-secondary btn-small';
                switchBtn.style.cssText = 'padding: 6px 14px; min-height: 32px; font-size: 11px; border-radius: 8px;';
                switchBtn.textContent = 'Switch';
                switchBtn.onclick = async (e) => {
                    e.stopPropagation();
                    await selectMsAccount(account.uuid);
                };
                actions.appendChild(switchBtn);
            }

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn btn-secondary btn-small';
            delBtn.style.cssText = 'padding: 6px 12px; min-height: 32px; font-size: 12px; border-radius: 8px; color: var(--danger, #ef6464);';
            delBtn.title = 'Remove account';
            delBtn.textContent = '✕';
            delBtn.onclick = async (e) => {
                e.stopPropagation();
                if (confirm(`Remove ${account.username} from KaiLauncher?`)) {
                    await removeMsAccount(account.uuid);
                }
            };
            actions.appendChild(delBtn);

            card.append(leftGroup, actions);
            container.appendChild(card);
        });
    }

    function enterPreviewMode() {
        previewMode = true;
        authenticated = false;

        try {
            localStorage.setItem('kaiLauncherPreviewMode', 'true');
            localStorage.setItem('kaiLauncherOnboardingComplete', 'true');
        } catch (error) {
            console.warn('Could not save Preview Mode:', error);
        }

        startupThemeSelection = false;

        updateAccountUI('Guest Player', 'Preview Mode');
        showLoginScreen(false);
        updateAuthButtons();
        renderSkinProfile(null);
        renderMsAccountsList();

        showMessage(
            'message',
            'Preview Mode enabled. Minecraft launching requires a Microsoft account.'
        );
    }

    async function microsoftLogin() {
        window.kaiMsLoginModal?.show('Sign in with Microsoft', 'Login screen opened in browser');

        try {
            window.kaiMsLoginModal?.update('Authenticating Microsoft account...');
            const result = await api.microsoftLogin();

            if (!result || result.success === false) {
                throw new Error(result?.error || 'Microsoft login failed.');
            }

            window.kaiMsLoginModal?.update('Fetching Xbox Live & Minecraft profile...');

            if (result.uuid) {
                saveActiveAccountUuidToStorage(result.uuid);
            }

            await refreshAuthStatus();

            window.kaiMsLoginModal?.success('Account added!', () => {
                refreshSkinProfile();
            });
        } catch (error) {
            window.kaiMsLoginModal?.error(error.message || 'Login failed or was canceled.');
            const errorElement = $('loginError');
            if (errorElement) {
                errorElement.textContent = error.message || 'Login failed.';
            }
        }
    }

    async function microsoftLogout() {
        try {
            await api.microsoftLogout();
        } catch (error) {
            console.error(error);
        }

        authenticated = false;
        previewMode = false;
        skinProfile = null;
        currentAccountUuid = null;

        try {
            localStorage.removeItem('kaiLauncherPreviewMode');
        } catch (error) {
            console.warn('Could not clear Preview Mode:', error);
        }

        clearActiveAccountUuidFromStorage();

        updateAccountUI('Not signed in', 'Not signed in');
        showLoginScreen(true);
        updateAuthButtons();
        renderSkinProfile(null);
        renderMsAccountsList();
    }

    function setupAuthentication() {
        $('loginScreenMicrosoftButton')?.addEventListener('click', microsoftLogin);
        $('microsoftLoginButton')?.addEventListener('click', microsoftLogin);
        $('settingsLoginButton')?.addEventListener('click', microsoftLogin);
        $('addMsAccountButton')?.addEventListener('click', microsoftLogin);
        $('previewModeButton')?.addEventListener('click', enterPreviewMode);
        $('microsoftLogoutButton')?.addEventListener('click', microsoftLogout);
        $('settingsLogoutButton')?.addEventListener('click', microsoftLogout);

        $('accountNotFoundClose')?.addEventListener('click', () => {
            const modal = $('accountNotFoundModal');
            if (modal) modal.style.display = 'none';
        });

        $('accountNotFoundSignIn')?.addEventListener('click', () => {
            const modal = $('accountNotFoundModal');
            if (modal) modal.style.display = 'none';

            previewMode = false;
            authenticated = false;

            try {
                localStorage.removeItem('kaiLauncherPreviewMode');
            } catch (error) {
                console.warn(error);
            }

            showLoginScreen(true);
            updateAuthButtons();
            microsoftLogin();
        });

        $('accountNotFoundModal')?.addEventListener('click', event => {
            if (event.target === $('accountNotFoundModal')) {
                $('accountNotFoundModal').style.display = 'none';
            }
        });
    }

    // ========================================
    // SKINS & CAPES
    // ========================================

    function createSkinElement(tag, text, className) {
        const element = document.createElement(tag);
        if (text !== undefined) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function createSafeTextureImage(url, alt, width = '110px') {
        if (typeof url !== 'string') return null;

        let parsed;
        try {
            parsed = new URL(url);
        } catch {
            return null;
        }

        if (parsed.protocol === 'http:' && parsed.hostname === 'textures.minecraft.net') {
            parsed.protocol = 'https:';
        }

        if (parsed.protocol !== 'https:') return null;

        const image = document.createElement('img');
        image.src = parsed.href;
        image.alt = alt;
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.style.width = width;
        image.style.maxHeight = '140px';
        image.style.objectFit = 'contain';
        image.style.display = 'block';

        image.onerror = () => {
            image.remove();
        };

        return image;
    }

    function stopSkinIdlePose() {
        if (skinIdleAnimationFrame !== null) {
            cancelAnimationFrame(skinIdleAnimationFrame);
            skinIdleAnimationFrame = null;
        }
    }

    function disposeSkinViewer() {
        stopSkinIdlePose();

        if (skinResizeObserver) {
            skinResizeObserver.disconnect();
            skinResizeObserver = null;
        }

        if (!skinViewer) return;

        try {
            skinViewer.dispose();
        } catch (error) {
            console.warn('[Skins] Could not dispose previous viewer:', error);
        }

        skinViewer = null;
    }

    function prefersReducedMotion() {
        try {
            return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        } catch (error) {
            return false;
        }
    }

    function resetPreviewPlaceholder(placeholder, text = '?') {
        if (!placeholder) return;
        placeholder.removeAttribute('style');
        placeholder.replaceChildren();
        placeholder.textContent = text;
    }

    async function showFlatSkinPreview(placeholder, skinDataUrl, slim = null, token = previewToken) {
        if (!placeholder || token !== previewToken) return false;

        stopSkinIdlePose();
        if (skinResizeObserver) {
            skinResizeObserver.disconnect();
            skinResizeObserver = null;
        }

        placeholder.removeAttribute('style');
        placeholder.replaceChildren();

        const display = window.kaiSkinDisplay;
        if (!display) {
            resetPreviewPlaceholder(placeholder);
            return false;
        }

        const candidates = [];
        if (skinDataUrl) candidates.push({ url: skinDataUrl, slim });
        if (display.defaultSkin && display.defaultSkin !== skinDataUrl) {
            candidates.push({ url: display.defaultSkin, slim: false });
        }

        for (const candidate of candidates) {
            if (token !== previewToken) return false;

            // Render into a detached node first so a stale async draw can never
            // overwrite a newer preview that started in the meantime.
            const staging = document.createElement('div');
            const ok = await display.drawBody(staging, candidate.url, candidate.slim);

            if (token !== previewToken) return false;

            if (ok) {
                placeholder.replaceChildren(...staging.childNodes);
                return true;
            }
        }

        if (token !== previewToken) return false;
        resetPreviewPlaceholder(placeholder);
        return false;
    }

    const HERO_SKIN_BASE_URL = 'https://mc-heads.net/skin/';
    const MINECRAFT_USERNAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;

    function isValidMinecraftUsername(value) {
        return MINECRAFT_USERNAME_PATTERN.test(String(value || '').trim());
    }

    function getActiveHeroUsername() {
        if (!authenticated || previewMode) return '';

        const candidates = [
            currentAccountUsername,
            skinProfile?.name,
            $('profileName')?.textContent
        ];

        for (const candidate of candidates) {
            const username = String(candidate || '').trim();
            if (isValidMinecraftUsername(username)) return username;
        }

        return '';
    }

    function getHeroSkinUrl(username) {
        const name = String(username || '').trim();
        return isValidMinecraftUsername(name)
            ? `${HERO_SKIN_BASE_URL}${encodeURIComponent(name)}`
            : null;
    }

    function showSkinPreview(placeholder, skinUrl, status, options = {}) {
        if (!placeholder) return;

        const display = window.kaiSkinDisplay;
        const token = ++previewToken;

        disposeSkinViewer();
        placeholder.removeAttribute('style');
        placeholder.replaceChildren();

        if (status) status.textContent = 'Loading skin...';

        const defaultSkin = display?.defaultSkin || null;
        const primaryUrl = skinUrl || defaultSkin;

        if (!primaryUrl) {
            resetPreviewPlaceholder(placeholder);
            if (status) status.textContent = 'Skin preview unavailable';
            return;
        }

        if (token !== previewToken) return;

        create3DSkinPreview(placeholder, primaryUrl, status, {
            model: skinUrl ? 'auto-detect' : 'default',
            fallbackUrl: skinUrl ? defaultSkin : null,
            slim: Boolean(options.slim)
        });
    }

    function isWebGLAvailable() {
        try {
            const probe = document.createElement('canvas');
            return Boolean(probe.getContext('webgl2') || probe.getContext('webgl'));
        } catch {
            return false;
        }
    }

    // Stylized Dawn Client-style stance: relaxed asymmetry (one arm a little
    // forward and out, the other tucked back; feet staggered) with a calm
    // breathing cycle. The vendor viewer only advances joints while
    // `viewer.animation` is set, so this loop drives the pose itself and never
    // triggers playerObject.resetJoints().
    function applyHeroIdlePose(viewer, seconds) {
        const player = viewer?.playerObject;
        const skin = player?.skin;

        if (!skin) return;

        const t = seconds;
        const breath = Math.sin(t * 1.55);
        const drift = Math.sin(t * 0.52);
        const driftLag = Math.sin(t * 0.52 + 0.85);

        if (player.position) {
            player.position.y = breath * 0.045;
        }

        if (skin.body) {
            skin.body.position.y = -6 + breath * 0.07;
            skin.body.rotation.set(
                0.03 + breath * 0.012,
                -0.1 + drift * 0.018,
                0.012 + driftLag * 0.008
            );
        }

        if (skin.head) {
            skin.head.position.y = breath * 0.05;
            skin.head.rotation.set(
                0.022 + breath * 0.016,
                -0.17 + drift * 0.085,
                0.02 + driftLag * 0.022
            );
        }

        if (skin.leftArm) {
            skin.leftArm.position.set(4.82, -2 + breath * 0.07, 0.16);
            skin.leftArm.rotation.set(
                -0.1 + breath * 0.03,
                0.06,
                0.105 + breath * 0.022
            );
        }

        if (skin.rightArm) {
            skin.rightArm.position.set(-5.06, -2 + breath * 0.07, -0.06);
            skin.rightArm.rotation.set(
                0.085 - breath * 0.026,
                -0.05,
                -0.075 - breath * 0.018
            );
        }

        if (skin.leftLeg) {
            skin.leftLeg.position.set(2.1, -12, -0.05);
            skin.leftLeg.rotation.set(0.025 + drift * 0.01, -0.04, -0.032);
        }

        if (skin.rightLeg) {
            skin.rightLeg.position.set(-1.78, -12, -0.12);
            skin.rightLeg.rotation.set(-0.04 - drift * 0.01, 0.045, 0.036);
        }
    }

    function startHeroIdlePose(viewer) {
        stopSkinIdlePose();

        if (!viewer || skinViewer !== viewer) return;

        applyHeroIdlePose(viewer, 0);

        if (prefersReducedMotion()) return;

        const startedAt = performance.now();

        const tick = now => {
            if (skinViewer !== viewer) {
                skinIdleAnimationFrame = null;
                return;
            }
            applyHeroIdlePose(viewer, (now - startedAt) / 1000);
            skinIdleAnimationFrame = requestAnimationFrame(tick);
        };

        skinIdleAnimationFrame = requestAnimationFrame(tick);
    }

    function configureHeroViewer(viewer) {
        try {
            viewer.camera.position.set(-18, 12, 42);
            viewer.camera.lookAt(0, 0, 0);

            if (viewer.controls) {
                viewer.controls.target.set(0, 0, 0);
                viewer.controls.enableRotate = true;
                viewer.controls.enableZoom = false;
                viewer.controls.enablePan = false;
                viewer.controls.enableDamping = false;
            }

            viewer.autoRotate = false;
        } catch (error) {
            console.warn('[Skins] Could not configure hero camera:', error);
        }
    }

    function create3DSkinPreview(placeholder, skinUrl, status, options = {}) {
        if (!placeholder || !skinUrl) return false;

        const token = previewToken;
        const fallbackUrl = options.fallbackUrl || null;
        const slim = Boolean(options.slim);
        const skinview = window.skinview3d;

        const useFlatFallback = async message => {
            if (token !== previewToken) return false;
            disposeSkinViewer();
            await showFlatSkinPreview(placeholder, skinUrl, slim || null, token);
            if (token !== previewToken) return false;
            if (status) status.textContent = message;
            return false;
        };

        if (!skinview || typeof skinview.SkinViewer !== 'function') {
            console.warn('[Skins] skinview3d library is unavailable.');
            useFlatFallback('2D preview · 3D unavailable');
            return false;
        }

        if (!isWebGLAvailable()) {
            console.warn('[Skins] WebGL is not available.');
            useFlatFallback('2D preview · WebGL unavailable');
            return false;
        }

        try {
            placeholder.removeAttribute('style');
            placeholder.replaceChildren();

            const canvas = document.createElement('canvas');
            canvas.style.display = 'block';
            canvas.style.cursor = 'grab';
            canvas.style.touchAction = 'pan-y';

            placeholder.appendChild(canvas);

            const width = Math.max(1, placeholder.clientWidth);
            const height = Math.max(1, placeholder.clientHeight);

            const viewer = new skinview.SkinViewer({
                canvas,
                width,
                height
            });

            skinViewer = viewer;
            configureHeroViewer(viewer);
            startHeroIdlePose(viewer);

            if (typeof ResizeObserver !== 'undefined') {
                skinResizeObserver = new ResizeObserver(() => {
                    if (skinViewer !== viewer || !placeholder.contains(canvas)) return;
                    const newWidth = Math.max(1, placeholder.clientWidth);
                    const newHeight = Math.max(1, placeholder.clientHeight);
                    if (typeof viewer.setSize === 'function') {
                        viewer.setSize(newWidth, newHeight);
                    }
                });

                skinResizeObserver.observe(placeholder);
            }

            const loadViewerSkin = async () => {
                try {
                    await viewer.loadSkin(skinUrl, { model: options.model || 'auto-detect' });
                    if (skinViewer !== viewer || token !== previewToken) return;
                    const usingRemoteSkin = Boolean(fallbackUrl && fallbackUrl !== skinUrl);
                    if (status) status.textContent = usingRemoteSkin ? 'Drag to rotate' : 'Default skin · Drag to rotate';
                } catch (primaryError) {
                    console.warn('[Skins] Remote skin failed to load:', primaryError);
                    if (skinViewer !== viewer || token !== previewToken || !placeholder.contains(canvas)) return;

                    if (fallbackUrl && fallbackUrl !== skinUrl) {
                        try {
                            await viewer.loadSkin(fallbackUrl, { model: 'default' });
                            if (skinViewer !== viewer || token !== previewToken) return;
                            if (status) status.textContent = 'Default skin · Drag to rotate';
                            return;
                        } catch (fallbackError) {
                            console.warn('[Skins] Local default skin failed to load:', fallbackError);
                        }
                    }

                    if (skinViewer !== viewer || token !== previewToken) return;
                    await useFlatFallback('2D preview · 3D unavailable');
                }
            };

            loadViewerSkin();

            canvas.addEventListener('pointerdown', () => { canvas.style.cursor = 'grabbing'; });
            const resetCursor = () => { canvas.style.cursor = 'grab'; };
            canvas.addEventListener('pointerup', resetCursor);
            canvas.addEventListener('pointerleave', resetCursor);
            canvas.addEventListener('pointercancel', resetCursor);

            if (status) status.textContent = 'Loading skin...';
            return true;
        } catch (error) {
            console.error('[Skins] Could not create 3D preview:', error);
            useFlatFallback('2D preview · 3D unavailable');
            return false;
        }
    }

    function renderSkinProfile(profile) {
        const nameElement = $('skinPlayerName');
        const detailsElement = $('skinProfileDetails');
        const capeElement = $('skinCapeList');

        const preview = document.querySelector('.skin-preview');
        const placeholder = preview?.querySelector('.skin-placeholder');
        const status = preview?.querySelector('small');

        if (!profile || !profile.success) {
            disposeSkinViewer();
            previewToken++;

            if (!authenticated) renderProfileAvatar(null);

            if (nameElement) {
                nameElement.textContent = authenticated
                    ? 'Could not load Minecraft profile.'
                    : 'Sign in to view your Minecraft profile.';
            }

            if (detailsElement) {
                detailsElement.textContent = profile?.error ||
                    'Your skins and capes will appear here.';
            }

            if (capeElement) {
                capeElement.textContent = authenticated
                    ? 'Could not load available capes.'
                    : 'Sign in to load your available capes.';
            }

            if (placeholder) {
                // Keep the hero character alive: signed-in accounts try their
                // username skin, everyone else gets the bundled local default.
                const username = getActiveHeroUsername();
                showSkinPreview(placeholder, getHeroSkinUrl(username), status, { username });
            } else if (status) {
                status.textContent = 'Skin preview unavailable';
            }

            return;
        }

        const skins = Array.isArray(profile.skins) ? profile.skins : [];
        const capes = Array.isArray(profile.capes) ? profile.capes : [];
        const playerName = profile.name || 'Minecraft Player';

        if (nameElement) nameElement.textContent = playerName;

        if (detailsElement) {
            detailsElement.replaceChildren();

            detailsElement.appendChild(
                createSkinElement('p', `UUID: ${profile.id || 'Unavailable'}`)
            );

            detailsElement.appendChild(
                createSkinElement('p', `Available skins: ${skins.length}`)
            );

            skins.forEach((skin, index) => {
                const card = createSkinElement('div', undefined, 'skin-profile-item');
                card.style.marginTop = '12px';
                card.style.padding = '12px';
                card.style.border = '1px solid var(--border-subtle)';
                card.style.borderRadius = '10px';

                card.appendChild(
                    createSkinElement('p', `Skin ${index + 1} — ${skin.variant || 'Unknown'} (${skin.state || 'Unknown'})`)
                );

                const image = createSafeTextureImage(skin.url, `Minecraft skin ${index + 1}`);
                if (image) card.appendChild(image);
                detailsElement.appendChild(card);
            });
        }

        if (capeElement) {
            capeElement.replaceChildren();

            if (!capes.length) {
                capeElement.textContent = 'No capes available on this account.';
            } else {
                capes.forEach(cape => {
                    const card = createSkinElement('div', undefined, 'skin-cape-item');
                    card.style.marginTop = '12px';
                    card.style.padding = '12px';
                    card.style.border = '1px solid var(--border-subtle)';
                    card.style.borderRadius = '10px';

                    card.appendChild(
                        createSkinElement('p', `${cape.alias || 'Minecraft Cape'} — ${cape.state || 'Available'}`)
                    );

                    const image = createSafeTextureImage(cape.url, cape.alias || 'Minecraft cape', '100px');
                    if (image) card.appendChild(image);

                    if (cape.state === 'ACTIVE') {
                        card.appendChild(createSkinElement('p', 'Currently equipped'));
                    } else if (typeof cape.id === 'string' && /^[a-fA-F0-9-]{32,36}$/.test(cape.id)) {
                        const button = createSkinElement('button', 'Equip Cape', 'btn btn-secondary');
                        button.type = 'button';
                        button.addEventListener('click', () => { selectSkinCape(cape.id); });
                        card.appendChild(button);
                    }

                    capeElement.appendChild(card);
                });
            }
        }

        const activeSkin = skins.find(skin => skin.state === 'ACTIVE') || skins[0];
        const profileUuid = profile.id || currentAccountUuid;

        renderProfileAvatar(activeSkin?.url || null, { uuid: profileUuid });
        disposeSkinViewer();

        if (placeholder) {
            // Hero preview follows the active username's mc-heads skin and
            // falls back to the bundled local default skin when unavailable.
            const username = isValidMinecraftUsername(profile.name)
                ? String(profile.name).trim()
                : getActiveHeroUsername();

            if (isValidMinecraftUsername(username)) {
                currentAccountUsername = username;
                const heroName = $('heroPlayerName');
                if (heroName) {
                    heroName.textContent = username;
                    heroName.title = username;
                }
            }

            showSkinPreview(placeholder, getHeroSkinUrl(username), status, { username });
        }
    }

    async function refreshSkinProfile() {
        if (isLoadingSkinProfile) return;

        if (!authenticated || previewMode) {
            skinProfile = null;
            renderSkinProfile(null);
            return;
        }

        if (!api || typeof api.getSkinProfile !== 'function') {
            renderSkinProfile({
                success: false,
                error: 'Skin profile API is unavailable. Check preload.js.'
            });
            return;
        }

        isLoadingSkinProfile = true;
        setButtonState('refreshSkinProfile', true, 'Loading...');
        setText('skinPlayerName', 'Loading Minecraft profile...');
        setText('skinProfileDetails', 'Connecting to Minecraft Services...');
        setText('skinCapeList', 'Loading available capes...');

        try {
            const result = await api.getSkinProfile();
            if (!result || result.success !== true) {
                throw new Error(result?.error || 'Could not load Minecraft profile.');
            }
            skinProfile = result;
            renderSkinProfile(result);
        } catch (error) {
            console.error('[Skins] Profile loading error:', error);
            renderSkinProfile({
                success: false,
                error: error.message || 'Could not load Minecraft profile.'
            });
        } finally {
            isLoadingSkinProfile = false;
            setButtonState('refreshSkinProfile', false, 'Refresh Profile');
        }
    }

    function setSkinMessage(message) {
        setText('skinMessage', message);
    }

    async function uploadSkin() {
        if (!authenticated || previewMode) {
            setSkinMessage('Sign in with Microsoft before uploading a skin.');
            return;
        }

        if (isUploadingSkin) return;

        const urlInput = $('skinImageUrl');
        const variantInput = $('skinVariant');

        const url = urlInput?.value.trim() || '';
        const variant = (variantInput?.value || 'classic').toUpperCase();

        if (!url) {
            setSkinMessage('Please enter a skin image URL.');
            return;
        }

        let parsedUrl;
        try {
            parsedUrl = new URL(url);
        } catch {
            setSkinMessage('Please enter a valid skin image URL.');
            return;
        }

        if (parsedUrl.protocol !== 'https:') {
            setSkinMessage('Skin URLs must use HTTPS.');
            return;
        }

        if (!['CLASSIC', 'SLIM'].includes(variant)) {
            setSkinMessage('Invalid skin model selected.');
            return;
        }

        if (typeof api?.uploadSkinFromUrl !== 'function') {
            setSkinMessage('Skin upload API is unavailable. Check preload.js.');
            return;
        }

        isUploadingSkin = true;
        setButtonState('uploadSkinButton', true, 'Applying...');
        setSkinMessage('Sending skin update to Minecraft...');

        try {
            const result = await api.uploadSkinFromUrl({ url: parsedUrl.href, variant });
            if (!result || result.success !== true) {
                throw new Error(result?.error || 'Skin upload failed.');
            }
            setSkinMessage(result.message || 'Skin update request completed.');
            await new Promise(resolve => setTimeout(resolve, 1200));
            await refreshSkinProfile();
        } catch (error) {
            console.error('[Skins] Upload error:', error);
            setSkinMessage(error.message || 'Could not apply skin.');
        } finally {
            isUploadingSkin = false;
            setButtonState('uploadSkinButton', false, 'Apply Skin');
        }
    }

    async function selectSkinCape(capeId) {
        if (!authenticated || previewMode) {
            setSkinMessage('Sign in before changing your cape.');
            return;
        }

        if (typeof api?.selectCape !== 'function') {
            setSkinMessage('Cape selection API is unavailable.');
            return;
        }

        setSkinMessage('Equipping cape...');

        try {
            const result = await api.selectCape(capeId);
            if (!result || result.success !== true) {
                throw new Error(result?.error || 'Could not equip cape.');
            }
            setSkinMessage('Cape selection request completed.');
            await refreshSkinProfile();
        } catch (error) {
            console.error('[Skins] Cape selection error:', error);
            setSkinMessage(error.message || 'Could not equip cape.');
        }
    }

    async function removeSkinCape() {
        if (!authenticated || previewMode) {
            setSkinMessage('Sign in before removing your cape.');
            return;
        }

        if (typeof api?.removeCape !== 'function') {
            setSkinMessage('Cape removal API is unavailable.');
            return;
        }

        const button = $('removeCapeButton');
        if (button) {
            button.disabled = true;
            button.textContent = 'Removing...';
        }

        setSkinMessage('Removing equipped cape...');

        try {
            const result = await api.removeCape();
            if (!result || result.success !== true) {
                throw new Error(result?.error || 'Could not remove cape.');
            }
            setSkinMessage('Cape removal request completed.');
            await refreshSkinProfile();
        } catch (error) {
            console.error('[Skins] Cape removal error:', error);
            setSkinMessage(error.message || 'Could not remove cape.');
        } finally {
            if (button) {
                button.disabled = false;
                button.textContent = 'Remove Equipped Cape';
            }
        }
    }

    function setupSkinManager() {
        $('refreshSkinProfile')?.addEventListener('click', refreshSkinProfile);
        $('uploadSkinButton')?.addEventListener('click', uploadSkin);
        $('removeCapeButton')?.addEventListener('click', removeSkinCape);
        renderSkinProfile(null);
    }

    // ========================================
    // SETTINGS BACKEND
    // ========================================

    const SETTINGS_DEFAULTS = {
        gameDirectory: '',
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

    const SETTINGS_CATEGORIES = [
        {
            id: 'launcher',
            group: 'LAUNCHER SETTINGS',
            title: 'Launcher settings',
            description: 'General behavior, startup options, and system integration for KaiLauncher.'
        },
        {
            id: 'java',
            group: 'LAUNCHER SETTINGS',
            title: 'Java',
            description: 'Choose the Java runtime, default memory allocation, and JVM arguments used when launching Minecraft.'
        },
        {
            id: 'storage',
            group: 'LAUNCHER SETTINGS',
            title: 'Storage',
            description: 'Manage where Minecraft data is stored and review launcher cache usage.'
        },
        {
            id: 'appearance',
            group: 'LAUNCHER SETTINGS',
            title: 'Appearance',
            description: 'Personalize KaiLauncher with themes, accent colors, interface scale, and motion options.'
        },
        {
            id: 'language',
            group: 'LAUNCHER SETTINGS',
            title: 'Language',
            description: 'Pick the language KaiLauncher uses for its interface.'
        },
        {
            id: 'minecraft',
            group: 'GAME SETTINGS',
            title: 'Minecraft settings',
            description: 'Control how Minecraft windows open and which server or arguments are applied on launch.'
        },
        {
            id: 'accounts',
            group: 'GAME SETTINGS',
            title: 'Accounts',
            description: 'Review the signed-in Microsoft account and manage saved accounts.'
        },
        {
            id: 'developer',
            group: 'ABOUT',
            title: 'Developer options',
            description: 'Diagnostics and debugging tools for troubleshooting KaiLauncher.'
        },
        {
            id: 'changelog',
            group: 'ABOUT',
            title: 'Changelog',
            description: 'Release notes and version information for KaiLauncher.'
        }
    ];

    const ACCENT_PALETTE = {
        green: { key: 'Green', colors: ['#1bd96a', '#35e77c', 'rgba(27,217,106,.13)'] },
        blue: { key: 'Blue', colors: ['#3b9cff', '#66b3ff', 'rgba(59,156,255,.14)'] },
        purple: { key: 'Purple', colors: ['#a06bff', '#b88cff', 'rgba(160,107,255,.14)'] },
        orange: { key: 'Orange', colors: ['#ff9b3d', '#ffb066', 'rgba(255,155,61,.14)'] },
        pink: { key: 'Pink', colors: ['#ff5fa2', '#ff82b8', 'rgba(255,95,162,.14)'] }
    };

    const SETTINGS_SERVER_PATTERN = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;
    const SETTINGS_WINDOW_LIMITS = {
        width: { min: 320, max: 7680 },
        height: { min: 240, max: 4320 }
    };

    const RELEASE_NOTES = [
        {
            version: '1.0.2',
            tag: 'Latest',
            notes: [
                'Added 10 new themes with live previews, a scrollable theme picker, and theme-aware splash and login screens.',
                'The blue accent of the KaiLauncher logo now matches the active theme and accent color.',
                'Fixed Modrinth installs targeting a selected profile so its Minecraft version and loader are detected automatically.',
                'Faster startup: saved Microsoft accounts now restore in the background without delaying the launcher window.',
                'Bundled the 3D skin viewer locally and added a Content-Security-Policy for improved reliability and security.'
            ]
        },
        {
            version: '1.0.0',
            tag: 'Release',
            notes: [
                'Redesigned Settings with category navigation, live search, clear descriptions, and one-click resets.',
                'Added launcher behavior controls, Java path selection, cache tools, accent colors, UI scaling, and language options.',
                'Added Minecraft default server auto-join, custom game window dimensions, fullscreen launch, and extra JVM and game arguments.',
                'Improved loader profiles, modpack icons, launch error reporting, startup stability, and Close Game reliability.'
            ]
        },
        {
            version: '0.9.0',
            tag: 'Beta',
            notes: [
                'Introduced the Modrinth browser for mods, resource packs, shaders, and modpacks.',
                'Added Microsoft account management, skin switching, and 3D skin previews.',
                'Added Java detection and managed runtime setup.'
            ]
        }
    ];

    const settingsRowRegistry = new Map();
    let settingsActiveCategory = 'launcher';
    let settingsSearchQuery = '';
    let settingsSaveTimer = null;
    let settingsPendingPatch = {};
    let settingsUIInitialized = false;
    let settingsCacheBytes = null;

    function escapeSettingsHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function settingsToggleHtml(id, key, label) {
        return `<input id="${id}" class="settings-switch" type="checkbox" data-setting-input="${key}" aria-label="${escapeSettingsHtml(label)}">`;
    }

    function settingsSelectHtml(id, key, options, label) {
        const html = options.map(option =>
            `<option value="${escapeSettingsHtml(option.value)}">${escapeSettingsHtml(option.label)}</option>`
        ).join('');
        return `<select id="${id}" class="settings-select" data-setting-input="${key}" aria-label="${escapeSettingsHtml(label)}">${html}</select>`;
    }

    function buildSettingsLayout() {
        const ramOptions = [];
        for (let gb = 2; gb <= 16; gb += 1) {
            ramOptions.push({ value: String(gb), label: `${gb} GB` });
        }

        const swatchHtml = [
            '<button class="settings-swatch settings-swatch-default" type="button" data-accent="" title="Theme default" aria-label="Use theme default accent color" aria-pressed="false"></button>',
            ...Object.entries(ACCENT_PALETTE).map(([name, entry]) =>
                `<button class="settings-swatch" type="button" data-accent="${name}" title="${escapeSettingsHtml(entry.key)}" aria-label="${escapeSettingsHtml(entry.key)} accent color" aria-pressed="false" style="--swatch:${entry.colors[0]}"></button>`
            )
        ].join('');

        const microsoftIcon = '<svg class="microsoft-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#F25022" d="M1 1h10.5v10.5H1z"/><path fill="#7FBA00" d="M12.5 1H23v10.5H12.5z"/><path fill="#00A4EF" d="M1 12.5h10.5V23H1z"/><path fill="#FFB900" d="M12.5 12.5H23V23H12.5z"/></svg>';

        const layout = {
            launcher: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'launcher-discord-rpc',
                                setting: 'discordRpc',
                                icon: 'ki-message-circle',
                                title: 'Discord Rich Presence',
                                description: 'Show what you are doing in KaiLauncher and Minecraft through your Discord status.',
                                search: 'discord rpc presence status activity',
                                controlHtml: settingsToggleHtml('settingsDiscordRpc', 'discordRpc', 'Discord Rich Presence')
                            },
                            {
                                id: 'launcher-cloud-sync',
                                setting: 'cloudSync',
                                icon: 'ki-cloud',
                                title: 'Cloud Sync',
                                description: 'Keep launcher settings and profiles synced across devices. Off by default.',
                                search: 'cloud sync backup settings profiles online',
                                controlHtml: settingsToggleHtml('settingsCloudSync', 'cloudSync', 'Cloud Sync')
                            },
                            {
                                id: 'launcher-crash-reporting',
                                setting: 'crashReporting',
                                icon: 'ki-shield',
                                title: 'Crash Reporting',
                                description: 'Allow crash diagnostics to be collected to help improve KaiLauncher stability.',
                                search: 'crash reports diagnostics telemetry stability',
                                controlHtml: settingsToggleHtml('settingsCrashReporting', 'crashReporting', 'Crash Reporting')
                            },
                            {
                                id: 'launcher-start-maximized',
                                setting: 'startMaximized',
                                icon: 'ki-maximize',
                                title: 'Start Maximized',
                                description: 'Open the KaiLauncher window maximized every time the app starts.',
                                search: 'startup maximize window launch size',
                                controlHtml: settingsToggleHtml('settingsStartMaximized', 'startMaximized', 'Start Maximized')
                            },
                            {
                                id: 'launcher-terms',
                                icon: 'ki-file-text',
                                title: 'Terms & Privacy',
                                description: 'Review how KaiLauncher handles accounts, local data, and optional online features.',
                                search: 'terms privacy policy legal data agreement',
                                controlHtml: '<button id="openTermsButton" class="btn btn-secondary btn-small" type="button"><i class="ki ki-file-text"></i><span>Review</span></button>'
                            }
                        ]
                    },
                    {
                        title: 'SYSTEM',
                        rows: [
                            {
                                id: 'launcher-while-playing',
                                setting: 'whilePlaying',
                                icon: 'ki-monitor',
                                title: 'While Playing',
                                description: 'Choose what the KaiLauncher window should do when Minecraft starts.',
                                search: 'while playing game open minimize close launcher behavior',
                                controlHtml: settingsSelectHtml('settingsWhilePlaying', 'whilePlaying', [
                                    { value: 'keep', label: 'Keep launcher open' },
                                    { value: 'minimize', label: 'Minimize launcher' },
                                    { value: 'close', label: 'Close completely' }
                                ], 'While Playing')
                            }
                        ]
                    }
                ]
            },
            java: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'java-executable',
                                setting: 'javaPath',
                                icon: 'ki-coffee',
                                title: 'Java executable',
                                description: 'Pick a specific Java executable or leave empty to auto-detect a compatible runtime.',
                                search: 'java path executable runtime jdk detect browse',
                                controlHtml: `<div class="settings-control-stack">
                                    <input id="settingsJavaPathInput" class="settings-input" type="text" data-setting-input="javaPath" placeholder="Auto-detect (recommended)" autocomplete="off" spellcheck="false" aria-label="Java executable path">
                                    <div class="settings-control-buttons">
                                        <button id="settingsBrowseJava" class="btn btn-secondary btn-small" type="button"><i class="ki ki-folder"></i><span>Browse</span></button>
                                        <button id="settingsDetectSystemJava" class="btn btn-secondary btn-small" type="button"><i class="ki ki-search"></i><span>Auto-detect</span></button>
                                    </div>
                                    <div id="settingsJavaPathStatus" class="settings-row-status">Using automatic Java detection.</div>
                                    <div id="settingsJavaStatus" class="settings-row-status">Select a Minecraft version to check compatibility.</div>
                                </div>`
                            },
                            {
                                id: 'java-memory',
                                setting: 'ram',
                                icon: 'ki-cpu',
                                title: 'Default memory allocation',
                                description: 'How much RAM KaiLauncher assigns to Minecraft by default. 2 GB to 16 GB is supported.',
                                search: 'memory ram allocation heap java',
                                controlHtml: `<div class="settings-row-inline">${settingsSelectHtml('settingsRamSelect', 'ram', ramOptions, 'Default memory allocation')}<span id="settingsRamValue" class="settings-unit">4 GB</span></div>`
                            },
                            {
                                id: 'java-jvm-args',
                                setting: 'extraJvmArgs',
                                icon: 'ki-code',
                                title: 'Extra JVM arguments',
                                description: 'Additional Java virtual machine flags appended to every launch, such as -XX:+UseG1GC.',
                                search: 'jvm arguments flags java options gc',
                                controlHtml: `<div class="settings-control-stack">
                                    <input id="settingsExtraJvmArgs" class="settings-input" type="text" data-setting-input="extraJvmArgs" placeholder="-XX:+UseG1GC" autocomplete="off" spellcheck="false" maxlength="2000" aria-label="Extra JVM arguments">
                                </div>`
                            }
                        ]
                    }
                ]
            },
            storage: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'storage-game-directory',
                                setting: 'gameDirectory',
                                icon: 'ki-folder',
                                title: 'Game directory',
                                description: 'The data folder where Minecraft versions, libraries, assets, and instances are stored.',
                                search: 'storage folder path directory minecraft data game location',
                                controlHtml: `<div class="settings-control-stack">
                                    <div id="settingsGameDirectory" class="settings-path">Loading...</div>
                                    <div class="settings-control-buttons">
                                        <button id="settingsOpenGameFolder" class="btn btn-secondary btn-small" type="button"><i class="ki ki-folder"></i><span>Open Folder</span></button>
                                        <button id="settingsBrowseDirectory" class="btn btn-secondary btn-small" type="button"><i class="ki ki-folder"></i><span>Change Folder</span></button>
                                    </div>
                                </div>`
                            },
                            {
                                id: 'storage-cache',
                                icon: 'ki-database',
                                title: 'Cache',
                                description: 'Launcher and icon caches can be cleared safely if you need to free disk space or refresh data.',
                                search: 'cache clear temporary files icon size disk space',
                                controlHtml: `<div class="settings-control-stack">
                                    <div class="settings-value"><i class="ki ki-database"></i><span id="settingsCacheSize">Calculating...</span></div>
                                    <div class="settings-control-buttons">
                                        <button id="settingsClearCache" class="btn btn-secondary btn-small" type="button"><i class="ki ki-trash"></i><span id="settingsClearCacheLabel">Clear Cache</span></button>
                                    </div>
                                </div>`
                            }
                        ]
                    }
                ]
            },
            appearance: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'appearance-theme',
                                customReset: 'theme',
                                icon: 'ki-palette',
                                title: 'Theme',
                                description: 'Choose the overall color theme for KaiLauncher using the built-in theme picker.',
                                search: 'theme color scheme dark light neon purple monochrome white',
                                controlHtml: `<div class="settings-control-stack">
                                    <div class="appearance-preview"><span class="appearance-swatch"></span><span>Current theme: <span id="currentThemeName">Black + White</span></span></div>
                                    <div class="settings-control-buttons">
                                        <button id="openThemePicker" class="btn btn-secondary btn-small" type="button"><i class="ki ki-palette"></i><span>Change Theme</span></button>
                                    </div>
                                </div>`
                            },
                            {
                                id: 'appearance-accent',
                                setting: 'accentColor',
                                icon: 'ki-palette',
                                title: 'Accent color',
                                description: 'Override the highlight color used for buttons, toggles, and active states across the launcher.',
                                search: 'accent highlight color green blue purple orange pink',
                                controlHtml: `<div class="settings-swatches" role="group" aria-label="Accent color">${swatchHtml}</div>`
                            },
                            {
                                id: 'appearance-ui-scale',
                                setting: 'uiScale',
                                icon: 'ki-maximize',
                                title: 'Interface scale',
                                description: 'Zoom the KaiLauncher interface for smaller screens or easier reading.',
                                search: 'ui scale zoom size interface display density',
                                controlHtml: settingsSelectHtml('settingsUiScale', 'uiScale', [
                                    { value: '90', label: '90% — Compact' },
                                    { value: '100', label: '100% — Default' },
                                    { value: '110', label: '110% — Large' },
                                    { value: '125', label: '125% — Extra large' }
                                ], 'Interface scale')
                            },
                            {
                                id: 'appearance-reduce-animations',
                                setting: 'reduceAnimations',
                                icon: 'ki-zap',
                                title: 'Reduce animations',
                                description: 'Disable most interface transitions and motion effects to reduce distractions.',
                                search: 'animations motion reduce accessibility performance transitions',
                                controlHtml: settingsToggleHtml('settingsReduceAnimations', 'reduceAnimations', 'Reduce animations')
                            }
                        ]
                    }
                ]
            },
            language: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'language-select',
                                setting: 'language',
                                icon: 'ki-globe',
                                title: 'Language',
                                description: 'Choose your preferred language for KaiLauncher. English is the default.',
                                search: 'language locale english spanish french german portuguese russian japanese chinese korean',
                                controlHtml: settingsSelectHtml('settingsLanguage', 'language', [
                                    { value: 'en', label: 'English' },
                                    { value: 'es', label: 'Español' },
                                    { value: 'fr', label: 'Français' },
                                    { value: 'de', label: 'Deutsch' },
                                    { value: 'pt', label: 'Português' },
                                    { value: 'ru', label: 'Русский' },
                                    { value: 'ja', label: '日本語' },
                                    { value: 'zh', label: '简体中文' },
                                    { value: 'ko', label: '한국어' }
                                ], 'Language')
                            }
                        ]
                    }
                ]
            },
            minecraft: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'minecraft-selected-version',
                                icon: 'ki-layers',
                                title: 'Selected version',
                                description: 'The Minecraft version currently chosen for quick launch on the Home tab.',
                                search: 'version selected minecraft instance profile',
                                controlHtml: '<div class="settings-value"><i class="ki ki-layers"></i><span id="settingsSelectedVersion">None</span></div>'
                            },
                            {
                                id: 'minecraft-window-width',
                                setting: 'windowWidth',
                                icon: 'ki-maximize',
                                title: 'Default window width',
                                description: 'Width of the Minecraft game window in pixels (320 to 7680).',
                                search: 'window width resolution size pixels game display',
                                controlHtml: `<div class="settings-row-inline"><input id="settingsWindowWidth" class="settings-input" type="number" data-setting-input="windowWidth" min="${SETTINGS_WINDOW_LIMITS.width.min}" max="${SETTINGS_WINDOW_LIMITS.width.max}" step="1" inputmode="numeric" aria-label="Default window width"><span class="settings-unit">px</span></div>`
                            },
                            {
                                id: 'minecraft-window-height',
                                setting: 'windowHeight',
                                icon: 'ki-monitor',
                                title: 'Default window height',
                                description: 'Height of the Minecraft game window in pixels (240 to 4320).',
                                search: 'window height resolution size pixels game display',
                                controlHtml: `<div class="settings-row-inline"><input id="settingsWindowHeight" class="settings-input" type="number" data-setting-input="windowHeight" min="${SETTINGS_WINDOW_LIMITS.height.min}" max="${SETTINGS_WINDOW_LIMITS.height.max}" step="1" inputmode="numeric" aria-label="Default window height"><span class="settings-unit">px</span></div>`
                            },
                            {
                                id: 'minecraft-fullscreen',
                                setting: 'fullscreen',
                                icon: 'ki-maximize',
                                title: 'Fullscreen on launch',
                                description: 'Start Minecraft in fullscreen mode every time the game launches.',
                                search: 'fullscreen borderless window game launch display',
                                controlHtml: settingsToggleHtml('settingsFullscreen', 'fullscreen', 'Fullscreen on launch')
                            },
                            {
                                id: 'minecraft-server',
                                setting: 'server',
                                icon: 'ki-server',
                                title: 'Default server',
                                description: 'Join this server automatically when Minecraft launches. Leave empty to open the main menu.',
                                search: 'server auto join multiplayer address ip quick play',
                                extraHtml: '<div id="settingsServerStatus" class="settings-row-status is-error hidden">Enter a valid server address, for example play.example.net or play.example.net:25565.</div>',
                                controlHtml: `<div class="settings-control-stack">
                                    <input id="settingsServerInput" class="settings-input" type="text" data-setting-input="server" placeholder="play.example.net" autocomplete="off" spellcheck="false" maxlength="259" aria-label="Default server address">
                                </div>`
                            },
                            {
                                id: 'minecraft-extra-args',
                                setting: 'extraGameArgs',
                                icon: 'ki-terminal',
                                title: 'Extra game arguments',
                                description: 'Additional arguments appended to the Minecraft game arguments when launching.',
                                search: 'game arguments launch flags minecraft options',
                                controlHtml: `<div class="settings-control-stack">
                                    <input id="settingsExtraGameArgs" class="settings-input" type="text" data-setting-input="extraGameArgs" placeholder="--demo" autocomplete="off" spellcheck="false" maxlength="2000" aria-label="Extra game arguments">
                                </div>`
                            }
                        ]
                    }
                ]
            },
            accounts: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'accounts-current',
                                icon: 'ki-users',
                                title: 'Current account',
                                titleHtml: '<strong>Current account</strong><span id="settingsAuthStatus">Not signed in</span>',
                                description: 'Sign in with Microsoft to launch Minecraft with your account.',
                                descriptionHtml: '<p id="settingsAccountDescription">Sign in to connect your Microsoft account.</p>',
                                search: 'account microsoft sign in login logout player current profile',
                                controlHtml: `<div class="settings-control-stack">
                                    <div class="settings-account-identity">
                                        <div id="settingsAccountAvatar" class="settings-account-avatar" aria-hidden="true">?</div>
                                        <div class="settings-account-meta"><strong id="settingsAccountName">Not signed in</strong></div>
                                    </div>
                                    <div class="settings-account-buttons">
                                        <button id="settingsLoginButton" class="btn btn-secondary btn-small" type="button">${microsoftIcon}<span>Sign in</span></button>
                                        <button id="settingsLogoutButton" class="btn btn-secondary btn-small" type="button" hidden>Sign out</button>
                                    </div>
                                </div>`
                            },
                            {
                                id: 'accounts-saved',
                                icon: 'ki-users',
                                title: 'Saved accounts',
                                description: 'Switch between saved Microsoft accounts, add another account, or remove one you no longer use.',
                                search: 'accounts saved switch remove add microsoft login list',
                                controlHtml: `<div class="settings-control-stack settings-accounts-stack">
                                    <div id="msAccountsList"></div>
                                    <div class="settings-account-buttons">
                                        <button id="addMsAccountButton" class="btn btn-secondary btn-small" type="button"><i class="ki ki-plus"></i><span>Add account</span></button>
                                    </div>
                                </div>`
                            }
                        ]
                    }
                ]
            },
            developer: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'developer-devtools',
                                icon: 'ki-terminal',
                                title: 'Developer Tools',
                                description: 'Open or close the Chromium DevTools console to inspect KaiLauncher.',
                                search: 'developer tools devtools console inspect debug chromium',
                                controlHtml: '<button id="settingsToggleDevTools" class="btn btn-secondary btn-small" type="button"><i class="ki ki-code"></i><span id="settingsToggleDevToolsLabel">Open DevTools</span></button>'
                            },
                            {
                                id: 'developer-verbose-logging',
                                setting: 'verboseLogging',
                                icon: 'ki-file-text',
                                title: 'Verbose logging',
                                description: 'Write detailed launcher diagnostics to the console and log files for troubleshooting.',
                                search: 'verbose logging debug console diagnostics logs',
                                controlHtml: settingsToggleHtml('settingsVerboseLogging', 'verboseLogging', 'Verbose logging')
                            },
                            {
                                id: 'developer-logs-folder',
                                icon: 'ki-folder',
                                title: 'Logs folder',
                                description: 'Open the folder containing KaiLauncher and Minecraft launch logs.',
                                search: 'logs folder open files diagnostics crash reports',
                                controlHtml: '<button id="settingsOpenLogsFolder" class="btn btn-secondary btn-small" type="button"><i class="ki ki-folder"></i><span>Open Logs Folder</span></button>'
                            }
                        ]
                    }
                ]
            },
            changelog: {
                groups: [
                    {
                        title: '',
                        rows: [
                            {
                                id: 'changelog-version',
                                icon: 'ki-info',
                                title: 'KaiLauncher version',
                                description: 'Installed application version reported by the launcher package metadata.',
                                search: 'version changelog release notes about package',
                                controlHtml: '<span id="settingsAppVersion" class="settings-version-badge">Loading...</span><span id="settingsVersion" class="hidden"></span>'
                            }
                        ]
                    }
                ]
            }
        };

        return layout;
    }

    function buildSettingsRowHtml(row, category) {
        const searchText = [
            row.title || '',
            row.description || '',
            row.search || '',
            category.title || '',
            category.group || ''
        ].join(' ').toLowerCase();

        const titleContent = row.titleHtml || `<strong>${escapeSettingsHtml(row.title)}</strong>`;
        const descriptionContent = row.descriptionHtml || `<p>${escapeSettingsHtml(row.description || '')}</p>`;

        return `<div class="settings-row" data-row="${escapeSettingsHtml(row.id)}"${row.setting ? ` data-setting="${escapeSettingsHtml(row.setting)}"` : ''} data-category="${escapeSettingsHtml(category.id)}" data-search-text="${escapeSettingsHtml(searchText)}">
            <span class="settings-row-icon" aria-hidden="true"><i class="ki ${escapeSettingsHtml(row.icon || 'ki-sliders')}"></i></span>
            <div class="settings-row-copy">
                <div class="settings-row-title">${titleContent}<span class="settings-row-category-tag">${escapeSettingsHtml(category.title)}</span></div>
                ${descriptionContent}
                ${row.extraHtml || ''}
            </div>
            <div class="settings-row-controls">
                <div class="settings-row-control">${row.controlHtml || ''}</div>
                <button class="settings-reset-button" type="button" data-reset-row="${escapeSettingsHtml(row.id)}" title="Reset to default" aria-label="Reset ${escapeSettingsHtml(row.title || 'setting')} to default"><i class="ki ki-rotate-ccw"></i></button>
            </div>
        </div>`;
    }

    function buildSettingsUI() {
        const container = $('settingsRows');
        if (!container || container.dataset.built === 'true') return;

        ensureLauncherSettingsDefaults();
        settingsRowRegistry.clear();

        const layout = buildSettingsLayout();
        let html = '';

        SETTINGS_CATEGORIES.forEach(category => {
            const categoryLayout = layout[category.id];
            if (!categoryLayout) return;

            html += `<div class="settings-category-panel" data-category="${escapeSettingsHtml(category.id)}">`;
            html += `<div class="settings-search-category">${escapeSettingsHtml(category.title)}</div>`;

            categoryLayout.groups.forEach(group => {
                if (group.title) {
                    html += `<div class="settings-subheading">${escapeSettingsHtml(group.title)}</div>`;
                }

                group.rows.forEach(row => {
                    const registered = { ...row, categoryId: category.id, categoryTitle: category.title };
                    settingsRowRegistry.set(row.id, registered);
                    html += buildSettingsRowHtml(row, category);
                });
            });

            if (category.id === 'changelog') {
                html += `<div class="settings-release-notes" data-search-block data-search-text="release notes changelog what's new version history changelog">
                    <div class="settings-subheading">RELEASE NOTES</div>
                    <div class="settings-changelog" id="settingsChangelogList"></div>
                </div>`;
            }

            html += '</div>';
        });

        container.innerHTML = html;
        container.dataset.built = 'true';
        renderSettingsChangelog(launcherSettings.appVersion || '');
    }

    function ensureLauncherSettingsDefaults() {
        const merged = { ...SETTINGS_DEFAULTS };
        Object.entries(launcherSettings || {}).forEach(([key, value]) => {
            if (value !== undefined) merged[key] = value;
        });
        launcherSettings = merged;
    }

    function renderSettingsChangelog(currentVersion) {
        const list = $('settingsChangelogList');
        if (!list) return;

        const versionText = String(currentVersion || '').trim();
        list.replaceChildren();

        RELEASE_NOTES.forEach((entry, index) => {
            const isCurrent = versionText
                ? entry.version === versionText
                : index === 0;

            const card = document.createElement('article');
            card.className = `settings-changelog-entry${isCurrent ? ' current' : ''}`;

            const head = document.createElement('div');
            head.className = 'settings-changelog-head';

            const versionEl = document.createElement('span');
            versionEl.className = 'settings-changelog-version';
            versionEl.textContent = `v${entry.version}`;

            const tagEl = document.createElement('span');
            tagEl.className = 'settings-changelog-tag';
            tagEl.textContent = isCurrent ? 'Current' : entry.tag;

            head.append(versionEl, tagEl);
            card.appendChild(head);

            const ul = document.createElement('ul');
            entry.notes.forEach(note => {
                const li = document.createElement('li');
                li.textContent = note;
                ul.appendChild(li);
            });
            card.appendChild(ul);
            list.appendChild(card);
        });
    }

    function updateSettingsVersionDisplay() {
        const version = launcherSettings.appVersion;
        const formatted = version ? `v${version}` : 'Version unavailable';
        setText('settingsAppVersion', formatted);
        setText('settingsVersion', formatted);
        renderSettingsChangelog(version || '');
    }

    function getSettingsCategoryMeta(categoryId) {
        return SETTINGS_CATEGORIES.find(category => category.id === categoryId) || SETTINGS_CATEGORIES[0];
    }

    function setSettingsPanelHeader(title, description, eyebrow) {
        setText('settingsPanelEyebrow', eyebrow || '');
        setText('settingsPanelTitle', title || '');
        setText('settingsPanelDescription', description || '');
    }

    function updateSettingsPanelHeaderForActiveCategory() {
        const meta = getSettingsCategoryMeta(settingsActiveCategory);
        setSettingsPanelHeader(meta.title, meta.description, meta.group);
    }

    function parseSettingsSearchTokens(query) {
        return String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    }

    function applySettingsSearchFilter() {
        const page = $('settings');
        const rowsContainer = $('settingsRows');
        if (!page || !rowsContainer) return;

        const rawQuery = String(settingsSearchQuery || '');
        const tokens = parseSettingsSearchTokens(rawQuery);
        const searching = tokens.length > 0;
        const clearButton = $('settingsSearchClear');
        if (clearButton) clearButton.classList.toggle('hidden', rawQuery.length === 0);

        page.classList.toggle('searching', searching);

        const panels = Array.from(rowsContainer.querySelectorAll('.settings-category-panel'));
        const rows = Array.from(rowsContainer.querySelectorAll('.settings-row'));
        const blocks = Array.from(rowsContainer.querySelectorAll('[data-search-block]'));
        const emptyState = $('settingsSearchEmpty');

        if (!searching) {
            rows.forEach(row => { row.hidden = false; });
            blocks.forEach(block => { block.hidden = false; });
            panels.forEach(panel => {
                panel.hidden = panel.dataset.category !== settingsActiveCategory;
            });
            rowsContainer.hidden = false;
            if (emptyState) emptyState.classList.add('hidden');
            updateSettingsPanelHeaderForActiveCategory();
            return;
        }

        let visibleRows = 0;
        rows.forEach(row => {
            const text = row.dataset.searchText || '';
            const matches = tokens.every(token => text.includes(token));
            row.hidden = !matches;
            if (matches) visibleRows += 1;
        });

        blocks.forEach(block => {
            const text = (block.dataset.searchText || '').toLowerCase();
            const matches = tokens.every(token => text.includes(token));
            block.hidden = !matches;
        });

        let visiblePanels = 0;
        panels.forEach(panel => {
            const hasRow = Array.from(panel.querySelectorAll('.settings-row')).some(row => !row.hidden);
            const hasBlock = Array.from(panel.querySelectorAll('[data-search-block]')).some(block => !block.hidden);
            const visible = hasRow || hasBlock;
            panel.hidden = !visible;
            if (visible) visiblePanels += 1;
        });

        const trimmedQuery = rawQuery.trim();

        if (visibleRows === 0 && visiblePanels === 0) {
            rowsContainer.hidden = true;
            if (emptyState) {
                emptyState.classList.remove('hidden');
                const text = $('settingsSearchEmptyText');
                if (text) {
                    text.textContent = `No settings match “${trimmedQuery}”. Try a different keyword or clear the search to browse categories.`;
                }
            }
            setSettingsPanelHeader(
                'Search results',
                `No settings match “${trimmedQuery}”.`,
                'SEARCH'
            );
            return;
        }

        if (emptyState) emptyState.classList.add('hidden');
        rowsContainer.hidden = false;
        const resultLabel = `${visibleRows} setting${visibleRows === 1 ? '' : 's'} across all categories`;
        setSettingsPanelHeader(
            'Search results',
            `Showing ${resultLabel} matching “${trimmedQuery}”.`,
            'SEARCH'
        );
    }

    function clearSettingsSearch(options = {}) {
        const input = $('settingsSearchInput');
        if (input) input.value = '';
        settingsSearchQuery = '';
        applySettingsSearchFilter();
        if (options.focus !== false) input?.focus();
    }

    function setActiveSettingsCategory(categoryId, options = {}) {
        const meta = getSettingsCategoryMeta(categoryId);
        settingsActiveCategory = meta.id;

        document.querySelectorAll('#settingsNav [data-settings-category]').forEach(button => {
            const active = button.dataset.settingsCategory === meta.id;
            button.classList.toggle('active', active);
            button.setAttribute('aria-current', active ? 'page' : 'false');
        });

        if (options.clearSearch) {
            const input = $('settingsSearchInput');
            if (input) input.value = '';
            settingsSearchQuery = '';
        }

        applySettingsSearchFilter();

        if (options.scrollToTop !== false) {
            const rowsContainer = $('settingsRows');
            if (rowsContainer) rowsContainer.scrollTop = 0;
        }
    }

    function showSettingsMessage(message, type = 'success') {
        const element = $('settingsMessage');
        if (!element) return;

        element.textContent = message || '';
        element.classList.remove('settings-message-success', 'settings-message-error');

        if (message && type === 'error') {
            element.classList.add('settings-message-error');
        } else if (message && type === 'success') {
            element.classList.add('settings-message-success');
        }
    }

    function applyAccentSetting(accentColor) {
        const rootStyle = document.documentElement.style;
        const value = String(accentColor || '').toLowerCase();
        const palette = ACCENT_PALETTE[value];

        try {
            if (palette) {
                rootStyle.setProperty('--accent', palette.colors[0]);
                rootStyle.setProperty('--accent-hover', palette.colors[1]);
                rootStyle.setProperty('--accent-soft', palette.colors[2]);
                localStorage.setItem('kaiAccent', palette.key);
            } else {
                rootStyle.removeProperty('--accent');
                rootStyle.removeProperty('--accent-hover');
                rootStyle.removeProperty('--accent-soft');
                localStorage.removeItem('kaiAccent');
            }
        } catch (error) {
            console.warn('Could not apply accent color:', error);
        }
        updateThemedLauncherLogos();
    }

    function applyReduceAnimationsSetting(enabled) {
        const active = Boolean(enabled);
        document.documentElement.classList.toggle('reduce-animations', active);
        document.body?.classList.toggle('reduce-animations', active);
    }

    function applyLanguageSetting(language) {
        const value = String(language || 'en').toLowerCase();
        const supported = ['en', 'es', 'fr', 'de', 'pt', 'ru', 'ja', 'zh', 'ko'];
        document.documentElement.lang = supported.includes(value) ? value : 'en';
    }

    async function applyUiScaleSetting(scale) {
        if (!api?.setUiScale) return;
        try {
            await api.setUiScale(String(scale || '100'));
        } catch (error) {
            console.warn('Could not apply interface scale:', error);
        }
    }

    function applyAppearanceSettings(options = {}) {
        applyAccentSetting(launcherSettings.accentColor);
        applyReduceAnimationsSetting(launcherSettings.reduceAnimations);
        applyLanguageSetting(launcherSettings.language);
        if (options.applyScale !== false) {
            applyUiScaleSetting(launcherSettings.uiScale || '100');
        }
    }

    function updateSettingsAccountAvatar(username, mode) {
        const avatar = $('settingsAccountAvatar');
        if (avatar) {
            avatar.replaceChildren();
            const displayName = String(username || '').trim();
            const isMicrosoft = mode === 'Microsoft Account';

            if (isMicrosoft && displayName) {
                const image = document.createElement('img');
                image.alt = `${displayName} avatar`;
                image.src = `https://mc-heads.net/avatar/${encodeURIComponent(displayName)}/64`;
                image.onerror = () => {
                    image.onerror = null;
                    avatar.textContent = displayName.charAt(0).toUpperCase();
                };
                avatar.appendChild(image);
            } else {
                avatar.textContent = (displayName || '?').charAt(0).toUpperCase();
            }
        }

        setText('settingsAccountName', username || 'Not signed in');
    }

    function syncRamInputs() {
        const value = String(ram);
        ['ramSelect', 'settingsRamSelect', 'createRam'].forEach(id => {
            const element = $(id);
            if (!element) return;
            if (element.tagName === 'SELECT' && !Array.from(element.options).some(option => option.value === value)) {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = `${value} GB`;
                element.appendChild(option);
            }
            if (element.value !== value) element.value = value;
        });
        setText('settingsRamValue', `${ram} GB`);
    }

    function persistRamPreference() {
        try {
            localStorage.setItem('kaiLauncherRam', String(ram));
        } catch (error) {
            console.warn('Could not save RAM preference:', error);
        }
    }

    function syncSettingsControls(options = {}) {
        const force = Boolean(options.force);
        const active = document.activeElement;
        const isEditing = element =>
            !force && element === active &&
            (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT');

        document.querySelectorAll('#settingsRows [data-setting-input]').forEach(element => {
            const key = element.dataset.settingInput;
            if (!key) return;
            if (isEditing(element) && element.type !== 'checkbox') return;

            const value = launcherSettings[key];

            if (element.type === 'checkbox') {
                element.checked = Boolean(value);
                return;
            }

            let nextValue = value;
            if (nextValue === undefined || nextValue === null) nextValue = SETTINGS_DEFAULTS[key] ?? '';
            element.value = String(nextValue);

            if (key === 'javaPath') {
                element.classList.remove('settings-input-invalid');
            }
        });

        const directory = $('settingsGameDirectory');
        if (directory) {
            directory.textContent = launcherSettings.gameDirectory || 'Not set';
        }

        syncRamInputs();

        document.querySelectorAll('#settingsRows [data-accent]').forEach(button => {
            const activeAccent = button.dataset.accent === String(launcherSettings.accentColor || '');
            button.classList.toggle('active', activeAccent);
            button.setAttribute('aria-pressed', String(activeAccent));
        });

        const themeName = themes?.[committedThemeId]?.name;
        if (themeName) setText('currentThemeName', themeName);

        setText('settingsSelectedVersion', selectedVersionId || 'None');

        const serverInput = $('settingsServerInput');
        if (serverInput) setServerValidationState(serverInput, !settingsServerIsInvalid(launcherSettings.server));

        updateSettingsVersionDisplay();
    }

    function getSettingsDefaultValue(key) {
        const defaults = launcherSettings && typeof launcherSettings.defaults === 'object'
            ? launcherSettings.defaults
            : null;
        if (defaults && defaults[key] !== undefined) return defaults[key];
        if (SETTINGS_DEFAULTS[key] !== undefined) return SETTINGS_DEFAULTS[key];
        return '';
    }

    function areSettingValuesEqual(key, first, second) {
        if (key === 'ram' || key === 'windowWidth' || key === 'windowHeight') {
            return Number(first) === Number(second);
        }
        if (typeof first === 'boolean' || typeof second === 'boolean') {
            return Boolean(first) === Boolean(second);
        }
        if (key === 'gameDirectory' || key === 'javaPath') {
            const normalize = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
            return normalize(first) === normalize(second);
        }
        return String(first ?? '') === String(second ?? '');
    }

    function refreshSettingsResetStates() {
        document.querySelectorAll('#settingsRows [data-reset-row]').forEach(button => {
            const rowId = button.dataset.resetRow;
            const row = settingsRowRegistry.get(rowId);
            const iconOnlyLabel = button.getAttribute('aria-label') || 'Reset setting to default';

            if (!row) {
                button.disabled = true;
                return;
            }

            if (row.customReset === 'theme') {
                const isDefault = committedThemeId === 'monochrome';
                button.disabled = isDefault;
                button.title = isDefault ? 'Theme is already the default' : 'Reset theme to default';
                button.setAttribute('aria-label', isDefault ? 'Theme is already the default' : 'Reset Theme to default');
                return;
            }

            if (!row.setting) {
                button.disabled = true;
                button.title = 'No default value to reset';
                button.setAttribute('aria-label', `${row.title || 'Setting'} has no default value to reset`);
                return;
            }

            const defaultValue = getSettingsDefaultValue(row.setting);
            const isDefault = areSettingValuesEqual(row.setting, launcherSettings[row.setting], defaultValue);
            button.disabled = isDefault;
            button.title = isDefault ? 'Already at default' : `Reset ${row.title || 'setting'} to default`;
            button.setAttribute('aria-label', isDefault
                ? `${row.title || 'Setting'} is already at default`
                : `Reset ${row.title || 'setting'} to default`
            );

            if (!iconOnlyLabel) return;
        });
    }

    function clampSettingsDimension(value, fallback, limits) {
        const number = Number(value);
        if (!Number.isFinite(number)) return fallback;
        return Math.min(limits.max, Math.max(limits.min, Math.round(number)));
    }

    function normalizeSettingsText(value, maxLength = 2000) {
        return String(value ?? '').replace(/\0/g, '').slice(0, maxLength);
    }

    function settingsServerIsInvalid(server) {
        const value = String(server || '').trim();
        return Boolean(value) && !SETTINGS_SERVER_PATTERN.test(value);
    }

    function setServerValidationState(input, valid) {
        if (input) input.classList.toggle('settings-input-invalid', !valid);
        const status = $('settingsServerStatus');
        if (status) status.classList.toggle('hidden', valid);
    }

    function isAbsoluteJavaPath(value) {
        const text = String(value || '').trim();
        if (!text) return true;
        return /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\') || text.startsWith('/');
    }

    function updateJavaPathStatus(text, state = '') {
        const status = $('settingsJavaPathStatus');
        if (!status) return;
        status.textContent = text;
        status.className = `settings-row-status${state ? ` ${state}` : ''}`;
    }

    function removePendingSettingKeys(keys) {
        keys.forEach(key => {
            if (settingsPendingPatch && Object.prototype.hasOwnProperty.call(settingsPendingPatch, key)) {
                delete settingsPendingPatch[key];
            }
        });
    }

    async function saveSettingsPatch(patch, options = {}) {
        const revertOnError = options.revertOnError !== false;
        if (!patch || !Object.keys(patch).length) return { ok: true };

        try {
            if (!api.saveLauncherSettings) {
                throw new Error('Settings save API is not available.');
            }

            const result = await api.saveLauncherSettings(patch);
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not save launcher settings.');
            }

            const saved = result.settings && typeof result.settings === 'object'
                ? result.settings
                : patch;

            launcherSettings = {
                ...launcherSettings,
                ...saved
            };

            if (Number.isFinite(Number(launcherSettings.ram)) && Number(launcherSettings.ram) >= 1) {
                ram = Number(launcherSettings.ram);
                persistRamPreference();
            }

            applyAppearanceSettings({ applyScale: false });
            if (Object.prototype.hasOwnProperty.call(patch, 'uiScale')) {
                await applyUiScaleSetting(launcherSettings.uiScale);
            }

            syncSettingsControls();
            refreshSettingsResetStates();

            if (!options.silent) {
                showSettingsMessage(options.successMessage || 'Settings saved');
            }

            return { ok: true, settings: launcherSettings };
        } catch (error) {
            console.error('Settings save error:', error);
            showSettingsMessage(error.message || 'Settings could not be saved.', 'error');

            if (revertOnError) {
                syncSettingsControls({ force: true });
                refreshSettingsResetStates();
                applyAppearanceSettings({ applyScale: false });
            }

            return { ok: false, error: error.message || 'Settings could not be saved.' };
        }
    }

    function flushPendingSettingsSave(options = {}) {
        if (settingsSaveTimer) {
            clearTimeout(settingsSaveTimer);
            settingsSaveTimer = null;
        }

        const patch = settingsPendingPatch;
        settingsPendingPatch = {};

        if (!patch || !Object.keys(patch).length) {
            return Promise.resolve({ ok: true });
        }

        return saveSettingsPatch(patch, options);
    }

    function queueSettingsPatch(patch, options = {}) {
        if (!patch || !Object.keys(patch).length) {
            return Promise.resolve({ ok: true });
        }

        Object.assign(settingsPendingPatch, patch);

        if (settingsSaveTimer) {
            clearTimeout(settingsSaveTimer);
            settingsSaveTimer = null;
        }

        if (options && options.immediate) {
            return flushPendingSettingsSave();
        }

        settingsSaveTimer = setTimeout(() => {
            settingsSaveTimer = null;
            flushPendingSettingsSave({ silent: true });
        }, 450);

        return Promise.resolve({ ok: true, queued: true });
    }

    function handleSettingInput(el) {
        if (!el) return;
        const key = el.dataset.settingInput;
        if (!key) return;

        if (key === 'server') {
            const value = String(el.value || '').trim();
            if (value && !SETTINGS_SERVER_PATTERN.test(value)) {
                removePendingSettingKeys(['server']);
                setServerValidationState(el, false);
                return;
            }
            setServerValidationState(el, true);
            queueSettingsPatch({ server: value });
            return;
        }

        if (key === 'extraJvmArgs' || key === 'extraGameArgs') {
            let value = normalizeSettingsText(el.value, 2000);
            if (el.value !== value) el.value = value;
            queueSettingsPatch({ [key]: value });
        }
    }

    async function commitJavaPathInput(input) {
        const raw = String(input?.value || '').trim();

        if (!raw) {
            input?.classList.remove('settings-input-invalid');
            removePendingSettingKeys(['javaPath']);
            const result = await saveSettingsPatch({ javaPath: '' }, { revertOnError: true });
            if (result.ok) {
                updateJavaPathStatus('Using automatic Java detection (PATH / JAVA_HOME or managed runtime).');
                showSettingsMessage('Java executable reset to automatic detection.', 'success');
            }
            return;
        }

        if (!isAbsoluteJavaPath(raw)) {
            input?.classList.add('settings-input-invalid');
            updateJavaPathStatus('Java path must be an absolute path to a Java executable.', 'is-error');
            showSettingsMessage('Java path must be an absolute path to a Java executable.', 'error');
            return;
        }

        input?.classList.add('settings-input-invalid');
        updateJavaPathStatus('Validating custom Java executable...');

        try {
            if (!api.validateJavaPath) throw new Error('Java validation API is not available.');
            const validation = await api.validateJavaPath(raw);
            if (!validation || validation.success === false || validation.valid === false) {
                throw new Error(validation?.error || 'Selected file is not a valid Java executable.');
            }

            input?.classList.remove('settings-input-invalid');
            const resolvedPath = validation.javaPath || raw;
            removePendingSettingKeys(['javaPath']);
            const result = await saveSettingsPatch({ javaPath: resolvedPath }, { revertOnError: true });
            if (result.ok) {
                if (input) input.value = resolvedPath;
                updateJavaPathStatus(
                    `Custom Java ${validation.javaVersion || validation.majorVersion || ''} — ${resolvedPath}`,
                    'is-good'
                );
                showSettingsMessage('Java executable updated.', 'success');
                if (selectedVersionId) detectJava();
            }
        } catch (error) {
            input?.classList.add('settings-input-invalid');
            updateJavaPathStatus(error.message || 'Selected file is not a valid Java executable.', 'is-error');
            showSettingsMessage(error.message || 'Selected file is not a valid Java executable.', 'error');
        }
    }

    async function handleSettingChange(el) {
        if (!el) return;
        const key = el.dataset.settingInput;
        if (!key) return;

        if (key === 'ram') {
            const value = Number(el.value);
            if (!Number.isFinite(value) || value < 2 || value > 16) {
                syncSettingsControls({ force: true });
                showSettingsMessage('RAM must be between 2 GB and 16 GB.', 'error');
                return;
            }
            ram = Math.round(value);
            persistRamPreference();
            syncRamInputs();
            removePendingSettingKeys(['ram']);
            await queueSettingsPatch({ ram: ram }, { immediate: true });
            return;
        }

        if (key === 'windowWidth' || key === 'windowHeight') {
            const limits = key === 'windowWidth'
                ? SETTINGS_WINDOW_LIMITS.width
                : SETTINGS_WINDOW_LIMITS.height;
            const fallback = Number(launcherSettings[key]) || SETTINGS_DEFAULTS[key];
            const clamped = clampSettingsDimension(el.value, fallback, limits);
            el.value = String(clamped);
            removePendingSettingKeys([key]);
            await queueSettingsPatch({ [key]: clamped }, { immediate: true });
            return;
        }

        if (key === 'server') {
            const value = String(el.value || '').trim();
            if (value && !SETTINGS_SERVER_PATTERN.test(value)) {
                setServerValidationState(el, false);
                showSettingsMessage('Invalid default server address. Use host or host:port.', 'error');
                return;
            }
            el.value = value;
            setServerValidationState(el, true);
            removePendingSettingKeys(['server']);
            await queueSettingsPatch({ server: value }, { immediate: true });
            return;
        }

        if (key === 'extraJvmArgs' || key === 'extraGameArgs') {
            const value = normalizeSettingsText(el.value, 2000).trim();
            el.value = value;
            removePendingSettingKeys([key]);
            await queueSettingsPatch({ [key]: value }, { immediate: true });
            return;
        }

        if (key === 'javaPath') {
            await commitJavaPathInput(el);
            return;
        }

        if (el.type === 'checkbox') {
            const value = Boolean(el.checked);
            if (key === 'reduceAnimations') applyReduceAnimationsSetting(value);
            removePendingSettingKeys([key]);
            await queueSettingsPatch({ [key]: value }, { immediate: true });
            return;
        }

        if (el.tagName === 'SELECT') {
            const value = String(el.value);
            removePendingSettingKeys([key]);
            await queueSettingsPatch({ [key]: value }, { immediate: true });
        }
    }

    function collectSettings() {
        const ramSelect = $('settingsRamSelect');
        const widthInput = $('settingsWindowWidth');
        const heightInput = $('settingsWindowHeight');
        const serverInput = $('settingsServerInput');

        return {
            gameDirectory: String(launcherSettings.gameDirectory || ''),
            ram: Number(ramSelect?.value ?? ram),
            fullscreen: Boolean($('settingsFullscreen')?.checked),
            discordRpc: Boolean($('settingsDiscordRpc')?.checked),
            cloudSync: Boolean($('settingsCloudSync')?.checked),
            crashReporting: Boolean($('settingsCrashReporting')?.checked),
            startMaximized: Boolean($('settingsStartMaximized')?.checked),
            whilePlaying: String($('settingsWhilePlaying')?.value || launcherSettings.whilePlaying || 'keep'),
            javaPath: String($('settingsJavaPathInput')?.value || '').trim(),
            extraJvmArgs: normalizeSettingsText($('settingsExtraJvmArgs')?.value || '', 2000).trim(),
            accentColor: String(launcherSettings.accentColor || ''),
            uiScale: String($('settingsUiScale')?.value || launcherSettings.uiScale || '100'),
            reduceAnimations: Boolean($('settingsReduceAnimations')?.checked),
            language: String($('settingsLanguage')?.value || launcherSettings.language || 'en'),
            windowWidth: Number(widthInput?.value),
            windowHeight: Number(heightInput?.value),
            server: String(serverInput?.value || '').trim(),
            extraGameArgs: normalizeSettingsText($('settingsExtraGameArgs')?.value || '', 2000).trim(),
            verboseLogging: Boolean($('settingsVerboseLogging')?.checked)
        };
    }

    function validateSettingsPayload(settings) {
        if (!settings.gameDirectory || !String(settings.gameDirectory).trim()) {
            throw new Error('Please choose a game directory.');
        }
        if (!Number.isFinite(settings.ram) || settings.ram < 2 || settings.ram > 16) {
            throw new Error('RAM must be between 2 GB and 16 GB.');
        }
        if (
            !Number.isInteger(settings.windowWidth) ||
            settings.windowWidth < SETTINGS_WINDOW_LIMITS.width.min ||
            settings.windowWidth > SETTINGS_WINDOW_LIMITS.width.max
        ) {
            throw new Error(`Window width must be a whole number between ${SETTINGS_WINDOW_LIMITS.width.min} and ${SETTINGS_WINDOW_LIMITS.width.max}.`);
        }
        if (
            !Number.isInteger(settings.windowHeight) ||
            settings.windowHeight < SETTINGS_WINDOW_LIMITS.height.min ||
            settings.windowHeight > SETTINGS_WINDOW_LIMITS.height.max
        ) {
            throw new Error(`Window height must be a whole number between ${SETTINGS_WINDOW_LIMITS.height.min} and ${SETTINGS_WINDOW_LIMITS.height.max}.`);
        }
        if (settings.server && !SETTINGS_SERVER_PATTERN.test(settings.server)) {
            throw new Error('Invalid default server address. Use host or host:port.');
        }
        if (String(settings.extraJvmArgs || '').length > 2000 || String(settings.extraGameArgs || '').length > 2000) {
            throw new Error('Extra arguments must be 2000 characters or fewer.');
        }
        if (settings.javaPath && !isAbsoluteJavaPath(settings.javaPath)) {
            throw new Error('Java path must be an absolute path to a Java executable.');
        }
        return settings;
    }

    function resetThemeToDefault() {
        committedThemeId = 'monochrome';
        previewThemeId = 'monochrome';
        try {
            localStorage.setItem('kaiLauncherTheme', 'monochrome');
        } catch (error) {
            console.warn('Could not save theme preference:', error);
        }
        applyTheme('monochrome');
    }

    async function resetSettingsRow(rowId) {
        const row = settingsRowRegistry.get(rowId);
        if (!row) return;

        if (row.customReset === 'theme') {
            resetThemeToDefault();
            refreshSettingsResetStates();
            showSettingsMessage('Theme reset to default.', 'success');
            return;
        }

        if (!row.setting) return;

        removePendingSettingKeys([row.setting]);
        const defaultValue = getSettingsDefaultValue(row.setting);
        const patch = { [row.setting]: defaultValue };

        if (row.setting === 'javaPath') {
            patch.javaPath = '';
        }

        const result = await saveSettingsPatch(patch, { revertOnError: true });
        if (!result.ok) return;

        if (row.setting === 'accentColor') {
            applyAccentSetting(launcherSettings.accentColor);
        }

        syncSettingsControls({ force: true });
        refreshSettingsResetStates();

        if (row.setting === 'javaPath') {
            updateJavaPathStatus('Using automatic Java detection (PATH / JAVA_HOME or managed runtime).');
            if (selectedVersionId) detectJava();
        }

        if (row.setting === 'uiScale') {
            await applyUiScaleSetting(launcherSettings.uiScale);
        }

        showSettingsMessage(`${row.title || 'Setting'} reset to default.`, 'success');
    }

    async function changeAccentColor(value) {
        const nextValue = String(value || '').trim().toLowerCase();
        if (String(launcherSettings.accentColor || '') === nextValue) return;

        applyAccentSetting(nextValue);
        const result = await saveSettingsPatch(
            { accentColor: nextValue },
            { revertOnError: true, successMessage: 'Accent color updated' }
        );

        if (!result.ok) {
            applyAccentSetting(launcherSettings.accentColor);
        }
    }

    function refreshSettingsAccountDisplay() {
        const mode = $('profileMode')?.textContent || 'Not signed in';
        const username = $('profileName')?.textContent || 'Not signed in';

        setText('settingsAuthStatus', mode);
        updateSettingsAccountAvatar(username, mode);

        const description = $('settingsAccountDescription');
        if (description) {
            description.textContent =
                mode === 'Preview Mode'
                    ? 'You are exploring KaiLauncher without signing in.'
                    : mode === 'Microsoft Account'
                        ? 'Your Microsoft account is connected.'
                        : 'Sign in to connect your Microsoft account.';
        }

        updateAuthButtons();
    }

    async function openGameFolderAction() {
        try {
            if (!api.openGameFolder) throw new Error('Open folder API is not available.');
            const result = await api.openGameFolder();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not open game folder.');
            }
            showSettingsMessage('Opened game folder.', 'success');
        } catch (error) {
            showSettingsMessage(error.message || 'Could not open game folder.', 'error');
        }
    }

    async function chooseGameDirectory() {
        try {
            if (!api.chooseGameDirectory) {
                throw new Error('Directory picker is not available.');
            }

            const result = await api.chooseGameDirectory();
            if (!result || result.success === false) {
                if (result?.canceled) return;
                throw new Error(result?.error || 'Could not choose game directory.');
            }
            if (result.canceled) return;

            const directory = result.gameDirectory || result.directory || result.path;
            if (!directory) {
                throw new Error('The selected directory was not returned.');
            }

            launcherSettings.gameDirectory = directory;
            syncSettingsControls({ force: true });
            refreshSettingsResetStates();
            showSettingsMessage('Game directory updated. New installs and launches will use this folder.', 'success');
        } catch (error) {
            showSettingsMessage(error.message || 'Directory selection failed.', 'error');
        }
    }

    async function chooseJavaExecutable() {
        try {
            if (!api.chooseJavaExecutable) {
                throw new Error('Java file picker is not available.');
            }

            const result = await api.chooseJavaExecutable();
            if (!result || result.success === false) {
                if (result?.canceled) return;
                throw new Error(result?.error || 'Could not select a Java executable.');
            }
            if (result.canceled) return;

            if (result.settings && typeof result.settings === 'object') {
                launcherSettings = { ...launcherSettings, ...result.settings };
            } else if (result.javaPath) {
                launcherSettings.javaPath = result.javaPath;
            }

            syncSettingsControls({ force: true });
            refreshSettingsResetStates();
            updateJavaPathStatus(
                `Custom Java ${result.javaVersion || result.majorVersion || ''} — ${result.javaPath || launcherSettings.javaPath}`,
                'is-good'
            );
            showSettingsMessage(`Java executable selected: ${result.javaPath || launcherSettings.javaPath}`, 'success');
            if (selectedVersionId) detectJava();
        } catch (error) {
            showSettingsMessage(error.message || 'Java executable selection failed.', 'error');
        }
    }

    async function detectSystemJavaForSettings() {
        try {
            if (!api.detectSystemJava) {
                throw new Error('Java detection API is not available.');
            }

            updateJavaPathStatus('Detecting Java...');

            const result = await api.detectSystemJava();
            if (!result || result.success === false) {
                const message = result?.error || 'No Java installation was detected.';
                updateJavaPathStatus(message, 'is-error');
                showSettingsMessage(message, 'error');
                return;
            }

            const source = result.custom ? 'Custom Java' : (result.source || 'System Java');
            const summary = `${source} ${result.javaVersion || result.majorVersion || ''} — ${result.javaPath || ''}`.trim();
            updateJavaPathStatus(summary, 'is-good');
            showSettingsMessage(`Detected ${summary}`, 'success');
        } catch (error) {
            const message = error.message || 'Java detection failed.';
            updateJavaPathStatus(message, 'is-error');
            showSettingsMessage(message, 'error');
        }
    }

    async function refreshCustomJavaStatus() {
        const savedPath = String(launcherSettings.javaPath || '');

        if (!savedPath) {
            updateJavaPathStatus('Using automatic Java detection (PATH / JAVA_HOME or managed runtime).');
            return;
        }

        updateJavaPathStatus('Validating custom Java executable...');

        try {
            if (!api.validateJavaPath) return;
            const result = await api.validateJavaPath(savedPath);
            if (String(launcherSettings.javaPath || '') !== savedPath) return;

            if (result?.success) {
                updateJavaPathStatus(
                    `Custom Java ${result.javaVersion || result.majorVersion || ''} — ${savedPath}`,
                    'is-good'
                );
            } else {
                updateJavaPathStatus(result?.error || 'Configured Java executable could not be validated.', 'is-error');
            }
        } catch (error) {
            if (String(launcherSettings.javaPath || '') !== savedPath) return;
            updateJavaPathStatus(error.message || 'Configured Java executable could not be validated.', 'is-error');
        }
    }

    async function loadSettingsCacheSize() {
        const display = $('settingsCacheSize');
        if (!display) return;

        display.textContent = 'Calculating...';

        try {
            if (!api.getCacheSize) throw new Error('Cache API is not available.');
            const result = await api.getCacheSize();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not read cache size.');
            }
            settingsCacheBytes = Number(result.bytes) || 0;
            display.textContent = result.formatted || '0 B';
        } catch (error) {
            console.warn('Cache size error:', error);
            display.textContent = 'Unavailable';
        }
    }

    async function clearLauncherCache() {
        const button = $('settingsClearCache');
        const label = $('settingsClearCacheLabel');
        if (button) button.disabled = true;
        if (label) label.textContent = 'Clearing...';

        try {
            if (!api.clearCache) throw new Error('Cache API is not available.');
            const result = await api.clearCache();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not clear cache.');
            }

            settingsCacheBytes = Number(result.bytes) || 0;
            const sizeDisplay = $('settingsCacheSize');
            if (sizeDisplay) sizeDisplay.textContent = result.formatted || '0 B';

            showSettingsMessage(
                result.freedFormatted
                    ? `Cache cleared — freed ${result.freedFormatted}.`
                    : 'Cache cleared.',
                'success'
            );
        } catch (error) {
            showSettingsMessage(error.message || 'Could not clear cache.', 'error');
        } finally {
            if (button) button.disabled = false;
            if (label) label.textContent = 'Clear Cache';
        }
    }

    async function toggleDevToolsAction() {
        const button = $('settingsToggleDevTools');
        const label = $('settingsToggleDevToolsLabel');
        if (button) button.disabled = true;

        try {
            if (!api.toggleDevTools) throw new Error('DevTools API is not available.');
            const result = await api.toggleDevTools();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not toggle DevTools.');
            }
            if (label) label.textContent = result.open ? 'Close DevTools' : 'Open DevTools';
            showSettingsMessage(result.open ? 'DevTools opened.' : 'DevTools closed.', 'success');
        } catch (error) {
            showSettingsMessage(error.message || 'Could not toggle DevTools.', 'error');
        } finally {
            if (button) button.disabled = false;
        }
    }

    async function openLogsFolderAction() {
        try {
            if (!api.openLogsFolder) throw new Error('Logs folder API is not available.');
            const result = await api.openLogsFolder();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not open logs folder.');
            }
            showSettingsMessage('Opened logs folder.', 'success');
        } catch (error) {
            showSettingsMessage(error.message || 'Could not open logs folder.', 'error');
        }
    }

    function setupTermsModal() {
        const modal = $('termsModal');
        if (!modal) return;

        const openModal = () => {
            modal.classList.remove('hidden');
            modal.setAttribute('aria-hidden', 'false');
        };

        const closeModal = () => {
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
        };

        $('openTermsButton')?.addEventListener('click', openModal);
        $('closeTermsModal')?.addEventListener('click', closeModal);
        $('closeTermsModalFooter')?.addEventListener('click', closeModal);

        modal.addEventListener('click', event => {
            if (event.target === modal) closeModal();
        });

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
                closeModal();
            }
        });
    }

    async function saveLauncherSettings() {
        if (settingsSaveTimer) {
            clearTimeout(settingsSaveTimer);
            settingsSaveTimer = null;
        }
        settingsPendingPatch = {};

        let settings;
        try {
            settings = validateSettingsPayload(collectSettings());
        } catch (error) {
            showSettingsMessage(error.message || 'Settings could not be saved.', 'error');
            return;
        }

        setButtonState('saveSettings', true, 'Saving...');

        try {
            if (!api.saveLauncherSettings) {
                throw new Error('Settings save API is not available.');
            }

            const result = await api.saveLauncherSettings(settings);
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not save launcher settings.');
            }

            const saved = result.settings && typeof result.settings === 'object'
                ? result.settings
                : settings;

            launcherSettings = {
                ...launcherSettings,
                ...saved
            };

            if (Number.isFinite(Number(launcherSettings.ram)) && Number(launcherSettings.ram) >= 1) {
                ram = Number(launcherSettings.ram);
                persistRamPreference();
            }

            applyAppearanceSettings({ applyScale: false });
            await applyUiScaleSetting(launcherSettings.uiScale);
            updateSettingsUI();

            if (selectedVersionId) detectJava();
            refreshCustomJavaStatus();

            showSettingsMessage('Settings saved successfully!', 'success');
        } catch (error) {
            showSettingsMessage(error.message || 'Settings could not be saved.', 'error');
        } finally {
            setButtonState('saveSettings', false, 'Save Settings');
        }
    }

    function setupSettings() {
        if (settingsUIInitialized) return;

        ensureLauncherSettingsDefaults();
        buildSettingsUI();
        settingsUIInitialized = true;

        const searchInput = $('settingsSearchInput');
        searchInput?.addEventListener('input', () => {
            settingsSearchQuery = searchInput.value || '';
            applySettingsSearchFilter();
        });
        searchInput?.addEventListener('keydown', event => {
            if (event.key === 'Escape' && searchInput.value) {
                event.preventDefault();
                clearSettingsSearch();
            }
        });

        $('settingsSearchClear')?.addEventListener('click', () => clearSettingsSearch());
        $('settingsEmptyClearSearch')?.addEventListener('click', () => clearSettingsSearch());

        document.querySelectorAll('#settingsNav [data-settings-category]').forEach(button => {
            button.addEventListener('click', () => {
                const hadSearch = Boolean(settingsSearchQuery || $('settingsSearchInput')?.value);
                setActiveSettingsCategory(button.dataset.settingsCategory, { clearSearch: hadSearch });

                if (button.dataset.settingsCategory === 'storage') loadSettingsCacheSize();
                if (button.dataset.settingsCategory === 'java') refreshCustomJavaStatus();
                if (button.dataset.settingsCategory === 'accounts') {
                    renderMsAccountsList();
                    refreshSettingsAccountDisplay();
                }
            });
        });

        const rowsContainer = $('settingsRows');

        rowsContainer?.addEventListener('change', event => {
            const control = event.target.closest?.('[data-setting-input]');
            if (control) handleSettingChange(control);
        });

        rowsContainer?.addEventListener('input', event => {
            const control = event.target.closest?.('[data-setting-input]');
            if (!control) return;
            if (control.type === 'checkbox' || control.tagName === 'SELECT') return;
            handleSettingInput(control);
        });

        rowsContainer?.addEventListener('click', event => {
            const resetButton = event.target.closest?.('[data-reset-row]');
            if (resetButton) {
                if (!resetButton.disabled) resetSettingsRow(resetButton.dataset.resetRow);
                return;
            }

            const accentButton = event.target.closest?.('[data-accent]');
            if (accentButton) {
                changeAccentColor(accentButton.dataset.accent || '');
            }
        });

        $('settingsBrowseDirectory')?.addEventListener('click', chooseGameDirectory);
        $('settingsOpenGameFolder')?.addEventListener('click', openGameFolderAction);
        $('settingsClearCache')?.addEventListener('click', clearLauncherCache);
        $('settingsBrowseJava')?.addEventListener('click', chooseJavaExecutable);
        $('settingsDetectSystemJava')?.addEventListener('click', detectSystemJavaForSettings);
        $('settingsToggleDevTools')?.addEventListener('click', toggleDevToolsAction);
        $('settingsOpenLogsFolder')?.addEventListener('click', openLogsFolderAction);
        $('saveSettings')?.addEventListener('click', saveLauncherSettings);

        setupTermsModal();
        setActiveSettingsCategory('launcher', { scrollToTop: false });
        syncSettingsControls({ force: true });
        refreshSettingsResetStates();
    }

    function updateSettingsUI() {
        syncSettingsControls({ force: true });
        refreshSettingsResetStates();
        updateSettingsVersionDisplay();
        setText('settingsSelectedVersion', selectedVersionId || 'None');
    }

    async function loadLauncherSettings() {
        try {
            if (!api.getLauncherSettings) {
                throw new Error('Settings API is not available.');
            }

            const result = await api.getLauncherSettings();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not load launcher settings.');
            }

            launcherSettings = {
                ...launcherSettings,
                ...result
            };

            if (Number.isFinite(Number(result.ram)) && Number(result.ram) >= 1) {
                ram = Number(result.ram);
                persistRamPreference();
            }

            syncRamInputs();
            updateSettingsUI();
            applyAppearanceSettings();
            refreshCustomJavaStatus();
            loadSettingsCacheSize();
            refreshSettingsAccountDisplay();
        } catch (error) {
            console.error('Settings loading error:', error);
            showSettingsMessage(error.message || 'Could not load settings.', 'error');
        }
    }

    // ========================================
    // SETTINGS INFORMATION REFRESH
    // ========================================

    async function refreshSettingsInformation() {
        setText('settingsAppVersion', 'Loading...');

        if (selectedVersionId) {
            detectJava();
        } else {
            setText('settingsJavaStatus', 'Select a Minecraft version first.');
        }

        refreshCustomJavaStatus();
        loadSettingsCacheSize();

        try {
            if (!api.getLauncherSettings) {
                throw new Error('Settings API is not available.');
            }

            const result = await api.getLauncherSettings();
            if (!result || result.success === false) {
                throw new Error(result?.error || 'Could not retrieve app information.');
            }

            launcherSettings = {
                ...launcherSettings,
                ...result
            };

            if (Number.isFinite(Number(result.ram)) && Number(result.ram) >= 1) {
                ram = Number(result.ram);
                persistRamPreference();
                syncRamInputs();
            }

            updateSettingsUI();
            applyAppearanceSettings();
            refreshSettingsAccountDisplay();
        } catch (error) {
            console.error('Settings information error:', error);
            setText('settingsAppVersion', 'Version unavailable');
        }

        await renderMsAccountsList();
    }

    // ========================================
    // RAM SETTINGS
    // ========================================

    function setupRamSettings() {
        let savedRam = 4;

        try {
            savedRam =
                Number(localStorage.getItem('kaiLauncherRam')) || 4;
        } catch (error) {
            console.warn('Could not read RAM preference:', error);
        }

        if (Number.isFinite(savedRam) && savedRam >= 1) {
            ram = savedRam;
        }

        const inputs = [
            $('ramSelect'),
            $('settingsRamSelect'),
            $('createRam')
        ];

        inputs.forEach(input => {
            if (!input) return;

            input.value = String(ram);

            input.addEventListener('change', () => {
                const value = Number(input.value);

                if (!Number.isFinite(value) || value < 1) return;

                ram = value;

                inputs.forEach(other => {
                    if (other) other.value = String(ram);
                });

                setText('settingsRamValue', `${ram} GB`);
            });
        });

        $('saveSettings')?.addEventListener('click', () => {
            try {
                localStorage.setItem('kaiLauncherRam', String(ram));
                localStorage.setItem(
                    'kaiLauncherVersion',
                    selectedVersionId
                );
            } catch (error) {
                console.warn('Could not save settings:', error);
            }
        });
    }

    // ========================================
    // MINECRAFT VERSIONS
    // ========================================

    function addVersionOption(select, version) {
        if (!select) return;

        const option = document.createElement('option');
        option.value = version.id;
        option.textContent = version.id;

        select.appendChild(option);
    }

    function updateVersionLabels() {
        setText(
            'selectedVersion',
            selectedVersionId || 'No version selected'
        );

        setText(
            'versionDisplay',
            selectedVersionId || 'No version selected'
        );

        setText(
            'settingsSelectedVersion',
            selectedVersionId || 'None'
        );

        if ($('version')) {
            $('version').value = selectedVersionId;
        }

        if ($('createMinecraftVersion')) {
            $('createMinecraftVersion').value = selectedVersionId;
        }

        updateSidebarSessionCard();
    }

    function selectVersion(versionId) {
        if (!versionId) return;

        selectedVersionId = versionId;

        try {
            localStorage.setItem(
                'kaiLauncherVersion',
                versionId
            );
        } catch (error) {
            console.warn('Could not save selected version:', error);
        }

        updateVersionLabels();
        updateAuthButtons();
    }

    function renderVersionList() {
        const container = $('versionList');

        if (!container) return;

        container.replaceChildren();

        const search = (
            $('versionSearch')?.value || ''
        ).toLowerCase();

        const filter = $('versionType')?.value || 'all';

        const filtered = minecraftVersions.filter(version =>
            version.id.toLowerCase().includes(search) &&
            (filter === 'all' || version.type === filter)
        );

        if (!filtered.length) {
            const empty = document.createElement('div');

            empty.className = 'empty-state';
            empty.textContent = 'No Minecraft versions found.';

            container.appendChild(empty);
            return;
        }

        filtered.forEach(version => {
            const item = document.createElement('button');

            item.type = 'button';
            item.className = 'version-card';

            if (version.id === selectedVersionId) {
                item.classList.add('active');
            }

            const name = document.createElement('span');

            name.className = 'version-name';
            name.textContent = version.id;

            const type = document.createElement('span');

            type.className = 'version-type';
            type.textContent = version.type || 'Unknown';

            item.append(name, type);

            item.addEventListener('click', () => {
                selectVersion(version.id);
                renderVersionList();
                detectJava();
            });

            container.appendChild(item);
        });
    }

    async function loadMinecraftVersions() {
        showMessage(
            'manifestStatus',
            'Loading Minecraft versions...'
        );

        try {
            const result = await api.getMinecraftVersions();

            if (!result || result.success === false) {
                throw new Error(
                    result?.error || 'Could not load versions.'
                );
            }

            minecraftVersions = Array.isArray(result)
                ? result
                : (result.versions || []);

            if (!minecraftVersions.length) {
                throw new Error(
                    'No Minecraft versions were returned.'
                );
            }

            const versionSelect = $('version');
            const createSelect = $('createMinecraftVersion');

            if (versionSelect) versionSelect.replaceChildren();
            if (createSelect) createSelect.replaceChildren();

            minecraftVersions.forEach(version => {
                addVersionOption(versionSelect, version);
                addVersionOption(createSelect, version);
            });

            let savedVersion = null;

            try {
                savedVersion = localStorage.getItem(
                    'kaiLauncherVersion'
                );
            } catch (error) {
                console.warn('Could not read saved version:', error);
            }

            const savedExists = minecraftVersions.some(
                version => version.id === savedVersion
            );

            const latestRelease = minecraftVersions.find(
                version => version.type === 'release'
            );

            selectedVersionId = savedExists
                ? savedVersion
                : (latestRelease?.id || minecraftVersions[0].id);

            updateVersionLabels();
            renderVersionList();

            showMessage(
                'manifestStatus',
                `${minecraftVersions.length} Minecraft versions available.`
            );

            $('versionSearch')?.addEventListener(
                'input',
                renderVersionList
            );

            $('versionType')?.addEventListener(
                'change',
                renderVersionList
            );

            $('version')?.addEventListener('change', event => {
                selectVersion(event.target.value);
                detectJava();
            });

            $('createMinecraftVersion')?.addEventListener(
                'change',
                event => {
                    if (event.target.value) {
                        selectVersion(event.target.value);
                    }
                }
            );

            updateAuthButtons();
        } catch (error) {
            showMessage(
                'manifestStatus',
                error.message || 'Version loading failed.'
            );

            showMessage(
                'message',
                error.message || 'Could not load Minecraft versions.'
            );
        }
    }

    // ========================================
    // INSTALLATION PROGRESS
    // ========================================

    const activeVersionInstalls = new Set();

    function progressStatusText(progress, fallback) {
        const message = typeof progress?.message === 'string' ? progress.message.trim() : '';
        if (message) return message;
        const raw = typeof progress?.status === 'string' ? progress.status.trim() : '';
        if (!raw) return fallback;
        return /^(?:completed?|done)$/i.test(raw) ? fallback : raw;
    }

    function isProgressComplete(progress, percent) {
        const status = String(progress?.status || '').trim().replace(/[.!]+$/g, '').toLowerCase();
        const message = String(progress?.message || '').trim().replace(/[.!]+$/g, '').toLowerCase();
        if (status === 'completed' || status === 'complete' || status === 'done') return true;
        if (Number.isFinite(percent) && percent >= 100) return true;
        const text = message || status;
        return /^(?:download(?:ed)?|install(?:ation)?|installed)(?:[\s_-]+(?:completed?|done))?$/.test(text);
    }

    function setupProgressListeners() {
        api.onDownloadProgress?.(progress => {
            const percent = Math.max(
                0,
                Math.min(100, Number(progress.percent) || 0)
            );

            if ($('downloadProgressBar')) {
                $('downloadProgressBar').style.width =
                    `${percent}%`;
            }

            const statusText = progressStatusText(progress, `Downloading... ${percent}%`);
            const complete = isProgressComplete(progress, percent);
            const finalStatus = complete
                ? progressStatusText(progress, /^(?:downloading|installing)\.\.\./i.test(statusText) ? 'Downloaded' : statusText)
                : statusText;

            showMessage(
                'downloadStatus',
                statusText
            );

            const tid = `mc:${progress.version || 'download'}`;
            const title = progress.version ? `Minecraft ${progress.version}` : 'Minecraft Download';

            if (complete && !activeVersionInstalls.has(tid)) {
                window.kaiDownloadToast?.complete(tid, finalStatus, title);
            } else if (complete) {
                window.kaiDownloadToast?.progress(tid, 99, finalStatus, title);
            } else {
                window.kaiDownloadToast?.progress(tid, Math.min(99, percent), statusText, title);
            }
        });

        api.onInstallProgress?.(progress => {
            const percent = Math.max(
                0,
                Math.min(100, Number(progress.percent) || 0)
            );

            const statusText = progressStatusText(progress, `Installing... ${percent}%`);
            const complete = isProgressComplete(progress, percent);
            const finalStatus = complete
                ? progressStatusText(progress, /^(?:downloading|installing)\.\.\./i.test(statusText) ? 'Downloaded' : statusText)
                : statusText;

            showMessage(
                'installStatus',
                statusText
            );

            const tid = `mc:${progress.version || 'install'}`;
            const title = progress.version ? `Minecraft ${progress.version}` : 'Minecraft Install';

            if (complete && !activeVersionInstalls.has(tid)) {
                window.kaiDownloadToast?.complete(tid, finalStatus, title);
            } else if (complete) {
                window.kaiDownloadToast?.progress(tid, 99, finalStatus, title);
            } else {
                window.kaiDownloadToast?.progress(tid, Math.min(99, percent), statusText, title);
            }
        });
    }

   async function installSelectedVersion() {
    if (!selectedVersionId || isInstalling) return;

    isInstalling = true;

    const toastId = `mc:${selectedVersionId}`;
    const toastTitle = `Minecraft ${selectedVersionId}`;
    activeVersionInstalls.add(toastId);
    window.kaiDownloadToast?.start(toastId, toastTitle, 'Preparing download...');

    setButtonState(
        'installVersionButton',
        true,
        'Installing...'
    );

    showMessage(
        'installStatus',
        `Installing ${selectedVersionId}...`
    );

    showMessage(
        'message',
        'Minecraft installation started.'
    );

    try {
        const result = await api.installMinecraftVersion(
            selectedVersionId
        );

        if (!result || result.success === false) {
            throw new Error(
                result?.error || 'Installation failed.'
            );
        }

        showMessage(
            'installStatus',
            'Installation completed successfully.'
        );

        showMessage(
            'message',
            `${selectedVersionId} installed successfully.`
        );

        // Load profiles from the real profile manager
        const profileResult = await api.loadProfiles();

        if (!profileResult?.success) {
            throw new Error(
                profileResult?.error || 'Could not load profiles.'
            );
        }

        const profiles = profileResult.profiles || [];

        // Check whether this version already has a Vanilla profile
        const existingProfile = profiles.find(
            profile =>
                profile.minecraftVersion === selectedVersionId &&
                profile.loader === 'vanilla'
        );

        if (existingProfile) {
            activeProfileId = existingProfile.id;
        } else {
            const createResult = await api.createProfile({
                name: `Minecraft ${selectedVersionId}`,
                minecraftVersion: selectedVersionId,
                loader: 'vanilla',
                source: 'version-install'
            });

            if (!createResult?.success) {
                throw new Error(
                    createResult?.error || 'Profile creation failed.'
                );
            }

            activeProfileId = createResult.profile.id;
        }

        await loadLauncherProfiles();

        // CHANGED: also save to the shared 'kai_profiles' store used by the
        // Profiles tab (duplicates are skipped) and refresh it right away.
        window.kaiProfileStore?.addProfile({
            version: selectedVersionId,
            loader: 'vanilla'
        });
        window.dispatchEvent(new Event('kai-profiles-updated'));
        window.renderProfiles?.();

        showMessage(
            'message',
            `${selectedVersionId} installed and profile created successfully.`
        );

        activeVersionInstalls.delete(toastId);
        window.kaiDownloadToast?.complete(toastId, 'Downloaded', toastTitle);

    } catch (error) {
        console.error('[KaiLauncher] Installation error:', error);

        const errMsg = error.message || 'Installation failed.';

        showMessage(
            'installStatus',
            errMsg
        );

        showMessage(
            'message',
            errMsg
        );

        activeVersionInstalls.delete(toastId);
        window.kaiDownloadToast?.error(toastId, errMsg, toastTitle);

    } finally {
        isInstalling = false;

        setButtonState(
            'installVersionButton',
            false,
            'Install Selected Version'
        );
    }
}


    // ========================================
    // JAVA DETECTION
    // ========================================

    async function detectJava() {
        if (!selectedVersionId) {
            setFirstText(
                ['settingsJavaStatus', 'settingsJavaInfo'],
                'Select a Minecraft version first.'
            );

            showMessage(
                'javaMessage',
                'Select a Minecraft version first.'
            );

            return;
        }

        if (isDetectingJava) return;

        isDetectingJava = true;

        setText('javaStatusHeading', 'Checking Java...');
        setText('javaStatusBadge', 'CHECKING');

        setFirstText(
            ['settingsJavaStatus', 'settingsJavaInfo'],
            'Checking Java...'
        );

        showMessage(
            'javaMessage',
            `Detecting Java for Minecraft ${selectedVersionId}...`
        );

        setButtonState(
            'detectJavaButton',
            true,
            'Checking...'
        );

        try {
            if (!api.detectJava) {
                throw new Error('Java detection API is not available.');
            }

            const result = await api.detectJava(
                selectedVersionId
            );

            if (!result) {
                throw new Error(
                    'Java detection returned no result.'
                );
            }

            const installed = result.success && result.installed;
            const compatible = installed && result.compatible;

            const javaSummary = compatible
                ? `Compatible — Java ${result.javaVersion || ''}`
                : installed
                    ? `Installed, but incompatible — ${result.javaVersion || 'Unknown version'}`
                    : result.error || 'Java not detected';

            setFirstText(
                ['settingsJavaStatus', 'settingsJavaInfo'],
                javaSummary
            );

            setText(
                'javaStatusHeading',
                compatible
                    ? 'Java is ready'
                    : installed
                        ? 'Java version incompatible'
                        : 'Java not detected'
            );

            setText(
                'javaStatusBadge',
                compatible
                    ? 'AVAILABLE'
                    : installed
                        ? 'INCOMPATIBLE'
                        : 'NOT FOUND'
            );

            setText(
                'javaCompatibility',
                compatible
                    ? 'Compatible'
                    : installed
                        ? 'Incompatible'
                        : 'Not detected'
            );

            setText(
                'javaStatus',
                installed ? 'Installed' : 'Not installed'
            );

            setText(
                'javaVersion',
                result.javaVersion || 'Unknown'
            );

            setText(
                'requiredJavaVersion',
                result.requiredVersion || 'Unknown'
            );

            setText(
                'javaArchitecture',
                result.system?.architecture || 'Unknown'
            );

            setText(
                'javaPath',
                result.javaPath || 'Not available'
            );

            showMessage(
                'javaMessage',
                result.message ||
                result.error ||
                (
                    compatible
                        ? `Java ${result.majorVersion || ''} is compatible with ${selectedVersionId}.`
                        : 'Check your Java installation.'
                )
            );
        } catch (error) {
            setText(
                'javaStatusHeading',
                'Java check failed'
            );

            setText('javaStatusBadge', 'ERROR');

            setFirstText(
                ['settingsJavaStatus', 'settingsJavaInfo'],
                `Java check failed: ${error.message || 'Unknown error'}`
            );

            showMessage(
                'javaMessage',
                error.message || 'Java detection failed.'
            );
        } finally {
            isDetectingJava = false;

            setButtonState(
                'detectJavaButton',
                false,
                'Detect Java'
            );
        }
    }

    // ========================================
    // MINECRAFT LAUNCH
    // ========================================

    async function launchMinecraft() {
        if (!authenticated || previewMode) {
            const modal = $('accountNotFoundModal');

            if (modal) {
                modal.style.display = 'flex';
            }

            return;
        }

        if (!selectedVersionId || isLaunching) return;

        isLaunching = true;

        setButtonState(
            'launchButton',
            true,
            'Launching...'
        );

        const launchExtras = window.kaiLaunchExtras?.(selectedVersionId) || {};
        const launchProfileId = launchExtras.profileId
            || window.kaiProfileStore?.getActiveInstance?.(selectedVersionId)?.profileId
            || null;

        const launchDetails = {
            versionId: selectedVersionId,
            profileId: launchProfileId
        };

        showMessage(
            'message',
            `Launching Minecraft ${selectedVersionId}...`
        );

        try {
            // Wait for the one-time profile/file repair before asking main to spawn Java.
            await window.kaiGameState?.beginLaunch?.(launchDetails);
            const result = await api.launchMinecraft({
                ...launchExtras,
                versionId: selectedVersionId,
                ram,
                resolution: launcherSettings.resolution,
                windowWidth: Number(launcherSettings.windowWidth) || undefined,
                windowHeight: Number(launcherSettings.windowHeight) || undefined,
                fullscreen: launcherSettings.fullscreen
            });

            if (!result || result.success === false) {
                throw new Error(
                    result?.error || 'Minecraft launch failed.'
                );
            }

            showMessage(
                'message',
                result.stoppedByUser
                    ? 'Minecraft closed.'
                    : 'Minecraft launch request completed.'
            );
        } catch (error) {
            console.error('[KaiLauncher] Minecraft launch failed:', error);
            showMessage(
                'message',
                error.message || 'Minecraft launch failed.'
            );
            window.kaiDownloadToast?.error?.('launch-error', error.message || 'Minecraft launch failed.');
            window.kaiGameState?.launchFailed?.(selectedVersionId);
        } finally {
            isLaunching = false;

            updateAuthButtons();

            // Sync through the shared running-game state instead of blindly
            // resetting the label (which used to overwrite Close Game).
            if (typeof window.kaiSyncGameUI === 'function') {
                window.kaiSyncGameUI();
            } else if (!window.kaiGameState?.isGameRunning && $('launchButton')) {
                $('launchButton').textContent = 'Launch Minecraft';
            }
        }
    }

    async function testLaunch() {
        if (!selectedVersionId) {
            showMessage(
                'message',
                'Select a Minecraft version first.'
            );
            return;
        }

        setButtonState(
            'testLaunchButton',
            true,
            'Testing...'
        );

        try {
            const result = await api.testLaunch({
                versionId: selectedVersionId,
                ram,
                resolution: launcherSettings.resolution,
                windowWidth: Number(launcherSettings.windowWidth) || undefined,
                windowHeight: Number(launcherSettings.windowHeight) || undefined,
                fullscreen: launcherSettings.fullscreen
            });

            if (!result || result.success === false) {
                throw new Error(
                    result?.error || 'Test failed.'
                );
            }

            showMessage(
                'message',
                'Local launch test completed successfully. This did not start Minecraft.'
            );
        } catch (error) {
            console.error('[KaiLauncher] Local launch test failed:', error);
            showMessage(
                'message',
                error.message || 'Local launch test failed.'
            );
            window.kaiDownloadToast?.error?.('launch-error', error.message || 'Local launch test failed.');
        } finally {
            setButtonState(
                'testLaunchButton',
                false,
                'Run Local Test'
            );
        }
    }

    // ========================================
    // CREATE GAME MODAL
    // ========================================

    function openCreateGameModal() {
        const modal = $('createGameModal');

        if (!modal) return;

        modal.classList.remove('hidden');
        modal.classList.remove('modal-closing');

        requestAnimationFrame(() => {
            modal.classList.add('modal-visible');
        });
    }

    function closeCreateGameModal() {
        const modal = $('createGameModal');

        if (
            !modal ||
            modal.classList.contains('hidden')
        ) {
            return;
        }

        modal.classList.remove('modal-visible');
        modal.classList.add('modal-closing');

        setTimeout(() => {
            modal.classList.add('hidden');
            modal.classList.remove('modal-closing');
        }, 220);
    }

    function setupCreateGameModal() {
        $('openCreateGameButton')?.addEventListener(
            'click',
            openCreateGameModal
        );

        $('createGameToolbarButton')?.addEventListener(
            'click',
            openCreateGameModal
        );

        $('closeCreateGameButton')?.addEventListener(
            'click',
            closeCreateGameModal
        );

        $('cancelCreateGameButton')?.addEventListener(
            'click',
            closeCreateGameModal
        );

        $('createGameModal')?.addEventListener(
            'click',
            event => {
                if (event.target === $('createGameModal')) {
                    closeCreateGameModal();
                }
            }
        );

        document.querySelectorAll('[data-edition]').forEach(button => {
            button.addEventListener('click', () => {
                document.querySelectorAll('[data-edition]').forEach(item => {
                    item.classList.remove('active');
                });

                button.classList.add('active');

                showMessage(
                    'createGameMessage',
                    button.dataset.edition === 'bedrock'
                        ? 'Bedrock Edition is not supported by this Java launcher.'
                        : ''
                );
            });
        });

        document.querySelectorAll('[data-loader]').forEach(button => {
            button.addEventListener('click', () => {
                document.querySelectorAll('[data-loader]').forEach(item => {
                    item.classList.remove('selected', 'active');
                });

                button.classList.add('selected');
            });
        });

        $('importLauncherButton')?.addEventListener('click', () => {
            showMessage(
                'createGameMessage',
                'Import from other launchers is not connected yet.'
            );
        });

        $('importModpackButton')?.addEventListener('click', () => {
            showMessage(
                'createGameMessage',
                'Modpack importing is not connected yet.'
            );
        });

       $('createGameButton')?.addEventListener('click', async () => {
    const name = $('gameName')?.value.trim();
    const version = $('createMinecraftVersion')?.value;

    const edition = document.querySelector(
        '[data-edition].active'
    )?.dataset.edition;

    const rawLoader = (
        document.querySelector(
            '[data-loader].selected, [data-loader].active'
        )?.dataset.loader || 'vanilla'
    ).toLowerCase();
    const loader = rawLoader === 'neoforged' ? 'neoforge' : rawLoader;

    if (!name) {
        showMessage('createGameMessage', 'Please enter a game name.');
        return;
    }

    if (!version) {
        showMessage('createGameMessage', 'Select a Minecraft version.');
        return;
    }

    if (edition === 'bedrock') {
        showMessage('createGameMessage', 'Bedrock Edition is not supported.');
        return;
    }

    const button = $('createGameButton');
    button.disabled = true;
    button.textContent = 'Creating...';

    try {
        // profiles:create installs the selected loader (if needed), resolves the
        // actual installed modded version id and stores it as profile.versionId.
        const result = await api.createProfile({
            name,
            description: $('gameDescription')?.value?.trim() || '',
            minecraftVersion: version,
            loader,
            source: 'manual'
        });

        if (!result?.success) {
            throw new Error(result?.error || 'Profile creation failed.');
        }

        activeProfileId = result.profile?.id || result.id;

        const saved = result.profile || null;
        if (saved?.versionId || saved?.minecraftVersion) {
            window.kaiProfileStore?.addProfile?.({
                id: saved.id || undefined,
                name: saved.name || name,
                description: saved.description || '',
                version: saved.versionId || version,
                versionId: saved.versionId || version,
                minecraftVersion: saved.minecraftVersion || version,
                loader: saved.loader || loader,
                isolated: true,
                unique: true
            });
        }

        selectedVersionId = saved?.versionId || selectedVersionId;
        await loadLauncherProfiles();

        showMessage('createGameMessage', 'Profile created successfully!');
        closeCreateGameModal();

        $('gameName').value = '';
    } catch (error) {
        showMessage('createGameMessage', error.message || 'Profile creation failed.');
    } finally {
        button.disabled = false;
        button.textContent = 'Create';
    }
});
    }

    // ========================================
    // MODRINTH MODPACK IMPORT (.mrpack bubbles iconUrl into the profile)
    // ========================================

    async function attachModpackIconToProfile(profileId, iconUrl) {
        if (!profileId || !iconUrl) return;

        try {
            await api.updateProfile(profileId, { iconUrl });
        } catch (error) {
            console.warn('[Profiles] Could not attach modpack icon:', error.message);
        }
    }

    async function handleMrpackImportResult(result) {
        if (!result?.success) return result;

        const profileId = result.profile?.id || result.profileId || result.id;
        const iconUrl = result.iconUrl || result.icon_url || null;

        if (iconUrl && profileId) {
            await attachModpackIconToProfile(profileId, iconUrl);
        }

        return result;
    }

    const originalImportMrpack = api.importMrpack?.bind(api);
    if (typeof originalImportMrpack === 'function') {
        try {
            api.importMrpack = async (options = {}) => {
                const result = await originalImportMrpack(options);
                return handleMrpackImportResult(result);
            };
        } catch (wrapError) {
            console.warn('[Profiles] Could not wrap importMrpack (contextBridge may be read-only):', wrapError.message);
        }
    }

    // ========================================
    // EXTRA BUTTONS
    // ========================================

    function setupExtraButtons() {
        $('quickActionButton')?.addEventListener(
            'click',
            openCreateGameModal
        );

        $('helpButton')?.addEventListener('click', async () => {
            const button = $('helpButton');

            if (!api?.openHelp) {
                showMessage(
                    'message',
                    'Help API unavailable. Please check preload.js and restart KaiLauncher.'
                );
                return;
            }

            if (button) button.disabled = true;

            showMessage('message', 'Opening KaiLauncher Help Center...');

            try {
                const result = await api.openHelp();

                if (!result || result.success === false) {
                    throw new Error(result?.error || 'Could not open Help Center.');
                }

                showMessage('message', 'KaiLauncher Help Center opened in your browser.');
            } catch (error) {
                console.error('Help Center error:', error);
                showMessage('message', error.message || 'Could not open Help Center.');
            } finally {
                if (button) button.disabled = false;
            }
        });

        $('feedbackButton')?.addEventListener('click', async () => {
            const button = $('feedbackButton');

            if (!api?.openFeedback) {
                showMessage('message', 'Feedback feature is unavailable. Please restart KaiLauncher.');
                return;
            }

            if (button) button.disabled = true;

            showMessage('message', 'Opening KaiLauncher Feedback website...');

            try {
                const result = await api.openFeedback();

                if (!result || result.success === false) {
                    throw new Error(result?.error || 'Could not open Feedback website.');
                }

                showMessage('message', 'Feedback website opened in your browser.');
            } catch (error) {
                console.error('Feedback error:', error);
                showMessage('message', error.message || 'Could not open Feedback website.');
            } finally {
                if (button) button.disabled = false;
            }
        });

        $('notificationsButton')?.addEventListener('click', () => {
            if (window.kaiNotifications && typeof window.kaiNotifications.toggle === 'function') {
                window.kaiNotifications.toggle();
                return;
            }
            showMessage('message', 'You have no new notifications.');
        });
    }

    // ========================================
    // SIDEBAR SESSION CARD
    // ========================================

    const SIDEBAR_TIPS = [
        'Drag your character in the hero preview to spin it and inspect your skin.',
        'Use Create Game to keep modpacks and versions in their own profile.',
        'Browse Modrinth to discover modpacks and install them without leaving KaiLauncher.',
        'Recently Played cards launch straight into that profile in one click.',
        'Change your theme and accent color in Settings to match your setup.',
        'Check Settings > Changelog to see what is new in each KaiLauncher release.',
        'Your Minecraft skin loads automatically in the hero when you are signed in.',
        'Use less memory for vanilla and more for heavy modpacks in Memory Allocation.'
    ];

    let sidebarTipIndex = -1;
    let sidebarSessionRefreshTimer = null;
    let sidebarSessionLaunchObserver = null;
    let sidebarRunStartedAt = 0;
    let sidebarRunTicker = null;
    let sidebarSwitcherEl = null;
    let sidebarSwitcherOpen = false;
    let sidebarSwitcherSignature = '';
    let sidebarSwitcherPositionQueued = false;

    function readSidebarProfiles() {
        try {
            const store = window.kaiProfileStore;
            if (store && typeof store.getProfiles === 'function') {
                const list = store.getProfiles();
                if (Array.isArray(list)) return list;
            }
        } catch (error) {
            console.warn('[Sidebar] Could not read profiles store:', error);
        }

        try {
            const parsed = JSON.parse(localStorage.getItem('kai_profiles') || '[]');
            return Array.isArray(parsed)
                ? parsed.filter(profile => profile && profile.id)
                : [];
        } catch (error) {
            return [];
        }
    }

    function getSidebarActiveProfile(profiles) {
        const store = window.kaiProfileStore;
        const activeVersion = window.kaiGameState?.activeVersion || selectedVersionId || '';

        try {
            if (store && typeof store.getActiveInstance === 'function') {
                const instance = store.getActiveInstance(activeVersion);
                if (instance && instance.profileId) {
                    const match = profiles.find(profile => profile.id === instance.profileId);
                    if (match) return match;
                }
                if (instance && instance.name) {
                    return {
                        name: instance.name,
                        loader: instance.loader,
                        version: instance.versionId,
                        versionId: instance.versionId,
                        minecraftVersion: instance.minecraftVersion
                    };
                }
            }
        } catch (error) {
            console.warn('[Sidebar] Could not resolve active profile:', error);
        }

        try {
            const activeId = localStorage.getItem('kai_active_profile');
            if (activeId) {
                const active = profiles.find(profile => profile.id === activeId);
                if (active) return active;
            }
        } catch (error) {
            /* ignore */
        }

        try {
            if (store && typeof store.getSelectedProfile === 'function') {
                const selected = store.getSelectedProfile(profiles);
                if (selected) return selected;
            }
        } catch (error) {
            /* ignore */
        }

        return profiles[0] || null;
    }

    function formatSidebarLoader(loader) {
        const value = String(loader || '').trim().toLowerCase();
        if (!value || value === 'vanilla') return 'Vanilla';
        if (value === 'neoforge') return 'NeoForge';
        if (value === 'optifine') return 'OptiFine';
        if (value === 'labymod') return 'LabyMod';
        if (value === 'modpack' || value === 'mrpack' || value === 'modrinth') return 'Modpack';
        return value.charAt(0).toUpperCase() + value.slice(1);
    }

    function formatSidebarLastPlayed(timestamp) {
        const value = Number(timestamp) || 0;
        if (!value) return 'Never';

        const diff = Math.max(0, Date.now() - value);
        const minutes = Math.floor(diff / 60000);
        if (minutes < 1) return 'Just now';
        if (minutes < 60) return `${minutes}m ago`;

        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;

        const days = Math.floor(hours / 24);
        if (days < 7) return `${days}d ago`;

        try {
            return new Date(value).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric'
            });
        } catch (error) {
            return `${days}d ago`;
        }
    }

    function getSidebarGameState() {
        const state = String(window.kaiGameState?.state || '').toLowerCase();
        if (['idle', 'launching', 'running', 'stopping'].includes(state)) {
            return state;
        }

        const button = $('launchButton');
        if (button?.classList.contains('launch-sync-running')) return 'running';
        if (button?.classList.contains('launch-sync-pending')) {
            return /closing/i.test(button.textContent || '') ? 'stopping' : 'launching';
        }
        return 'idle';
    }

    function formatSidebarElapsed(ms) {
        const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        const mm = String(minutes).padStart(2, '0');
        const ss = String(seconds).padStart(2, '0');
        return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
    }

    function readSidebarRunRecord() {
        try {
            const record = JSON.parse(sessionStorage.getItem('kaiSidebarRunRecord') || 'null');
            return record && typeof record === 'object' ? record : null;
        } catch (error) {
            return null;
        }
    }

    function writeSidebarRunRecord(pid) {
        try {
            sessionStorage.setItem('kaiSidebarRunRecord', JSON.stringify({
                pid: pid ?? null,
                startedAt: sidebarRunStartedAt
            }));
        } catch (error) {
            /* ignore */
        }
    }

    function clearSidebarRunRecord() {
        try {
            sessionStorage.removeItem('kaiSidebarRunRecord');
        } catch (error) {
            /* ignore */
        }
    }

    function stopSidebarRunTicker() {
        if (sidebarRunTicker) {
            clearInterval(sidebarRunTicker);
            sidebarRunTicker = null;
        }
    }

    function updateSidebarRunTimerText() {
        const statusText = $('sidebarSessionStatusText');
        if (!statusText || !sidebarRunStartedAt) return;
        statusText.textContent = `In game · ${formatSidebarElapsed(Date.now() - sidebarRunStartedAt)}`;
    }

    function startSidebarRunTicker() {
        if (sidebarRunTicker) return;
        sidebarRunTicker = setInterval(() => {
            if (getSidebarGameState() !== 'running') {
                stopSidebarRunTicker();
                return;
            }
            updateSidebarRunTimerText();
        }, 1000);
    }

    function syncSidebarRunClock(state) {
        if (state !== 'running') {
            sidebarRunStartedAt = 0;
            stopSidebarRunTicker();
            clearSidebarRunRecord();
            return;
        }

        const pid = window.kaiGameState?.activePid ?? null;
        if (!sidebarRunStartedAt) {
            const record = readSidebarRunRecord();
            const validRecord = record
                && record.startedAt > 0
                && record.pid === pid
                && Date.now() - record.startedAt < 12 * 60 * 60 * 1000;
            sidebarRunStartedAt = validRecord ? record.startedAt : Date.now();
            writeSidebarRunRecord(pid);
        }
        startSidebarRunTicker();
    }

    function renderSidebarSessionStatus() {
        const live = $('sidebarSessionLive');
        if (!live) return;

        const state = getSidebarGameState();
        live.classList.remove('is-ready', 'is-launching', 'is-running', 'is-stopping');
        syncSidebarRunClock(state);

        const statusText = $('sidebarSessionStatusText');
        if (state === 'launching') {
            live.classList.add('is-launching');
            if (statusText) statusText.textContent = 'Launching';
        } else if (state === 'running') {
            live.classList.add('is-running');
            updateSidebarRunTimerText();
        } else if (state === 'stopping') {
            live.classList.add('is-stopping');
            if (statusText) statusText.textContent = 'Closing';
        } else {
            live.classList.add('is-ready');
            if (statusText) statusText.textContent = 'Ready';
        }
    }

    function getDailyTipIndex() {
        const now = new Date();
        const startOfYear = new Date(now.getFullYear(), 0, 0);
        const dayOfYear = Math.floor((now - startOfYear) / 86400000);
        return ((dayOfYear % SIDEBAR_TIPS.length) + SIDEBAR_TIPS.length) % SIDEBAR_TIPS.length;
    }

    function renderSidebarTip(animate = false) {
        const tipText = $('sidebarTipText');
        if (!tipText) return;

        if (sidebarTipIndex < 0) {
            sidebarTipIndex = getDailyTipIndex();
        }

        const tip = SIDEBAR_TIPS[sidebarTipIndex];
        if (tipText.textContent === tip) return;
        tipText.textContent = tip;

        if (animate && !prefersReducedMotion() && typeof tipText.animate === 'function') {
            tipText.animate(
                [
                    { opacity: 0.2, transform: 'translateY(3px)' },
                    { opacity: 1, transform: 'translateY(0)' }
                ],
                { duration: 180, easing: 'ease-out' }
            );
        }
    }

    function showNextSidebarTip() {
        if (sidebarTipIndex < 0) sidebarTipIndex = getDailyTipIndex();
        sidebarTipIndex = (sidebarTipIndex + 1) % SIDEBAR_TIPS.length;
        renderSidebarTip(true);
    }

    function formatSidebarPlaytime(ms) {
        const value = Math.max(0, Number(ms) || 0);
        if (value <= 0) return '0m';
        const totalMinutes = Math.floor(value / 60000);
        if (totalMinutes < 1) return '<1m';
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        if (!hours) return `${minutes}m`;
        if (hours >= 100) return `${hours}h`;
        return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
    }

    function readSidebarPlaytimeMs(versionKey) {
        if (!versionKey) return 0;
        try {
            const map = JSON.parse(localStorage.getItem('kaiPlaytime') || '{}');
            return Number(map?.[versionKey]) || 0;
        } catch (error) {
            return 0;
        }
    }

    function getSidebarProfileLaunchVersion(profile) {
        return String(
            profile?.versionId ||
            profile?.version ||
            profile?.minecraftVersion ||
            ''
        ).trim();
    }

    function updateSidebarSessionCard() {
        if (!$('sidebarSessionSection')) return;

        const profiles = readSidebarProfiles();
        const activeProfile = getSidebarActiveProfile(profiles);

        const countEl = $('sidebarSessionProfileCount');
        if (countEl) countEl.textContent = String(profiles.length);

        const lastPlayed = profiles.reduce(
            (latest, profile) => Math.max(latest, Number(profile?.lastPlayed) || 0),
            0
        );
        const lastPlayedEl = $('sidebarSessionLastPlayed');
        if (lastPlayedEl) {
            lastPlayedEl.textContent = formatSidebarLastPlayed(lastPlayed);
            if (lastPlayed) {
                try {
                    lastPlayedEl.title = new Date(lastPlayed).toLocaleString();
                } catch (error) {
                    lastPlayedEl.removeAttribute('title');
                }
            } else {
                lastPlayedEl.title = 'No launches recorded yet';
            }
        }

        const nameEl = $('sidebarSessionProfileName');
        const metaEl = $('sidebarSessionProfileMeta');

        if (activeProfile) {
            const name = String(
                activeProfile.name ||
                activeProfile.version ||
                activeProfile.versionId ||
                'Active profile'
            ).trim();
            if (nameEl) {
                nameEl.textContent = name;
                nameEl.title = name;
            }

            const versionLabel = activeProfile.minecraftVersion ||
                activeProfile.version ||
                activeProfile.versionId ||
                selectedVersionId ||
                '';
            const metaParts = [];
            if (activeProfile.loader) metaParts.push(formatSidebarLoader(activeProfile.loader));
            if (versionLabel) metaParts.push(String(versionLabel));
            const meta = metaParts.length ? metaParts.join(' \u00b7 ') : 'Ready to launch';

            if (metaEl) {
                metaEl.textContent = meta;
                metaEl.title = meta;
            }
        } else {
            const fallbackName = selectedVersionId || 'No profile selected';
            if (nameEl) {
                nameEl.textContent = fallbackName;
                nameEl.title = fallbackName;
            }
            const meta = selectedVersionId
                ? 'Selected version - create a profile to launch'
                : 'Pick a version to get started';
            if (metaEl) {
                metaEl.textContent = meta;
                metaEl.title = meta;
            }
        }

        const versionEl = $('sidebarSessionVersion');
        if (versionEl) {
            const appVersion = String(launcherSettings?.appVersion || '').trim().replace(/^v/i, '');
            versionEl.textContent = appVersion ? `v${appVersion}` : '';
            versionEl.title = appVersion ? `KaiLauncher v${appVersion}` : '';
        }

        const playtimeEl = $('sidebarSessionPlaytime');
        if (playtimeEl) {
            const versionKey = activeProfile
                ? getSidebarProfileLaunchVersion(activeProfile)
                : String(selectedVersionId || $('version')?.value || '').trim();
            const playtimeMs = readSidebarPlaytimeMs(versionKey);
            playtimeEl.textContent = formatSidebarPlaytime(playtimeMs);
            playtimeEl.title = versionKey
                ? (playtimeMs > 0
                    ? `Total time played on ${versionKey}`
                    : `No playtime recorded for ${versionKey} yet`)
                : 'Select a version to track playtime';
        }

        renderSidebarSessionStatus();
        renderSidebarTip();
        refreshSidebarProfileSwitcher();
    }

    function getSidebarProfileIcon(profile) {
        try {
            const loader = String(profile?.loader || '').trim().toLowerCase();
            if (typeof isModpackProfile === 'function' && isModpackProfile(profile)) {
                const custom = profile?.iconData || profile?.iconUrl || profile?.iconPath || profile?.icon;
                if (custom) return custom;
            }
            if (['modpack', 'mrpack', 'modrinth'].includes(loader)) {
                const custom = profile?.iconData || profile?.iconUrl || profile?.iconPath || profile?.icon;
                if (custom) return custom;
            }
        } catch (error) {
            /* fall back to loader icon */
        }
        const key = String(profile?.loader || 'vanilla').trim().toLowerCase();
        return LOADER_ICONS[key] || LOADER_ICONS.vanilla;
    }

    function ensureSidebarProfileSwitcher() {
        if (sidebarSwitcherEl && sidebarSwitcherEl.isConnected) return sidebarSwitcherEl;

        const element = document.createElement('div');
        element.id = 'sidebarProfileSwitcher';
        element.className = 'sidebar-profile-switcher';
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-label', 'Switch active profile');
        element.hidden = true;
        element.addEventListener('click', handleSidebarSwitcherClick);
        document.body.appendChild(element);
        sidebarSwitcherEl = element;
        sidebarSwitcherSignature = '';
        return element;
    }

    function syncSidebarProfileVersion(profile) {
        const versionSelect = $('version');
        const launchVersion = getSidebarProfileLaunchVersion(profile);
        if (!versionSelect || !launchVersion) return;
        if (!Array.from(versionSelect.options).some(option => option.value === launchVersion)) {
            const option = document.createElement('option');
            option.value = launchVersion;
            option.textContent = launchVersion;
            versionSelect.appendChild(option);
        }
        if (versionSelect.value !== launchVersion) {
            versionSelect.value = launchVersion;
            versionSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    function handleSidebarSwitcherClick(event) {
        const launchButton = event.target?.closest?.('[data-switcher-launch]');
        if (launchButton) {
            const profileId = launchButton.getAttribute('data-profile-id');
            const mainLaunchButton = $('launchButton');
            const store = window.kaiProfileStore;
            if (!profileId || !store || typeof store.launchProfile !== 'function') return;
            if (!mainLaunchButton || mainLaunchButton.disabled || getSidebarGameState() !== 'idle') return;
            closeSidebarProfileSwitcher();
            store.launchProfile(profileId);
            return;
        }

        const selectButton = event.target?.closest?.('[data-switcher-select]');
        if (selectButton) {
            const profileId = selectButton.getAttribute('data-profile-id');
            const store = window.kaiProfileStore;
            const profile = readSidebarProfiles().find(item => item.id === profileId);
            if (!store || !profile) return;
            closeSidebarProfileSwitcher();
            try {
                store.selectProfile?.(profile.id);
            } catch (error) {
                console.warn('[Sidebar] Could not select profile:', error);
            }
            syncSidebarProfileVersion(profile);
            updateSidebarSessionCard();
        }
    }

    function getSidebarSwitcherSignature(profiles, activeId, canLaunch, launchReason) {
        return JSON.stringify({
            activeId: activeId || '',
            canLaunch,
            launchReason,
            profiles: profiles.map(profile => [
                profile.id,
                profile.name || '',
                profile.loader || '',
                profile.minecraftVersion || profile.version || profile.versionId || '',
                getSidebarProfileIcon(profile)
            ])
        });
    }

    function renderSidebarProfileSwitcher() {
        const element = ensureSidebarProfileSwitcher();
        const profiles = readSidebarProfiles();
        const activeProfile = getSidebarActiveProfile(profiles);
        const activeId = activeProfile?.id || '';
        const mainLaunchButton = $('launchButton');
        const gameState = getSidebarGameState();
        const canLaunch = Boolean(mainLaunchButton && !mainLaunchButton.disabled && gameState === 'idle');
        const launchReason = canLaunch
            ? ''
            : (!mainLaunchButton || mainLaunchButton.disabled)
                ? 'Sign in with Microsoft to launch'
                : 'A game session is already active';

        const signature = getSidebarSwitcherSignature(profiles, activeId, canLaunch, launchReason);
        if (signature === sidebarSwitcherSignature) return;
        sidebarSwitcherSignature = signature;

        const header = document.createElement('div');
        header.className = 'sidebar-profile-switcher-head';
        const headerTitle = document.createElement('span');
        headerTitle.textContent = 'Switch profile';
        const headerCount = document.createElement('span');
        headerCount.className = 'sidebar-profile-switcher-count';
        headerCount.textContent = `${profiles.length} ${profiles.length === 1 ? 'profile' : 'profiles'}`;
        header.append(headerTitle, headerCount);

        const list = document.createElement('div');
        list.className = 'sidebar-profile-switcher-list';
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', 'Profiles');

        if (!profiles.length) {
            const empty = document.createElement('div');
            empty.className = 'sidebar-profile-switcher-empty';
            empty.textContent = 'No profiles yet. Create a game to get started.';
            list.appendChild(empty);
        } else {
            const fragment = document.createDocumentFragment();
            profiles.forEach(profile => {
                const isActive = profile.id === activeId;
                const row = document.createElement('div');
                row.className = `sidebar-profile-switcher-row${isActive ? ' is-active' : ''}`;
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', isActive ? 'true' : 'false');
                row.dataset.profileId = profile.id;

                const select = document.createElement('button');
                select.type = 'button';
                select.className = 'sidebar-profile-switcher-select';
                select.dataset.switcherSelect = 'true';
                select.dataset.profileId = profile.id;
                select.title = isActive
                    ? `${profile.name || 'Profile'} is active`
                    : `Switch to ${profile.name || 'profile'}`;

                const iconWrap = document.createElement('span');
                iconWrap.className = 'sidebar-profile-switcher-icon';
                iconWrap.setAttribute('aria-hidden', 'true');
                const image = document.createElement('img');
                image.alt = '';
                image.loading = 'lazy';
                image.src = getSidebarProfileIcon(profile);
                let iconFallbackUsed = false;
                image.addEventListener('error', () => {
                    if (!iconFallbackUsed) {
                        iconFallbackUsed = true;
                        image.src = LOADER_ICONS.vanilla;
                        return;
                    }
                    const fallbackGlyph = document.createElement('i');
                    fallbackGlyph.className = 'ki ki-layers';
                    iconWrap.replaceChildren(fallbackGlyph);
                });
                iconWrap.appendChild(image);

                const text = document.createElement('span');
                text.className = 'sidebar-profile-switcher-text';
                const name = document.createElement('strong');
                name.textContent = String(profile.name || 'Profile');
                const meta = document.createElement('small');
                const loaderName = formatSidebarLoader(profile.loader);
                const versionLabel = String(profile.minecraftVersion || profile.version || profile.versionId || 'Unknown version');
                meta.textContent = `${loaderName} · ${versionLabel}`;
                text.append(name, meta);

                const currentDot = document.createElement('span');
                currentDot.className = 'sidebar-profile-switcher-current';
                currentDot.setAttribute('aria-hidden', 'true');

                select.append(iconWrap, text, currentDot);

                const launch = document.createElement('button');
                launch.type = 'button';
                launch.className = 'sidebar-profile-switcher-launch';
                launch.dataset.switcherLaunch = 'true';
                launch.dataset.profileId = profile.id;
                launch.disabled = !canLaunch;
                launch.title = canLaunch ? `Launch ${profile.name || 'profile'}` : launchReason;
                launch.setAttribute('aria-label', launch.title);
                const launchGlyph = document.createElement('i');
                launchGlyph.className = 'ki ki-play';
                launchGlyph.setAttribute('aria-hidden', 'true');
                launch.appendChild(launchGlyph);

                row.append(select, launch);
                fragment.appendChild(row);
            });
            list.appendChild(fragment);
        }

        const footer = document.createElement('div');
        footer.className = 'sidebar-profile-switcher-foot';
        const footerText = document.createElement('span');
        footerText.textContent = canLaunch
            ? 'Select to switch · play icon to launch'
            : (launchReason || 'Select to switch profile');
        footer.appendChild(footerText);

        element.replaceChildren(header, list, footer);
    }

    function refreshSidebarProfileSwitcher() {
        if (!sidebarSwitcherOpen || !sidebarSwitcherEl) return;
        renderSidebarProfileSwitcher();
        positionSidebarProfileSwitcher();
    }

    function positionSidebarProfileSwitcher() {
        const row = $('sidebarSessionProfileRow');
        const element = sidebarSwitcherEl;
        if (!row || !element || !sidebarSwitcherOpen) return;

        const rect = row.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
            closeSidebarProfileSwitcher();
            return;
        }

        const margin = 8;
        const width = Math.min(258, Math.max(210, window.innerWidth - margin * 2));
        let left = Math.min(rect.left, window.innerWidth - width - margin);
        left = Math.max(margin, left);
        const top = Math.max(margin, Math.round(rect.bottom + 8));
        const maxHeight = Math.max(150, Math.min(360, window.innerHeight - top - margin));

        element.style.width = `${Math.round(width)}px`;
        element.style.left = `${Math.round(left)}px`;
        element.style.top = `${top}px`;
        element.style.maxHeight = `${Math.round(maxHeight)}px`;
    }

    function handleSidebarSwitcherOutside(event) {
        if (!sidebarSwitcherOpen) return;
        const target = event.target;
        if (sidebarSwitcherEl?.contains(target)) return;
        if ($('sidebarSessionProfileRow')?.contains(target)) return;
        closeSidebarProfileSwitcher();
    }

    function handleSidebarSwitcherKeydown(event) {
        if (!sidebarSwitcherOpen) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeSidebarProfileSwitcher();
            const row = $('sidebarSessionProfileRow');
            if (row) {
                try { row.focus({ preventScroll: true }); } catch (error) { row.focus(); }
            }
            return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const element = sidebarSwitcherEl;
        if (!element || !element.contains(document.activeElement)) return;
        event.preventDefault();
        const focusables = Array.from(element.querySelectorAll('button:not([disabled])'));
        if (!focusables.length) return;
        const index = focusables.indexOf(document.activeElement);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const next = index < 0 ? 0 : (index + delta + focusables.length) % focusables.length;
        focusables[next].focus({ preventScroll: false });
    }

    function handleSidebarSwitcherScroll(event) {
        if (!sidebarSwitcherOpen) return;
        if (event?.target && sidebarSwitcherEl?.contains(event.target)) return;
        if (sidebarSwitcherPositionQueued) return;
        sidebarSwitcherPositionQueued = true;
        const run = () => {
            sidebarSwitcherPositionQueued = false;
            if (sidebarSwitcherOpen) positionSidebarProfileSwitcher();
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 40);
    }

    function handleSidebarSwitcherResize() {
        if (sidebarSwitcherOpen) positionSidebarProfileSwitcher();
    }

    function openSidebarProfileSwitcher() {
        const row = $('sidebarSessionProfileRow');
        if (!row) return;
        const element = ensureSidebarProfileSwitcher();
        sidebarSwitcherOpen = true;
        sidebarSwitcherSignature = '';
        renderSidebarProfileSwitcher();
        element.hidden = false;
        row.setAttribute('aria-expanded', 'true');
        positionSidebarProfileSwitcher();

        document.addEventListener('pointerdown', handleSidebarSwitcherOutside, true);
        document.addEventListener('keydown', handleSidebarSwitcherKeydown, true);
        window.addEventListener('resize', handleSidebarSwitcherResize);
        window.addEventListener('scroll', handleSidebarSwitcherScroll, true);

        const focusTarget = element.querySelector('.sidebar-profile-switcher-row.is-active .sidebar-profile-switcher-select')
            || element.querySelector('.sidebar-profile-switcher-select')
            || element.querySelector('button:not([disabled])');
        if (focusTarget) {
            try {
                focusTarget.focus({ preventScroll: true });
            } catch (error) {
                focusTarget.focus();
            }
        }
    }

    function closeSidebarProfileSwitcher() {
        if (!sidebarSwitcherOpen && (!sidebarSwitcherEl || sidebarSwitcherEl.hidden)) return;
        sidebarSwitcherOpen = false;
        if (sidebarSwitcherEl) sidebarSwitcherEl.hidden = true;
        $('sidebarSessionProfileRow')?.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', handleSidebarSwitcherOutside, true);
        document.removeEventListener('keydown', handleSidebarSwitcherKeydown, true);
        window.removeEventListener('resize', handleSidebarSwitcherResize);
        window.removeEventListener('scroll', handleSidebarSwitcherScroll, true);
    }

    function toggleSidebarProfileSwitcher() {
        if (sidebarSwitcherOpen) closeSidebarProfileSwitcher();
        else openSidebarProfileSwitcher();
    }

    function setupSidebarSessionCard() {
        if (!$('sidebarSessionSection')) return;

        window.addEventListener('kai-profile-selected', updateSidebarSessionCard);
        window.addEventListener('kai-profiles-updated', updateSidebarSessionCard);
        window.addEventListener('kai-version-deleted', updateSidebarSessionCard);
        window.addEventListener('storage', event => {
            if (
                !event ||
                event.key === null ||
                ['kai_profiles', 'kai_active_profile', 'kai_selected_profile', 'kaiLauncherVersion', 'kaiPlaytime'].includes(event.key)
            ) {
                updateSidebarSessionCard();
            }
        });

        $('sidebarTipNextButton')?.addEventListener('click', showNextSidebarTip);
        $('sidebarSessionProfileRow')?.addEventListener('click', toggleSidebarProfileSwitcher);

        try {
            api?.onMinecraftExit?.(() => updateSidebarSessionCard());
        } catch (error) {
            /* playtime tile still refreshes from storage events */
        }

        const launchButton = $('launchButton');
        if (launchButton && typeof MutationObserver !== 'undefined' && !sidebarSessionLaunchObserver) {
            sidebarSessionLaunchObserver = new MutationObserver(updateSidebarSessionCard);
            sidebarSessionLaunchObserver.observe(launchButton, {
                attributes: true,
                attributeFilter: ['class', 'disabled'],
                childList: true,
                characterData: true,
                subtree: true
            });
        }

        // Profile cards get rebuilt whenever profiles change; refresh the
        // session stats alongside them without touching profile-manager code.
        // Throttle to one pass per frame so install progress updates stay cheap.
        const home = $('home');
        if (home && typeof MutationObserver !== 'undefined') {
            let sidebarRefreshQueued = false;
            const homeObserver = new MutationObserver(() => {
                if (sidebarRefreshQueued) return;
                sidebarRefreshQueued = true;
                const run = () => {
                    sidebarRefreshQueued = false;
                    updateSidebarSessionCard();
                };
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
                else setTimeout(run, 50);
            });
            homeObserver.observe(home, { childList: true, subtree: true });
        }

        if (!sidebarSessionRefreshTimer) {
            sidebarSessionRefreshTimer = setInterval(updateSidebarSessionCard, 60000);
        }

        updateSidebarSessionCard();
    }

    // ========================================
    // INITIALIZATION
    // ========================================

    async function initialize() {
        document.body.classList.add('login-required');

        try {
            setupSettings();
            setupThemeSystem();
            setupNavigation();
            setupWindowControls();
            setupAuthentication();
            setupSkinManager();
            setupRamSettings();
            setupProgressListeners();
            setupCreateGameModal();
            setupExtraButtons();
            setupInstanceLoaderIcons();
            setupSidebarSessionCard();

            $('launchButton')?.addEventListener('click', launchMinecraft);
            $('installVersionButton')?.addEventListener('click', installSelectedVersion);
            $('detectJavaButton')?.addEventListener('click', detectJava);
            $('testLaunchButton')?.addEventListener('click', testLaunch);
            showPage('home');
        } catch (error) {
            console.error('Launcher setup error:', error);
        }

        updateStartupSplash(15, 'Initializing launcher...');
        await new Promise(resolve => requestAnimationFrame(resolve));
        updateStartupSplash(40, 'Loading local profiles & settings...');
        await runStartupCheck('launcher settings', loadLauncherSettings);
        await runStartupCheck('Minecraft version list', loadMinecraftVersions);
        await runStartupCheck('local profiles', loadLauncherProfiles);
        await runStartupCheck('installed versions', loadInstalledMinecraftVersions);
        await runStartupCheck('saved account list', renderMsAccountsList);

        if (selectedVersionId) updateVersionLabels();

        updateStartupSplash(70, 'Checking Java & runtime environment...');
        const javaCheck = selectedVersionId && typeof api?.detectJava === 'function'
            ? () => api.detectJava(selectedVersionId)
            : (typeof api?.detectSystemJava === 'function' ? () => api.detectSystemJava() : null);
        if (javaCheck) await runStartupCheck('Java runtime', javaCheck);

        updateStartupSplash(90, 'Verifying Microsoft account session...');
        authCheckStarted = true;
        // The main process restores saved accounts in the background while the
        // window opens; auth:get-status resolves once that restore settles, so
        // allow more than the default startup-check timeout here.
        const authCheck = await runStartupCheck(
            'Microsoft account session',
            () => refreshAuthStatus({ startup: true }),
            8000
        );
        if (authCheck.timedOut) {
            startupAuthRequest += 1;
            authenticated = false;
            previewMode = false;
            skinProfile = null;
            updateAccountUI('Not signed in', 'Not signed in');
            showLoginScreen(true);
            updateAuthButtons();
            renderSkinProfile(null);
        }

        if (selectedVersionId) updateVersionLabels();
        updateSidebarSessionCard();
        await finishStartupSplash();
    }

    document.addEventListener(
        'DOMContentLoaded',
        initialize
    );

    window.kaiRefreshAuthStatus = refreshAuthStatus;
    window.kaiRefreshSkinProfile = refreshSkinProfile;
    window.kaiSaveActiveAccountUuid = saveActiveAccountUuidToStorage;
    window.kaiClearActiveAccountUuid = clearActiveAccountUuidFromStorage;
    window.kaiLoadActiveAccountUuid = loadActiveAccountUuidFromStorage;
    window.kaiRenderMsAccountsList = renderMsAccountsList;

})();

// ============================================================
// MODPACK ICON AUTO-REPAIR FOR PROFILES TAB (works with any renderer)
// ============================================================
(() => {
    const api = window.kaiLauncher;
    if (!api) return;

    const iconCache = new Map();

    function isModpackProfile(profile) {
        if (!profile || typeof profile !== 'object') return false;
        const loader = String(profile.loader || '').trim().toLowerCase();
        const source = String(profile.source || '').trim().toLowerCase();
        const instanceId = String(profile.instance || profile.instanceId || '').trim();

        return loader === 'modpack'
            || loader === 'mrpack'
            || source === 'modrinth'
            || source === 'mrpack'
            || instanceId.startsWith('mp-');
    }

    async function resolveModrinthIcon(projectId) {
        // Explicit project id only — never fuzzy search by profile name.
        const id = String(projectId || '').trim();
        if (!id) return null;
        if (iconCache.has(id)) return iconCache.get(id);

        try {
            let iconUrl = null;

            if (typeof api.getModrinthProject === 'function') {
                const projRes = await api.getModrinthProject(id);
                if (projRes?.success && typeof projRes.project?.icon_url === 'string' && projRes.project.icon_url.trim()) {
                    iconUrl = projRes.project.icon_url.trim();
                }
            }

            if (!iconUrl) {
                const response = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(id)}`, {
                    headers: { 'User-Agent': 'KaiLauncher/1.0 (Modrinth integration)' }
                });
                if (response.ok) {
                    const project = await response.json();
                    if (typeof project?.icon_url === 'string' && project.icon_url.trim()) {
                        iconUrl = project.icon_url.trim();
                    }
                }
            }

            if (!iconUrl) return null;

            let iconPath = null;
            let iconData = null;
            let dataUrl = iconUrl;

            if (typeof api.saveModrinthIcon === 'function') {
                const saved = await api.saveModrinthIcon(iconUrl, id);
                if (saved?.success) {
                    iconPath = saved.iconPath || null;
                    iconData = saved.iconData || null;
                    if (iconData && iconData.startsWith('data:image/')) {
                        dataUrl = iconData;
                    } else if (iconPath && typeof api.getModrinthIconData === 'function') {
                        const d = await api.getModrinthIconData(iconPath);
                        if (d?.success && d.dataUrl) dataUrl = d.dataUrl;
                    }
                }
            }

            const entry = { iconUrl, iconPath, iconData, dataUrl, projectId: id };
            iconCache.set(id, entry);
            return entry;
        } catch (err) {
            console.warn('[IconRepair] Modrinth lookup failed for', id, err);
            return null;
        }
    }

    async function repairProfileIcons() {
        const page = document.getElementById('profiles');
        if (!page) return;

        let diskProfiles = [];
        try {
            const res = await api.loadProfiles();
            diskProfiles = res?.profiles || [];
        } catch {}

        const cards = page.querySelectorAll('.instance-card, .managed-profile-card');
        for (const card of cards) {
            const iconBox = card.querySelector('.instance-icon, .profile-loader-icon');
            if (!iconBox || iconBox.classList.contains('has-custom-logo')) continue;

            const img = card.querySelector('.instance-icon img, .profile-loader-icon img, .instance-icon canvas, img');
            if (img && img.dataset.kaiIconFixed === '1') continue;

            const strong = card.querySelector('strong, h3, h4, .profile-name, .instance-details strong');
            const name = (strong?.textContent || '').trim();
            if (!name) continue;

            const profileId = card.getAttribute('data-profile-id');
            const match = diskProfiles.find(p =>
                (profileId && String(p.id) === String(profileId)) ||
                String(p.name || '').trim().toLowerCase() === name.toLowerCase()
            );

            // NEVER replace icons of loader profiles (or unknown cards) with
            // Modrinth project art. Only real modpack profiles with explicit
            // icon data / project id are repaired.
            if (!match || !isModpackProfile(match)) continue;

            let src = null;

            if (typeof match.iconData === 'string' && match.iconData.startsWith('data:image/')) {
                src = match.iconData;
            } else if (match.iconUrl) {
                src = match.iconUrl;
            } else if (match.iconPath) {
                try {
                    const d = await api.getModrinthIconData(match.iconPath);
                    if (d?.success && d.dataUrl) src = d.dataUrl;
                } catch {}
            }

            if (!src && match.modrinthProjectId) {
                const resolved = await resolveModrinthIcon(match.modrinthProjectId);
                if (resolved?.dataUrl) {
                    src = resolved.dataUrl;

                    try {
                        const updates = {};
                        if (resolved.iconUrl) updates.iconUrl = resolved.iconUrl;
                        if (resolved.iconPath) updates.iconPath = resolved.iconPath;
                        if (resolved.iconData) updates.iconData = resolved.iconData;
                        if (resolved.projectId) updates.modrinthProjectId = resolved.projectId;
                        if (Object.keys(updates).length) {
                            await api.updateProfile(match.id, updates);
                        }
                    } catch (e) {
                        console.warn('[IconRepair] Could not save icon to profile:', e);
                    }
                }
            }

            if (!src) continue;

            const targetBox = iconBox || img?.parentElement;
            if (!targetBox || targetBox.classList.contains('has-custom-logo')) continue;

            if (img) img.dataset.kaiIconFixed = '1';

            const preload = new Image();
            const loaded = await new Promise(resolve => {
                preload.onload = () => resolve(true);
                preload.onerror = () => resolve(false);
                preload.src = src;
            });

            if (loaded && !targetBox.classList.contains('has-custom-logo')) {
                const customImg = document.createElement('img');
                customImg.alt = '';
                customImg.dataset.kaiIconFixed = '1';
                customImg.style.width = '100%';
                customImg.style.height = '100%';
                customImg.style.objectFit = 'cover';
                customImg.style.borderRadius = 'inherit';
                customImg.style.display = 'block';
                customImg.src = src;

                targetBox.classList.remove('modpack-icon', 'profile-icon-fallback');
                targetBox.classList.add('has-custom-logo');
                targetBox.style.padding = '0';
                targetBox.style.overflow = 'hidden';
                targetBox.replaceChildren(customImg);
            }
        }
    }

    const observer = new MutationObserver(() => {
        if (document.getElementById('profiles')) {
            repairProfileIcons();
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('click', (e) => {
        if (e.target.closest('[data-page="profiles"]')) {
            setTimeout(repairProfileIcons, 120);
            setTimeout(repairProfileIcons, 600);
        }
    });

    setTimeout(repairProfileIcons, 800);
    setTimeout(repairProfileIcons, 2000);
    setTimeout(repairProfileIcons, 4000);
})();