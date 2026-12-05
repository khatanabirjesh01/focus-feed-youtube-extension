/**
 * FocusFeed - Page-Context Ad Skip Helper (ad_page_helper.js)
 * Runs in the page MAIN world so skip clicks execute directly inside YouTube's JS context.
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

      const pointerOpts = Object.assign({}, baseOpts, {
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        width: 1,
        height: 1
      });

      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerover', pointerOpts));
        el.dispatchEvent(new PointerEvent('pointerenter', Object.assign({}, pointerOpts, { bubbles: false })));
        el.dispatchEvent(new PointerEvent('pointerdown', pointerOpts));
      }
      el.dispatchEvent(new MouseEvent('mouseover', baseOpts));
      el.dispatchEvent(new MouseEvent('mousedown', baseOpts));
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, pointerOpts, { buttons: 0 })));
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
})();
