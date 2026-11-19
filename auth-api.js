/* ================================================================
   CUSTOMER SIGN-IN AGAINST THE SERVER
   When config.js has an API address, accounts live on the server (Argon2id password
   hashes, httpOnly session cookie, emailed password reset). This file swaps the
   browser-only Auth.signup / login / logout for the server versions and keeps a
   small local mirror of the signed-in customer, so the dashboard, wishlist and the
   rest of the UI keep working unchanged. Passwords are never stored in the browser.
   Without an API address (plain local dev) it does nothing.
   Load right after auth.js.
   ================================================================ */
(function(){
  if (typeof ALT_API === "undefined" || !ALT_API.configured() || typeof Auth === "undefined") return;
  Auth.serverMode = true;

  function mirror(customer, extra){
    const parts = String(customer.name || "").trim().split(/\s+/);
    const users = Auth.users();
    let user = users.find(u => u.id === customer.id);
    if (!user){
      user = {
        id: customer.id, firstName: parts[0] || "Customer", lastName: parts.slice(1).join(" "),
        email: customer.email, phone: "", passwordHash: "server-managed", newsletter: false, avatar: null,
        emailVerified: false, twoFA: false, marketingPrefs: { promotions: false, restock: true, orderUpdates: true },
        createdAt: Date.now(),
      };
      users.push(user);
    }
    Object.assign(user, { email: customer.email }, extra || {});
    Auth.saveUsers(users);
    Auth.saveSession({ userId: user.id, rememberMe: true, loggedInAt: Date.now() });
    Auth.logLoginHistory(user.id);
    return user;
  }

  async function call(path, body){
    try { return await ALT_API.post(path, body); }
    catch (e) { return { ok: false, status: 0, data: { error: "Can't reach the server. Please try again in a moment." } }; }
  }

  Auth.signup = async function({ firstName, lastName, email, phone, password, newsletter }){
    const res = await call("/api/customer/signup", { email, name: `${firstName} ${lastName}`.trim(), password });
    if (!res.ok){
      if (res.status === 409) return { ok: false, error: "An account with this email already exists." };
      if (res.data && res.data.error === "Invalid password.") return { ok: false, error: "Your password must be at least 12 characters." };
      return { ok: false, error: (res.data && res.data.error) || "We couldn't create your account. Please try again." };
    }
    const user = mirror(res.data.customer, { phone, newsletter: !!newsletter, marketingPrefs: { promotions: !!newsletter, restock: true, orderUpdates: true } });
    return { ok: true, user };
  };

  Auth.login = async function({ identifier, password }){
    const email = String(identifier || "").trim();
    if (!email.includes("@")) return { ok: false, error: "Please sign in with your email address." };
    const res = await call("/api/customer/login", { email, password });
    if (!res.ok){
      if (res.status === 401) return { ok: false, error: "That email and password don't match." };
      if (res.status === 429) return { ok: false, error: "Too many attempts. Please wait a few minutes and try again." };
      return { ok: false, error: (res.data && res.data.error) || "We couldn't sign you in. Please try again." };
    }
    return { ok: true, user: mirror(res.data.customer) };
  };

  const localLogout = Auth.logout.bind(Auth);
  Auth.logout = function(){
    ALT_API.post("/api/customer/logout", {}).catch(() => {});
    localLogout();
  };

  Auth.requestPasswordReset = async function(identifier){
    const email = String(identifier || "").trim();
    if (!email.includes("@")) return { ok: false, error: "Enter the email address on your account." };
    const res = await call("/api/customer/password-reset", { email });
    if (!res.ok) return { ok: false, error: res.status === 503 ? "Password reset by email isn't available yet. Please contact us." : ((res.data && res.data.error) || "Something went wrong. Please try again.") };
    return { ok: true };
  };

  /* The emailed link ends in #reset_token=…; the token never goes to any server except on confirm. */
  Auth.resetTokenFromUrl = function(){
    const t = new URLSearchParams(location.hash.replace(/^#/, "")).get("reset_token");
    return t && /^[\w-]{43}$/.test(t) ? t : null;
  };
  Auth.resetPassword = async function(identifier, newPassword){
    const token = Auth.resetTokenFromUrl();
    if (!token) return { ok: false, error: "This reset link isn't valid. Request a new one." };
    const res = await call("/api/customer/password-reset/confirm", { token, password: newPassword });
    if (!res.ok){
      if (res.data && res.data.error === "Invalid password.") return { ok: false, error: "Your password must be at least 12 characters." };
      return { ok: false, error: (res.data && res.data.error) || "This reset link has expired. Request a new one." };
    }
    history.replaceState(null, "", location.pathname + location.search);
    return { ok: true };
  };

  /* If the server session ended (expired/other device), drop the local mirror so
     the page doesn't pretend you're signed in. Checked at most every 5 minutes. */
  (async function verifySession(){
    if (!Auth.session()) return;
    let last = 0;
    try { last = Number(sessionStorage.getItem("alt_srv_checked") || 0); } catch (e) { /* private mode */ }
    if (Date.now() - last < 5 * 60 * 1000) return;
    try {
      const res = await ALT_API.get("/api/me");
      try { sessionStorage.setItem("alt_srv_checked", String(Date.now())); } catch (e) { /* ignore */ }
      if (res.status === 401) Auth.saveSession(null);
    } catch (e) { /* offline — keep the local view */ }
  })();
})();
