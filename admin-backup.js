/* ================================================================
   ADMIN — BACKUP
   1) Data backup: one click (and automatically every week) copies everything the site keeps: accounts and customers, orders,
      products and details, uploaded product photos, the text and layout you changed, discount codes, reviews, messages, Finance.
   2) Full website copy: a zip of the whole project, to move the site to another PC (made by "Backup Full Website.bat").
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined") return;
  const { h, toast, api, SERVER, skeleton } = AdminKit;
  const content = document.getElementById("admin-content");
  const key = "site-backup";
  VIEW_TITLES[key] = "Backup & restore";
  content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key }));
  const $ = (s, r) => (r || document).querySelector(s);
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const when = ms => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const size = b => b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
  const ago = ms => { const d = Math.floor((Date.now() - ms) / 864e5); return d <= 0 ? "today" : d === 1 ? "yesterday" : d + " days ago"; };
  const CONTENT = [["customers", "customers and accounts"], ["orders", "orders"], ["products", "products"], ["media", "uploaded photos"], ["site_content", "text and layout changes"], ["coupons", "discount codes"], ["product_reviews", "reviews"], ["tickets", "messages"], ["custom_product_requests", "product requests"], ["finance_data", "finance data"]];

  VIEW_RENDERERS[key] = async function render(){
    const root = $("#view-" + key);
    if (!SERVER){ root.replaceChildren(show(h("div", { class: "aw-card aw-empty" }, "Backups need the live server. Start the site with “Start Aesthetic Lifestyle Touch.bat”."))); return; }
    root.replaceChildren(skeleton(3));
    let data;
    try { const r = await api("GET", "/api/admin/backups"); if (!r.ok) throw 0; data = r.data; } catch (e) { root.replaceChildren(h("div", { class: "aw-card aw-empty" }, "Couldn't load backups.", h("button", { class: "aw-btn primary", style: "margin-left:12px;", onclick: render }, "Try again"))); return; }
    const last = data.backups[0], old = !last || Date.now() - last.createdAt > 8 * 864e5;
    const summary = h("div", { class: "bk-summary" });
    const btn = h("button", { class: "aw-btn primary", onclick: async () => {
      btn.disabled = true; btn.textContent = "Backing up…";
      try {
        const r = await api("POST", "/api/admin/backups", {});
        if (!r.ok) throw new Error((r.data && r.data.error) || "Backup failed.");
        toast("Backup saved and checked.");
        await render();
        const sum = $("#view-" + key + " .bk-summary");
        if (sum) sum.replaceChildren(h("b", {}, "Just saved: "), CONTENT.filter(([t]) => r.data.counts[t] != null).map(([t, l]) => r.data.counts[t] + " " + l).join(" · "));
      } catch (e) { toast(e.message || "Backup failed."); btn.disabled = false; btn.textContent = "Back up now"; }
    } }, "Back up now");
    root.replaceChildren(show(h("div", { "data-enter": "" },
      h("section", { class: "aw-card bk-card" },
        h("div", { class: "bk-head" }, h("div", {}, h("div", { class: "fn-ct" }, "Back up my data"), h("div", { class: "fn-cs" }, last ? "Last backup: " + ago(last.createdAt) + " (" + when(last.createdAt) + ")" : "No backup yet")), btn),
        old ? h("div", { class: "bk-warn" }, last ? "Your last backup is more than a week old. Press “Back up now”." : "You have no backup yet. Press “Back up now” once.") : h("div", { class: "bk-ok" }, "Your data is backed up. A new backup is also made automatically every week."),
        summary,
        h("p", { class: "aw-sub", style: "margin-top:14px;" }, "A backup is a full, checked copy of: customers and accounts, orders, products and all their details, the product photos you uploaded, the text and layout you changed on the website, discount codes, reviews, messages, product requests and Finance. Photos that are links to other websites stay on those websites."),
        h("div", { class: "bk-list" }, data.backups.length ? data.backups.map(b => h("div", { class: "bk-row" },
          h("span", { class: "bk-ic" }, AdminKit.svg(b.kind === "auto" ? '<path d="M17 3l4 4-4 4"/><path d="M3 11V9a2 2 0 012-2h16M7 21l-4-4 4-4"/><path d="M21 13v2a2 2 0 01-2 2H3"/>' : '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>', 20)),
          h("div", { class: "bk-it" }, h("b", {}, when(b.createdAt)), h("span", {}, (b.kind === "auto" ? "Automatic weekly" : "Made by you") + " · " + size(b.size))),
          h("a", { class: "aw-btn small", href: ALT_API.base + "/api/admin/backups/" + encodeURIComponent(b.name) }, "Download"),
          h("button", { class: "aw-btn small danger", onclick: async () => { if (!confirm("Delete this backup file?")) return; const r = await api("DELETE", "/api/admin/backups/" + encodeURIComponent(b.name)); if (r.ok){ toast("Deleted."); render(); } else toast("Couldn't delete."); } }, "Delete"))) : [h("div", { class: "aw-empty", style: "padding:26px;" }, "Backups you make will be listed here.")])),
        h("details", { class: "bk-how" }, h("summary", {}, "How do I restore a backup?"),
          h("ol", {}, h("li", {}, "Close the black server windows (the website and the API)."), h("li", {}, "Download the backup you want from the list above."), h("li", {}, "In the project folder open ", h("code", {}, "server"), ", rename ", h("code", {}, "payments.sqlite"), " to ", h("code", {}, "payments-old.sqlite"), " and put the downloaded file there named ", h("code", {}, "payments.sqlite"), "."), h("li", {}, "Start the site again. Everything is back as it was when the backup was made."))),
        h("p", { class: "aw-sub", style: "margin-top:12px;" }, "Backup files contain customer details. Keep them private: do not post them online or share them in chat.")),
      h("section", { class: "aw-card bk-card" },
        h("div", { class: "fn-ct" }, "Full website copy (move to another PC)"),
        h("div", { class: "fn-cs" }, "The whole project in one zip: pages, design, code and a fresh copy of the data"),
        h("ol", { class: "bk-steps" }, h("li", {}, "Open the project folder and double-click ", h("code", {}, "Backup Full Website.bat"), "."), h("li", {}, "Wait until it says it is done. The zip is saved next to the project, in a folder called ", h("code", {}, "ALT-full-backups"), "."), h("li", {}, "On the other PC: unzip it, open the ", h("code", {}, "server"), " folder once and run ", h("code", {}, "npm install"), ", then double-click ", h("code", {}, "Start Aesthetic Lifestyle Touch.bat"), ".")),
        h("p", { class: "aw-sub" }, "Do this before big changes, and copy the zip to a USB drive or a private cloud drive. The zip includes your private settings, so keep it private."))));
  };
})();
