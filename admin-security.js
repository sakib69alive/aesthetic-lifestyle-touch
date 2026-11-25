/* ================================================================
   ADMIN — SECURITY: change the admin email and password
   Both ask for the current password. A new email or password is stored on the server and survives restarts.
   Changing the password signs you out everywhere; you sign in again with the new one.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined") return;
  const { h, toast, api, SERVER, skeleton } = AdminKit;
  const content = document.getElementById("admin-content");
  const key = "site-security";
  VIEW_TITLES[key] = "Security";
  content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key }));
  const $ = (s, r) => (r || document).querySelector(s);
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };

  function field(label, input, hint){ return h("label", { class: "fn-f" }, h("span", { class: "fn-fl" }, label), input, hint ? h("span", { class: "fn-fh" }, hint) : null); }
  function eye(input){
    const b = h("button", { type: "button", class: "sec-eye", "aria-label": "Show password", onclick: () => { const on = input.type === "password"; input.type = on ? "text" : "password"; b.textContent = on ? "Hide" : "Show"; } }, "Show");
    return h("div", { class: "sec-pw" }, input, b);
  }

  VIEW_RENDERERS[key] = async function render(){
    const root = $("#view-" + key);
    if (!SERVER){ root.replaceChildren(show(h("div", { class: "aw-card aw-empty" }, "Changing the admin email and password needs the live server."))); return; }
    root.replaceChildren(skeleton(2));
    let email = "";
    try { const r = await api("GET", "/api/admin/account"); if (!r.ok) throw 0; email = r.data.email; }
    catch (e) { root.replaceChildren(h("div", { class: "aw-card aw-empty" }, "Couldn't load.", h("button", { class: "aw-btn primary", style: "margin-left:12px;", onclick: render }, "Try again"))); return; }

    /* ---- email ---- */
    const newEmail = h("input", { class: "adm-input", type: "email", autocomplete: "off", placeholder: "you@gmail.com" });
    const pw1 = h("input", { class: "adm-input", type: "password", autocomplete: "current-password", placeholder: "Your current password" });
    const emailMsg = h("p", { class: "sec-msg" });
    const emailBtn = h("button", { class: "aw-btn primary", onclick: async () => {
      emailMsg.className = "sec-msg"; emailMsg.textContent = "";
      if (!newEmail.value.trim() || !pw1.value){ emailMsg.className = "sec-msg bad"; emailMsg.textContent = "Type the new email and your current password."; return; }
      emailBtn.disabled = true;
      try {
        const r = await api("POST", "/api/admin/account/email", { email: newEmail.value.trim(), password: pw1.value });
        if (!r.ok) throw new Error((r.data && r.data.error) || "Couldn't change the email.");
        toast("Admin email changed."); render();
      } catch (e) { emailMsg.className = "sec-msg bad"; emailMsg.textContent = e.message; emailBtn.disabled = false; }
    } }, "Change email");

    /* ---- password ---- */
    const cur = h("input", { class: "adm-input", type: "password", autocomplete: "current-password", placeholder: "Your current password" });
    const nw = h("input", { class: "adm-input", type: "password", autocomplete: "new-password", placeholder: "At least 12 characters" });
    const again = h("input", { class: "adm-input", type: "password", autocomplete: "new-password", placeholder: "Type it again" });
    const pwMsg = h("p", { class: "sec-msg" });
    const pwBtn = h("button", { class: "aw-btn primary", onclick: async () => {
      pwMsg.className = "sec-msg"; pwMsg.textContent = "";
      const bad = t => { pwMsg.className = "sec-msg bad"; pwMsg.textContent = t; };
      if (!cur.value || !nw.value) return bad("Type your current password and the new one.");
      if (nw.value.length < 12) return bad("The new password needs at least 12 characters.");
      if (nw.value !== again.value) return bad("The two new passwords are not the same.");
      pwBtn.disabled = true;
      try {
        const r = await api("POST", "/api/admin/account/password", { password: cur.value, newPassword: nw.value });
        if (!r.ok) throw new Error((r.data && r.data.error) || "Couldn't change the password.");
        toast("Password changed. Please sign in again."); try { AdminAuth.logout(); } catch (e) { /* ignore */ } setTimeout(() => location.reload(), 900);
      } catch (e) { bad(e.message); pwBtn.disabled = false; }
    } }, "Change password");

    root.replaceChildren(show(h("div", { "data-enter": "" },
      h("section", { class: "aw-card bk-card" },
        h("div", { class: "fn-ct" }, "Admin email"), h("div", { class: "fn-cs" }, "The email you type on the admin sign-in page"),
        h("div", { class: "sec-now" }, h("span", {}, "Now"), h("b", {}, email)),
        h("div", { class: "fn-form", style: "margin-top:14px;max-width:520px;" }, field("New email", newEmail), field("Current password", eye(pw1), "We ask for it so nobody else can change your email"), emailMsg, h("div", {}, emailBtn))),
      h("section", { class: "aw-card bk-card" },
        h("div", { class: "fn-ct" }, "Admin password"), h("div", { class: "fn-cs" }, "Use a long phrase nobody can guess. You can paste it in."),
        h("div", { class: "fn-form", style: "margin-top:14px;max-width:520px;" }, field("Current password", eye(cur)), field("New password", eye(nw), "12 or more characters"), field("New password again", eye(again)), pwMsg, h("div", {}, pwBtn))),
      h("p", { class: "aw-sub" }, "Your sign-in details are kept on the server, not in the browser, and never in a file you can lose. Changing the password signs you out everywhere."))));
  };
})();
