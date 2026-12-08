// Project detail page behavior: gallery lightbox + reduced-motion hero video.
// Vanilla JS, no dependencies. Loaded by pages under pages/projects/.

(function () {
    'use strict';

    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    // ----- Hero video: no autoplay under reduced motion, show poster instead -----
    document.querySelectorAll('.detail-hero video').forEach(function (video) {
        if (reducedMotion.matches) {
            video.removeAttribute('autoplay');
            video.pause();
        }
    });

    // ----- Lightbox -----
    var items = Array.prototype.slice.call(document.querySelectorAll('.gallery-item'));
    if (!items.length) {
        return;
    }

    var lightbox = null;
    var stage = null;
    var mediaBox = null;
    var captionBox = null;
    var current = 0;
    var lastFocused = null;

    function buildLightbox() {
        lightbox = document.createElement('div');
        lightbox.className = 'lightbox';
        lightbox.setAttribute('role', 'dialog');
        lightbox.setAttribute('aria-modal', 'true');
        lightbox.setAttribute('aria-label', i18n.t('lightbox.media_viewer'));
        lightbox.setAttribute('data-i18n-attr', 'aria-label:lightbox.media_viewer');

        var iconClose = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M18 6l-12 12"/><path d="M6 6l12 12"/></svg>';
        var iconPrev = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M15 6l-6 6l6 6"/></svg>';
        var iconNext = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M9 6l6 6l-6 6"/></svg>';

        var close = document.createElement('button');
        close.className = 'lightbox-button lightbox-close';
        close.setAttribute('aria-label', i18n.t('lightbox.close'));
        close.setAttribute('data-i18n-attr', 'aria-label:lightbox.close');
        close.innerHTML = iconClose;

        stage = document.createElement('div');
        stage.className = 'lightbox-stage';

        var prev = document.createElement('button');
        prev.className = 'lightbox-button lightbox-prev';
        prev.setAttribute('aria-label', i18n.t('lightbox.previous'));
        prev.setAttribute('data-i18n-attr', 'aria-label:lightbox.previous');
        prev.innerHTML = iconPrev;

        mediaBox = document.createElement('div');
        mediaBox.className = 'lightbox-media';

        var next = document.createElement('button');
        next.className = 'lightbox-button lightbox-next';
        next.setAttribute('aria-label', i18n.t('lightbox.next'));
        next.setAttribute('data-i18n-attr', 'aria-label:lightbox.next');
        next.innerHTML = iconNext;

        captionBox = document.createElement('p');
        captionBox.className = 'lightbox-caption';

        stage.appendChild(prev);
        stage.appendChild(mediaBox);
        stage.appendChild(next);

        lightbox.appendChild(close);
        lightbox.appendChild(stage);
        lightbox.appendChild(captionBox);
        document.body.appendChild(lightbox);

        close.addEventListener('click', closeLightbox);
        prev.addEventListener('click', function () { show(current - 1); });
        next.addEventListener('click', function () { show(current + 1); });

        // Click on the backdrop (not the stage) closes
        lightbox.addEventListener('click', function (event) {
            if (!stage.contains(event.target)) {
                closeLightbox();
            }
        });

        document.addEventListener('keydown', function (event) {
            if (!lightbox.classList.contains('open')) {
                return;
            }
            if (event.key === 'Escape') {
                closeLightbox();
            } else if (event.key === 'ArrowLeft') {
                show(current - 1);
            } else if (event.key === 'ArrowRight') {
                show(current + 1);
            }
        });
    }

    function show(index) {
        var count = items.length;
        current = ((index % count) + count) % count;

        var item = items[current];
        var type = item.getAttribute('data-type');
        var src = item.getAttribute('data-src');
        var caption = item.getAttribute('data-caption') || '';

        mediaBox.innerHTML = '';

        if (type === 'video') {
            var video = document.createElement('video');
            video.src = src;
            video.controls = true;
            video.autoplay = true;
            video.playsInline = true;
            mediaBox.appendChild(video);
        } else {
            var img = document.createElement('img');
            img.src = src;
            img.alt = caption;
            mediaBox.appendChild(img);
        }

        captionBox.textContent = caption;
    }

    function openLightbox(index) {
        if (!lightbox) {
            buildLightbox();
        }
        lastFocused = document.activeElement;
        document.body.style.overflow = 'hidden';
        lightbox.classList.add('open');
        show(index);
        lightbox.querySelector('.lightbox-close').focus();
    }

    function closeLightbox() {
        lightbox.classList.remove('open');
        document.body.style.overflow = '';
        // Stop playback of whatever is in the lightbox
        mediaBox.innerHTML = '';
        if (lastFocused && typeof lastFocused.focus === 'function') {
            lastFocused.focus();
        }
    }

    items.forEach(function (item, index) {
        item.addEventListener('click', function () {
            openLightbox(index);
        });
    });
})();
