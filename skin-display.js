(() => {
    'use strict';

    const api = window.kaiLauncher;
    const textureCache = new Map();
    const uuidCache = new Map();

    // Official skin URLs from Mojang are often http://textures.minecraft.net/...
    function normalizeTextureUrl(value) {
        try {
            const parsed = new URL(String(value));

            if (parsed.hostname !== 'textures.minecraft.net') return null;
            if (!['http:', 'https:'].includes(parsed.protocol)) return null;

            parsed.protocol = 'https:';
            return parsed.href;
        } catch {
            return null;
        }
    }

    function remember(map, key, producer) {
        if (!map.has(key)) {
            const promise = producer().catch(() => null);

            map.set(key, promise);
            promise.then(value => { if (!value) map.delete(key); });
        }

        return map.get(key);
    }

    // skin URL -> data: URL (downloaded by the main process)
    function textureFromUrl(url) {
        const href = normalizeTextureUrl(url);

        if (!href || !api?.getSkinTexture) return Promise.resolve(null);

        return remember(textureCache, href, async () => {
            const result = await api.getSkinTexture(href);
            return result?.success ? result.dataUrl : null;
        });
    }

    // account UUID -> { dataUrl, slim } straight from the Mojang session server
    function skinFromUuid(uuid) {
        if (!uuid || !api?.getPublicSkin) return Promise.resolve(null);

        return remember(uuidCache, String(uuid), async () => {
            const result = await api.getPublicSkin(uuid);
            return result?.success ? { dataUrl: result.dataUrl, slim: Boolean(result.slim) } : null;
        });
    }

    function loadImage(dataUrl) {
        return new Promise(resolve => {
            const image = new Image();

            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = dataUrl;
        });
    }

    // 2D front-facing head: face layer + helmet (hat) layer.
    async function drawHead(canvas, dataUrl) {
        const image = await loadImage(dataUrl);

        if (!image || image.width < 64) return false;

        canvas.width = 8;
        canvas.height = 8;

        const context = canvas.getContext('2d');

        context.imageSmoothingEnabled = false;
        context.clearRect(0, 0, 8, 8);
        context.drawImage(image, 8, 8, 8, 8, 0, 0, 8, 8);
        context.drawImage(image, 40, 8, 8, 8, 0, 0, 8, 8);

        return true;
    }

    // Full-body 2D front render (used when WebGL / skinview3d is unavailable).
    async function drawBody(container, dataUrl, slim) {
        const image = await loadImage(dataUrl);

        if (!image || image.width < 64) return false;

        const legacy = image.height < 64;
        const armWidth = slim ? 3 : 4;
        const canvas = document.createElement('canvas');

        canvas.width = 16;
        canvas.height = 32;

        const context = canvas.getContext('2d');

        context.imageSmoothingEnabled = false;

        const part = (sx, sy, w, h, dx, dy, mirror = false) => {
            if (!mirror) {
                context.drawImage(image, sx, sy, w, h, dx, dy, w, h);
                return;
            }

            context.save();
            context.translate(dx + w, dy);
            context.scale(-1, 1);
            context.drawImage(image, sx, sy, w, h, 0, 0, w, h);
            context.restore();
        };

        part(4, 20, 4, 12, 4, 20);
        if (legacy) part(4, 20, 4, 12, 8, 20, true); else part(20, 52, 4, 12, 8, 20);

        part(20, 20, 8, 12, 4, 8);

        part(44, 20, armWidth, 12, slim ? 1 : 0, 8);
        if (legacy) part(44, 20, armWidth, 12, 12, 8, true); else part(36, 52, armWidth, 12, 12, 8);

        part(8, 8, 8, 8, 4, 0);

        if (!legacy) {
            part(20, 36, 8, 12, 4, 8);
            part(44, 36, armWidth, 12, slim ? 1 : 0, 8);
            part(52, 52, armWidth, 12, 12, 8);
            part(4, 36, 4, 12, 4, 20);
            part(4, 52, 4, 12, 8, 20);
        }

        part(40, 8, 8, 8, 4, 0);

        canvas.style.cssText = 'height:100%;max-height:230px;aspect-ratio:1/2;image-rendering:pixelated;display:block';

        container.replaceChildren(canvas);
        return true;
    }

    window.kaiSkinDisplay = { textureFromUrl, skinFromUuid, drawHead, drawBody, normalizeTextureUrl };
})();