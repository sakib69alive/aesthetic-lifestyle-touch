/* Casual image-copy protection: blocks right-click save, drag, long-press, and
   makes images/backgrounds non-selectable. Cannot stop screenshots or DevTools. */
(function () {
  var st = document.createElement('style');
  st.textContent =
    'img,picture,video,canvas,svg image{-webkit-user-drag:none;user-drag:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}' +
    '[style*="background-image"],.hero,.card,.product-img,.product-image{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}';
  document.head.appendChild(st);

  function isMedia(el) {
    if (!el || !el.closest) return false;
    if (el.closest('input,textarea,[contenteditable="true"]')) return false;
    if (el.closest('img,picture,video,canvas')) return true;
    var cs = window.getComputedStyle(el);
    return cs && cs.backgroundImage && cs.backgroundImage !== 'none';
  }
  document.addEventListener('contextmenu', function (e) { if (isMedia(e.target)) e.preventDefault(); }, true);
  document.addEventListener('dragstart', function (e) { if (isMedia(e.target)) e.preventDefault(); }, true);
  document.addEventListener('selectstart', function (e) { if (e.target && e.target.closest && e.target.closest('img')) e.preventDefault(); }, true);
})();
