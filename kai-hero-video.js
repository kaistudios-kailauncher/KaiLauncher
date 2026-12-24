/* =========================================================
   KAILAUNCHER — HOME HERO BACKGROUND VIDEO
   - Keeps the CSS gradient fallback visible until the video
     paints, and whenever the asset is missing or fails to decode.
   - Pauses on the first frame for prefers-reduced-motion.
   - Pauses while the window is hidden/minimized and resumes
     when it becomes visible again.
   ========================================================= */
(() => {
    'use strict';

    const VIDEO_SELECTOR = '.hero-bg-video';
    const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
    const NETWORK_NO_SOURCE = 3;

    function setupHeroVideo(video) {
        if (!video || video.dataset.kaiHeroVideoInit === '1') return;
        video.dataset.kaiHeroVideoInit = '1';

        const layer = video.closest('.home-hero-bg');
        const motionQuery = typeof window.matchMedia === 'function'
            ? window.matchMedia(REDUCED_MOTION_QUERY)
            : null;

        const reducedMotion = () => Boolean(motionQuery && motionQuery.matches);

        // Keep the element muted/inline explicitly so autoplay is always allowed.
        video.muted = true;
        video.defaultMuted = true;
        video.playsInline = true;

        const markReady = () => {
            video.classList.remove('is-unavailable');
            video.classList.add('is-ready');
            if (layer) layer.classList.remove('is-video-unavailable');
        };

        const markUnavailable = () => {
            video.classList.remove('is-ready');
            video.classList.add('is-unavailable');
            if (layer) layer.classList.add('is-video-unavailable');
        };

        const holdFirstFrame = () => {
            video.pause();
            try {
                if (video.readyState >= 1 && video.currentTime !== 0) {
                    video.currentTime = 0;
                }
            } catch {
                /* Seeking before metadata is ready is harmless to skip. */
            }
        };

        const syncPlayback = () => {
            if (reducedMotion()) {
                holdFirstFrame();
                return;
            }

            if (document.hidden) {
                video.pause();
                return;
            }

            if (
                video.error ||
                video.networkState === NETWORK_NO_SOURCE ||
                video.classList.contains('is-unavailable')
            ) {
                return;
            }

            const attempt = video.play();
            if (attempt && typeof attempt.catch === 'function') {
                attempt.catch(() => {
                    /* Autoplay can be interrupted; the next event retries. */
                });
            }
        };

        video.addEventListener('loadeddata', () => {
            markReady();
            if (reducedMotion()) {
                holdFirstFrame();
            }
        });

        video.addEventListener('playing', () => {
            if (reducedMotion()) {
                holdFirstFrame();
                return;
            }
            markReady();
        });

        video.addEventListener('error', markUnavailable);
        const source = video.querySelector('source');
        if (source) source.addEventListener('error', markUnavailable);

        document.addEventListener('visibilitychange', syncPlayback);

        const onMotionPreferenceChange = () => {
            if (reducedMotion()) {
                holdFirstFrame();
                return;
            }
            syncPlayback();
        };

        if (motionQuery) {
            if (typeof motionQuery.addEventListener === 'function') {
                motionQuery.addEventListener('change', onMotionPreferenceChange);
            } else if (typeof motionQuery.addListener === 'function') {
                motionQuery.addListener(onMotionPreferenceChange);
            }
        }

        if (video.error) {
            markUnavailable();
        } else if (video.readyState >= 2) {
            markReady();
        }

        if (reducedMotion()) {
            // Drop autoplay before the browser advances past the first frame.
            video.removeAttribute('autoplay');
            video.autoplay = false;
            holdFirstFrame();
            video.addEventListener('loadedmetadata', () => {
                if (!reducedMotion()) return;
                try {
                    video.currentTime = 0;
                } catch {
                    /* ignore */
                }
                video.pause();
            }, { once: true });
        }

        syncPlayback();
    }

    function initHeroVideos() {
        document.querySelectorAll(VIDEO_SELECTOR).forEach(setupHeroVideo);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initHeroVideos, { once: true });
    } else {
        initHeroVideos();
    }
})();
