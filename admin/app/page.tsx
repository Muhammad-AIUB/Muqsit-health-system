"use client";

import { useCallback, useEffect, useState } from "react";
import { adminApi, isSignedOut, onAuthFailure, type AuthUser } from "@/lib/api";
import { Dashboard } from "./Dashboard";
import { LoginForm } from "./LoginForm";
import { btnPri, C } from "./styles";

export default function AdminApp() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);

  const [unreachable, setUnreachable] = useState(false);

  // Restore the session from the httpOnly cookie. The cookie is sent
  // automatically; an expired access cookie is renewed inside me(), and only a
  // refused session leaves us logged out.
  // No answer at all is not "signed out": the page says so and asks again.
  const restore = useCallback(() => {
    setReady(false);
    setUnreachable(false);
    adminApi
      .me()
      .then((u) => setUser(u.role === "admin" ? u : null))
      .catch((e) => { setUser(null); setUnreachable(!isSignedOut(e)); })
      .finally(() => setReady(true));
  }, []);
  useEffect(restore, [restore]);

  // A refused silent refresh (expired/revoked session — e.g. after an admin
  // force-logout) drops the user back to the sign-in screen.
  useEffect(() => onAuthFailure(() => setUser(null)), []);

  const logout = async () => {
    try { await adminApi.logout(); } catch { /* clear locally regardless */ }
    setUser(null);
  };

  if (!ready) return null;

  if (unreachable) return <Unreachable onRetry={restore} />;

  if (!user) return <LoginForm onLoggedIn={setUser} />;

  return <Dashboard user={user} onLogout={() => void logout()} />;
}

function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, padding: "0 16px", textAlign: "center" }}>
      <p style={{ fontSize: 14, color: C.n900 }}>The server could not be reached. Check your internet connection and try again.</p>
      <button type="button" onClick={onRetry} style={btnPri}>Try again</button>
    </div>
  );
}
