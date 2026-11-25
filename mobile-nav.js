/* ================================================================
   PREMIUM MOBILE NAVIGATION
   Full-screen animated menu + floating bottom nav bar + a minimal
   offline banner (PWA-readiness placeholder). Everything lives inside
   initMobileNav() — no other top-level bindings — so this file can't
   collide with any page's own inline script.
   ================================================================ */
function initMobileNav(){
  if (document.getElementById("mnav-bottombar") || document.getElementById("mnav-overlay")) return;

  const header = document.querySelector("header");
  if (!header) return;

  const hasDashboardShell = !!document.getElementById("sidebar-toggle");
  const hasProductMobileBar = !!document.getElementById("mobile-bar");

  const path = (location.pathname.split("/").pop() || "home.html").toLowerCase();
  function isCurrent(file){
    if (!file) return false;
    const f = file.toLowerCase();
    if (f === "home.html") return path === "" || path === "home.html" || path === "index.html";
    return path === f;
  }

  /* ================================================================
     FULL-SCREEN MENU
     ================================================================ */
  function buildMenuOverlay(){
    const desktopLinks = Array.from(header.querySelectorAll("nav a.nav-link"));
    const loggedIn = typeof Auth !== "undefined" && Auth.isLoggedIn();
    const arrow = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>';
    const overlay = document.createElement("dialog");
    overlay.id = "mnav-overlay";
    overlay.setAttribute("aria-label", "Menu");
    overlay.innerHTML = `
      <div class="mnav-panel">
        <div class="mnav-head">
          <div class="mnav-brand">
            <img src="logo-mark.svg" width="42" height="42" alt="">
            <span>Aesthetic <small>Lifestyle Touch</small></span>
          </div>
          <button id="mnav-close" type="button" aria-label="Close menu" class="mnav-close" autofocus>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <nav class="mnav-links" aria-label="Main"></nav>
        <nav class="mnav-quick" aria-label="Shopping shortcuts">
          ${hasProductMobileBar ? '<button type="button" class="mnav-quick-link" data-mnav-search>Search</button>' : ""}
          <a href="${loggedIn ? "dashboard.html" : "account.html"}" class="mnav-quick-link">${loggedIn ? "My Account" : "Sign in / Register"}</a>
          <a href="wishlist.html" class="mnav-quick-link">Wishlist</a>
          <a href="dashboard.html" class="mnav-quick-link">${loggedIn ? "My Orders" : "Track Order"}</a>
          <a href="request-product.html" class="mnav-quick-link">Request a Product</a>
        </nav>
        <button type="button" class="mnav-theme theme-toggle-btn" aria-label="Dark mode">
          <span class="theme-label-light">Switch to dark mode</span>
          <span class="theme-label-dark">Switch to light mode</span>
          <span class="mnav-switch" aria-hidden="true"></span>
        </button>
      </div>
    `;
    const links = overlay.querySelector(".mnav-links");
    for (const desktopLink of desktopLinks){
      const link = document.createElement("a");
      link.className = "mnav-link";
      link.href = desktopLink.getAttribute("href");
      link.textContent = desktopLink.textContent.trim();
      if (desktopLink.classList.contains("active")) link.setAttribute("aria-current", "page");
      link.insertAdjacentHTML("beforeend", arrow);
      links.appendChild(link);
    }
    document.body.appendChild(overlay);
    if (typeof wireThemeToggles === "function") wireThemeToggles();
  }

  function wireMenuTrigger(){
    let trigger = header.querySelector('button[aria-label="Menu"]');
    const iconRow = header.querySelector(".flex.items-center.gap-5");
    if (!trigger && iconRow){
      trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "md:hidden";
      iconRow.appendChild(trigger);
    }
    if (!trigger) return;

    const overlay = document.getElementById("mnav-overlay");
    let previousOverflow;
    function closeMenu(){
      if (!overlay.open) return;
      overlay.close();
      trigger.classList.remove("open");
      trigger.setAttribute("aria-expanded", "false");
      document.documentElement.style.overflow = previousOverflow;
    }

    if (!document.getElementById("mnav-heart")){
      const heart = document.createElement("a");
      heart.id = "mnav-heart"; heart.className = "mnav-heart"; heart.href = "wishlist.html"; heart.setAttribute("aria-label", "Wishlist");
      heart.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7.5-4.9-10-9.3C.4 8.1 2 4 6 4c2 0 3.5 1 4.5 2.6C11.5 5 13 4 15 4c4 0 5.6 4.1 4 7.7C19.5 16.1 12 21 12 21z"/></svg><span id="mnav-wishlist-badge" class="mnav-bb-badge">0</span>';
      trigger.parentElement.insertBefore(heart, trigger);
    }
    trigger.id = "mnav-trigger";
    trigger.classList.add("mnav-trigger");
    trigger.setAttribute("aria-label", "Open menu");
    trigger.setAttribute("aria-controls", overlay.id);
    trigger.setAttribute("aria-expanded", "false");
    trigger.innerHTML = '<span class="mnav-bar"></span><span class="mnav-bar"></span><span class="mnav-bar"></span>';

    trigger.addEventListener("click", () => {
      previousOverflow = document.documentElement.style.overflow;
      overlay.showModal();
      overlay.scrollTop = 0;
      trigger.classList.add("open");
      trigger.setAttribute("aria-expanded", "true");
      document.documentElement.style.overflow = "hidden";
    });
    overlay.querySelector("#mnav-close").addEventListener("click", closeMenu);
    overlay.addEventListener("cancel", event => {
      event.preventDefault();
      closeMenu();
    });
    overlay.addEventListener("click", event => {
      if (event.target.closest("a")) closeMenu();
      if (event.target.closest("[data-mnav-search]") && typeof Search !== "undefined"){
        closeMenu();
        Search.open();
      }
    });
    window.matchMedia("(min-width: 768px)").addEventListener("change", event => { if (event.matches) closeMenu(); });
  }

  /* ================================================================
     FLOATING BOTTOM NAV
     ================================================================ */
  function buildBottomNav(){
    const loggedIn = typeof Auth !== "undefined" && Auth.isLoggedIn();
    const accountHref = loggedIn ? "dashboard.html" : "account.html";
    const items = [
      { label: "Home", href: "Home.html", icon: `<path d="M4 11.5L12 4l8 7.5"/><path d="M6 10v9h12v-9"/>` },
      { label: "Store", href: "store.html", icon: `<path d="M6 8h12l-1 12H7z"/><path d="M9 8a3 3 0 016 0"/>` },
      { label: "Collections", href: "collections.html", icon: `<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>` },
      { label: "Search", href: null, action: "search", icon: `<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>` },
      { label: "Cart", href: null, action: "cart", icon: `<path d="M6 6h15l-1.5 9h-12z"/><path d="M6 6L4.5 2.5H2"/><circle cx="9" cy="20" r="1.4" fill="currentColor" stroke="none"/><circle cx="17" cy="20" r="1.4" fill="currentColor" stroke="none"/>`, badge: "mnav-cart-badge" },
    ];

    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <nav id="mnav-bottombar" aria-label="Mobile navigation">
        ${items.map(it => {
          const active = it.href && isCurrent(it.href) ? "active" : "";
          const tagOpen = it.href ? `<a href="${it.href}"` : `<button type="button"`;
          const tagClose = it.href ? "a" : "button";
          return `
            ${tagOpen} class="mnav-bb-item ${active}" ${active ? 'aria-current="page"' : ""} ${it.action ? `data-action="${it.action}"` : ""} aria-label="${it.label}">
              <span class="mnav-bb-icon">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${it.icon}</svg>
                ${it.badge ? `<span id="${it.badge}" class="mnav-bb-badge">0</span>` : ""}
              </span>
              <span class="mnav-bb-label">${it.label}</span>
            </${tagClose}>
          `;
        }).join("")}
      </nav>
    `;
    document.body.appendChild(wrap);

    const searchBtn = document.querySelector('#mnav-bottombar [data-action="search"]');
    if (searchBtn) searchBtn.addEventListener("click", () => { if (typeof Search !== "undefined") Search.open(); });
    const cartBtn = document.querySelector('#mnav-bottombar [data-action="cart"]');
    if (cartBtn) cartBtn.addEventListener("click", () => { if (typeof Cart !== "undefined") Cart.open(); });

    if (typeof Cart !== "undefined" && typeof Cart.syncBadges === "function") Cart.syncBadges();
    if (typeof syncWishlistBadge === "function") syncWishlistBadge();

    wireBottomNavAutoHide();
  }

  /* The dock stays put, slides down while you scroll down the page and comes back as soon as you
     scroll up (or reach the top). Reduced-motion users keep it permanently visible. */
  function wireBottomNavAutoHide(){
    const bar = document.getElementById("mnav-bottombar");
    if (!bar) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let lastY = window.scrollY, ticking = false;
    window.addEventListener("scroll", () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const y = Math.max(0, window.scrollY), dy = y - lastY;
        if (y < 80) bar.classList.remove("mnav-bb-hidden");
        else if (Math.abs(dy) > 8) bar.classList.toggle("mnav-bb-hidden", dy > 0);
        if (Math.abs(dy) > 8) lastY = y;
        ticking = false;
      });
    }, { passive: true });
  }

  /* ================================================================
     OFFLINE BANNER — PWA-readiness placeholder, no service worker yet
     ================================================================ */
  function buildOfflineBanner(){
    const wrap = document.createElement("div");
    wrap.innerHTML = `<div id="mnav-offline" role="status">You're offline — showing what's already loaded.</div>`;
    document.body.appendChild(wrap);
    const banner = document.getElementById("mnav-offline");
    function update(){ banner.classList.toggle("show", !navigator.onLine); }
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
  }

  buildOfflineBanner();
  if (!hasProductMobileBar) buildBottomNav();
  if (!hasDashboardShell){
    buildMenuOverlay();
    wireMenuTrigger();
  }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initMobileNav);
else initMobileNav();
