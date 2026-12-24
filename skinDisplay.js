(() => {
    'use strict';

    const api = window.kaiLauncher;
    const textureCache = new Map();
    const skinCache = new Map();

    function makeDefaultSkin() {
        const c = document.createElement('canvas');
        c.width = 64; c.height = 64;
        const x = c.getContext('2d');
        x.fillStyle = '#b58d6f'; x.fillRect(8, 8, 8, 8);
        x.fillStyle = '#3b2718'; x.fillRect(8, 8, 8, 2); x.fillRect(8, 10, 1, 2); x.fillRect(15, 10, 1, 2);
        x.fillStyle = '#fff'; x.fillRect(9, 12, 2, 1); x.fillRect(13, 12, 2, 1);
        x.fillStyle = '#493896'; x.fillRect(10, 12, 1, 1); x.fillRect(13, 12, 1, 1);
        x.fillStyle = '#966d52'; x.fillRect(11, 13, 2, 1);
        x.fillStyle = '#734d38'; x.fillRect(10, 14, 4, 1);
        x.fillStyle = '#00a8a8'; x.fillRect(20, 20, 8, 12); x.fillRect(44, 20, 4, 4); x.fillRect(36, 52, 4, 4);
        x.fillStyle = '#b58d6f'; x.fillRect(44, 24, 4, 8); x.fillRect(36, 56, 4, 8);
        x.fillStyle = '#3c44aa'; x.fillRect(4, 20, 4, 12); x.fillRect(20, 52, 4, 12);
        return c.toDataURL('image/png');
    }

    const DEFAULT_SKIN = makeDefaultSkin();

    function loadImg(src) {
        return new Promise((res, rej) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = src;
        });
    }

    async function textureFromUrl(url) {
        if (!url) return null;
        if (textureCache.has(url)) return textureCache.get(url);
        try {
            const r = await api?.getSkinTexture?.(url);
            if (r?.success && r.dataUrl) { textureCache.set(url, r.dataUrl); return r.dataUrl; }
        } catch {}
        return null;
    }

    async function skinFromUuid(uuid) {
        if (!uuid) return { dataUrl: DEFAULT_SKIN, slim: false };
        const id = String(uuid).replace(/-/g, '').toLowerCase();
        if (skinCache.has(id)) return skinCache.get(id);
        try {
            const r = await api?.getPublicSkin?.(id);
            if (r?.success && r.dataUrl) {
                const v = { dataUrl: r.dataUrl, slim: Boolean(r.slim) };
                skinCache.set(id, v);
                return v;
            }
        } catch {}
        return { dataUrl: DEFAULT_SKIN, slim: false };
    }

    async function drawHead(canvas, url) {
        if (!canvas) return false;
        try {
            const img = await loadImg(url || DEFAULT_SKIN);
            canvas.width = 64; canvas.height = 64;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, 64, 64);
            ctx.drawImage(img, 8, 8, 8, 8, 4, 4, 56, 56);
            if (img.height >= 32) ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
            return true;
        } catch { return false; }
    }

    async function drawBody(box, url, slim = false) {
        if (!box) return false;
        try {
            const img = await loadImg(url || DEFAULT_SKIN);
            const c = document.createElement('canvas');
            c.width = 128; c.height = 256;
            c.style.cssText = 'height:180px;width:auto;image-rendering:pixelated';
            const ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            const aw = slim ? 3 : 4, is64 = img.height >= 64;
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

    class SkinViewer3D {
        constructor({ canvas, width, height }) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.w = width || 200; this.h = height || 220;
            const dpr = window.devicePixelRatio || 1;
            canvas.width = this.w * dpr; canvas.height = this.h * dpr;
            this.yaw = -0.35; this.pitch = 0.12; this.slim = false;
            this.img = null; this.dead = false; this.drag = false;
            this.lx = 0; this.ly = 0; this.t0 = performance.now();
            canvas.addEventListener('pointerdown', e => { this.drag = true; this.lx = e.clientX; this.ly = e.clientY; canvas.setPointerCapture(e.pointerId); });
            canvas.addEventListener('pointermove', e => { if (!this.drag) return; this.yaw += (e.clientX - this.lx) * 0.015; this.pitch = Math.max(-0.6, Math.min(0.6, this.pitch + (e.clientY - this.ly) * 0.01)); this.lx = e.clientX; this.ly = e.clientY; });
            const up = () => { this.drag = false; };
            canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
            this.loop = this.loop.bind(this);
            requestAnimationFrame(this.loop);
        }
        setSize(w, h) {
            this.w = Math.max(1, w); this.h = Math.max(1, h);
            const dpr = window.devicePixelRatio || 1;
            this.canvas.width = this.w * dpr; this.canvas.height = this.h * dpr;
        }
        async loadSkin(url, o) { this.slim = o?.model === 'slim'; this.img = await loadImg(url || DEFAULT_SKIN); }
        dispose() { this.dead = true; }
        part(sx, sy, sw, sh) {
            const c = document.createElement('canvas'); c.width = sw; c.height = sh;
            const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
            x.drawImage(this.img, sx, sy, sw, sh, 0, 0, sw, sh);
            return c;
        }
        box(cx, cy, cz, w, h, d, uv, rY, rX, sw = 0) {
            const sc = Math.min(this.w, this.h) / 38, hw = w / 2, hh = h / 2, hd = d / 2;
            const cY = Math.cos(rY), sY = Math.sin(rY), cX = Math.cos(rX), sX = Math.sin(rX), cS = Math.cos(sw), sS = Math.sin(sw);
            const pt = (x, y, z) => {
                let sy = y, sz = z;
                if (sw) { const dy = y + hh; sy = -hh + dy * cS - z * sS; sz = dy * sS + z * cS; }
                const px = x + cx, py = sy + cy, pz = sz + cz;
                const rx = px * cY - pz * sY, rz = px * sY + pz * cY;
                return { x: this.w / 2 + rx * sc, y: this.h / 2 + (py * cX - rz * sX) * sc, z: py * sX + rz * cX };
            };
            const p0 = pt(-hw, -hh, -hd), p1 = pt(hw, -hh, -hd), p2 = pt(hw, hh, -hd), p3 = pt(-hw, hh, -hd);
            const p4 = pt(-hw, -hh, hd), p5 = pt(hw, -hh, hd), p6 = pt(hw, hh, hd), p7 = pt(-hw, hh, hd);
            const list = [
                { a: p4, b: p5, c: p6, d: p7, t: uv.f, s: 1 }, { a: p1, b: p0, c: p3, d: p2, t: uv.b, s: 0.85 },
                { a: p5, b: p1, c: p2, d: p6, t: uv.l, s: 0.9 }, { a: p0, b: p4, c: p7, d: p3, t: uv.r, s: 0.9 },
                { a: p0, b: p1, c: p5, d: p4, t: uv.u, s: 1.05 }, { a: p7, b: p6, c: p2, d: p3, t: uv.d, s: 0.75 }
            ];
            return list.filter(f => f.t && ((f.b.x - f.a.x) * (f.c.y - f.a.y) - (f.b.y - f.a.y) * (f.c.x - f.a.x)) > 0)
                       .map(f => ({ ...f, z: (f.a.z + f.b.z + f.c.z + f.d.z) / 4 }));
        }
        tri(ctx, t, a, b, c, u0, v0, u1, v1, u2, v2, s) {
            ctx.save(); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.closePath(); ctx.clip();
            const det = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - u2 * v1);
            if (Math.abs(det) > 1e-5) {
                const m0 = (a.x * (v1 - v2) - b.x * (v0 - v2) + c.x * (v0 - v1)) / det;
                const m1 = (a.y * (v1 - v2) - b.y * (v0 - v2) + c.y * (v0 - v1)) / det;
                const m2 = (a.x * (u2 - u1) - b.x * (u2 - u0) + c.x * (u1 - u0)) / det;
                const m3 = (a.y * (u2 - u1) - b.y * (u2 - u0) + c.y * (u1 - u0)) / det;
                ctx.transform(m0, m1, m2, m3, a.x - m0 * u0 - m2 * v0, a.y - m1 * u0 - m3 * v0);
                ctx.imageSmoothingEnabled = false; ctx.drawImage(t, 0, 0);
                if (s < 1) { ctx.fillStyle = `rgba(0,0,0,${(1 - s).toFixed(2)})`; ctx.fillRect(0, 0, t.width, t.height); }
            }
            ctx.restore();
        }
        loop(now) {
            if (this.dead) return;
            const dpr = window.devicePixelRatio || 1, ctx = this.ctx;
            ctx.save(); ctx.scale(dpr, dpr); ctx.clearRect(0, 0, this.w, this.h);
            if (this.img) {
                const t = (now - this.t0) / 1000, rY = this.yaw + (this.drag ? 0 : Math.sin(t * 1.4) * 0.25), rX = this.pitch, sw = Math.sin(t * 2.2) * 0.12;
                const is64 = this.img.height >= 64, aw = this.slim ? 3 : 4, p = (x, y, w, h) => this.part(x, y, w, h);
                const rArmUV = { f: p(44,20,aw,12), b: p(48+aw,20,aw,12), r: p(40,20,4,12), l: p(44+aw,20,4,12), u: p(44,16,aw,4), d: p(44+aw,16,aw,4) };
                const lArmUV = is64 ? { f: p(36,52,aw,12), b: p(40+aw,52,aw,12), r: p(32,52,4,12), l: p(36+aw,52,4,12), u: p(36,48,aw,4), d: p(36+aw,48,aw,4) } : rArmUV;
                const rLegUV = { f: p(4,20,4,12), b: p(12,20,4,12), r: p(0,20,4,12), l: p(8,20,4,12), u: p(4,16,4,4), d: p(8,16,4,4) };
                const lLegUV = is64 ? { f: p(20,52,4,12), b: p(28,52,4,12), r: p(16,52,4,12), l: p(24,52,4,12), u: p(20,48,4,4), d: p(24,48,4,4) } : rLegUV;
                const quads = [
                    ...this.box(0, -10, 0, 8, 8, 8, { f: p(8,8,8,8), b: p(24,8,8,8), r: p(0,8,8,8), l: p(16,8,8,8), u: p(8,0,8,8), d: p(16,0,8,8) }, rY, rX),
                    ...this.box(0, -10, 0, 8.8, 8.8, 8.8, { f: p(40,8,8,8), b: p(56,8,8,8), r: p(32,8,8,8), l: p(48,8,8,8), u: p(40,0,8,8), d: p(48,0,8,8) }, rY, rX),
...this.box(0, 0, 0, 8, 12, 4, { f: p(20,20,8,12), b: p(32,20,8,12), r: p(16,20,4,12), l: p(28,20,4,12), u: p(20,16,8,4), d: p(28,16,8,4) }, rY, rX),
...this.box(-(4 + aw / 2), 0, 0, aw, 12, 4, rArmUV, rY, rX, sw),
...this.box(4 + aw / 2, 0, 0, aw, 12, 4, lArmUV, rY, rX, -sw),
...this.box(-2, 12, 0, 4, 12, 4, rLegUV, rY, rX, -sw * 0.6),
...this.box(2, 12, 0, 4, 12, 4, lLegUV, rY, rX, sw * 0.6)
].sort((x, y) => x.z - y.z);
for (const q of quads) {
this.tri(ctx, q.t, q.a, q.b, q.c, 0, 0, q.t.width, 0, q.t.width, q.t.height, q.s);
this.tri(ctx, q.t, q.a, q.c, q.d, 0, 0, q.t.width, q.t.height, 0, q.t.height, q.s);
}
}
ctx.restore();
requestAnimationFrame(this.loop);
}
}
window.kaiSkinDisplay = { textureFromUrl, skinFromUuid, drawHead, drawBody };
if (!window.skinview3d) window.skinview3d = { SkinViewer: SkinViewer3D, IdleAnimation: function () {} };
})();