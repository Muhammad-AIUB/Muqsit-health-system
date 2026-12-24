"use client";

import { useState } from "react";
import { adminApi, ApiError, type AuthUser } from "@/lib/api";
import { BrandMark } from "./BrandMark";
import { btnPri, C, errBox, eyeBtn, inpStyle, lblStyle } from "./styles";

export function LoginForm({ onLoggedIn }: { onLoggedIn: (u: AuthUser) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await adminApi.login(email.trim(), password);
      if (res.user.role !== "admin") {
        // Not an admin — don't keep the session cookie around.
        try { await adminApi.logout(); } catch { /* ignore */ }
        setError("This account is not an administrator.");
        return;
      }
      onLoggedIn(res.user);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Sign-in failed. Check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: "100%", maxWidth: 380, padding: "0 16px" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: 22 }}>
          <BrandMark size={40} />
          <h1 style={{ fontSize: 20, fontWeight: 700, color: C.n900, marginTop: 12 }}>Muqsit Health System</h1>
          <div style={{ fontSize: 13, color: C.n600, marginTop: 2 }}>Admin console</div>
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); if (!loading) void submit(); }}
          style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: 24, boxShadow: "0 1px 2px rgba(0,0,0,0.04), 0 4px 16px rgba(0,0,0,0.04)" }}
        >
          <label htmlFor="admin-email" style={lblStyle}>Email</label>
          <input id="admin-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} style={inpStyle} autoComplete="username" autoFocus required />
          <label htmlFor="admin-password" style={{ ...lblStyle, marginTop: 14 }}>Password</label>
          <div style={{ position: "relative" }}>
            <input id="admin-password" type={showPw ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} style={{ ...inpStyle, paddingRight: 42 }} autoComplete="current-password" required />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              aria-label={showPw ? "Hide password" : "Show password"}
              title={showPw ? "Hide password" : "Show password"}
              style={eyeBtn}
            >
              <EyeIcon off={showPw} />
            </button>
          </div>
          {error && <div role="alert" style={errBox}>{error}</div>}
          <button type="submit" disabled={loading} style={{ ...btnPri, width: "100%", marginTop: 18, padding: "11px 20px", fontSize: 14, opacity: loading ? 0.7 : 1, cursor: loading ? "wait" : "pointer" }}>
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}

// Eye / eye-with-slash, drawn inline so the admin app needs no icon library.
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <line x1="3" y1="3" x2="21" y2="21" />}
    </svg>
  );
}
