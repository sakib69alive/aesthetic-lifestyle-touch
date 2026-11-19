/* ================================================================
   SCROLL HELPERS — native scrolling only.
   The old JS "inertia glide" is removed for good: it replaced the browser's own wheel scrolling
   (preventDefault + scrollTo every frame) and could make pages feel stuck. Do not re-add it.
   What remains only toggles two CSS classes on <html>; it never moves the page.
   ================================================================ */

/* ---------------- HEADER STATE ----------------
   html.hdr-scrolled : the page has moved, so the (transparent) header gets a clean surface and a hairline.
   html.hdr-hidden   : on desktop the header slides away while scrolling down and returns on the way up,
                       so it never sits on top of headings and photos. Only classes change here (cheap). */
(function(){
  var root = document.documentElement, lastY = window.scrollY, ticking = false;
  var wide = window.matchMedia("(min-width: 768px)");
  function typingInHeader(){
    var h = document.querySelector("header"), a = document.activeElement;
    return !!(h && a && h.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }
  function update(){
    var y = Math.max(0, window.scrollY), dy = y - lastY;
    root.classList.toggle("hdr-scrolled", y > 24);
    if (wide.matches && y > 160 && root.style.overflow !== "hidden" && !typingInHeader()){
      if (dy > 6) root.classList.add("hdr-hidden"); else if (dy < -6) root.classList.remove("hdr-hidden");
    } else root.classList.remove("hdr-hidden");
    if (Math.abs(dy) > 6) lastY = y;
    ticking = false;
  }
  window.addEventListener("scroll", function(){ if (!ticking){ ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();
})();
