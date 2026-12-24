"use client";

import { useEffect, useState } from "react";
import { adminApi, onAuthFailure, type AuthUser } from "@/lib/api";
import { Dashboard } from "./Dashboard";
import { LoginForm } from "./LoginForm";

export default function AdminApp() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);

  // Restore the session from the httpOnly cookie. The cookie is sent
  // automatically; if it's missing/expired, me() 401s and we stay logged out.
  useEffect(() => {
    adminApi
      .me()
      .then((u) => setUser(u.role === "admin" ? u : null))
      .catch(() => setUser(null))
      .finally(() => setReady(true));
  }, []);

  // A failed silent refresh (expired/revoked session — e.g. after an admin
  // force-logout) drops the user back to the sign-in screen.
  useEffect(() => onAuthFailure(() => setUser(null)), []);

  const logout = async () => {
    try { await adminApi.logout(); } catch { /* clear locally regardless */ }
    setUser(null);
  };

  if (!ready) return null;

  if (!user) return <LoginForm onLoggedIn={setUser} />;

  return <Dashboard user={user} onLogout={() => void logout()} />;
}
