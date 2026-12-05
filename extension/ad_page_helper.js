/**
 * FocusFeed - Page-Context Ad Helper (ad_page_helper.js)
 * Runs in the page MAIN world so skip clicks and player mute sync execute inside YouTube's JS context.
 */
(function () {
  'use strict';

  function dispatchPageClick(el) {
    if (!el || !el.isConnected) return false;
    try {
      const rect = el.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + rect.height / 2;
      const baseOpts = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX,
        clientY,
        screenX: clientX,
        screenY: clientY,
        button: 0,
        buttons: 1
      };

      if (typeof el.focus === 'function') {
        try {
          el.focus({ preventScroll: true });
        } catch (_) {}
      }

      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerover', baseOpts));
        el.dispatchEvent(new PointerEvent('pointerenter', Object.assign({}, baseOpts, { bubbles: false })));
        el.dispatchEvent(new PointerEvent('pointerdown', baseOpts));
      }
      el.dispatchEvent(new MouseEvent('mouseover', baseOpts));
      el.dispatchEvent(new MouseEvent('mousedown', baseOpts));
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, baseOpts, { buttons: 0 })));
      }
      el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, baseOpts, { buttons: 0 })));
      el.click();
      return true;
    } catch (_) {
      try {
        el.click();
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  document.addEventListener('ff-skip-ad-request', () => {
    const targets = document.querySelectorAll('[data-ff-skip-target="1"]');
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      target.removeAttribute('data-ff-skip-target');
      if (dispatchPageClick(target)) {
        target.setAttribute('data-ff-skip-handled', '1');
      }
    }
  }, true);

  document.addEventListener('ff-ad-audio-request', (event) => {
    const player = document.querySelector('[data-ff-audio-target="1"]') ||
                   document.getElementById('movie_player') ||
                   document.querySelector('.html5-video-player');
    if (!player) return;
    player.removeAttribute('data-ff-audio-target');

    const action = event && event.detail && event.detail.action;
    try {
      if (action === 'query') {
        const muted = typeof player.isMuted === 'function'
          ? Boolean(player.isMuted())
          : Boolean((player.querySelector('video') || {}).muted);
        player.setAttribute('data-ff-player-muted', muted ? 'true' : 'false');
        player.setAttribute('data-ff-audio-handled', '1');
      } else if (action === 'mute') {
        if (typeof player.mute === 'function') {
          player.mute();
          player.setAttribute('data-ff-audio-handled', '1');
        }
      } else if (action === 'unmute') {
        if (typeof player.unMute === 'function') {
          player.unMute();
          player.setAttribute('data-ff-audio-handled', '1');
        }
      }
    } catch (_) {}
  }, true);
})();
