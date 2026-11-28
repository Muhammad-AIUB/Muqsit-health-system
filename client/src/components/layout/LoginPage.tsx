"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { C, font } from "@/theme";
import { shadowDialog } from "@/theme/styles";
import { useAuth } from "@/context/AuthContext";
import { ApiError } from "@/lib/api";
import Icon, { type IconName } from "@/components/common/Icon";

// Email/phone the user asked us to remember. Only the identifier is stored —
// never the password (that would be readable by any script; the long-lived
// session cookie is what saves you from re-typing it).
const REMEMBER_KEY = "mhs_remember_id";

// What the app is, said on the brand panel. Plain statements of what the app
// does — nothing clinical, no promise it does not keep.
const POINTS: { icon: IconName; text: string }[] = [
  { icon: "fileText", text: "Prescriptions, OPD queue and IPD wards in one place" },
  { icon: "shield", text: "Each practice sees only its own patients" },
  { icon: "activity", text: "Works on a desktop, a tablet and a phone" },
];

// Scoped CSS: the two-panel layout only where there is room for it (a real
// breakpoint is a scoped class, `docs/rules/layout-and-zoom.md`), the hover of
// the links, and a spinner drawn for a FILLED button (the global `.spinner` is
// blue on blue there).
const LOGIN_CSS = `
.login-shell { display: grid; grid-template-columns: 1fr; width: min(960px, 100%); }
.login-brand {
  display: none;
  background: linear-gradient(150deg, ${C.pri[400]} 0%, ${C.pri[600]} 60%, ${C.pri[700]} 100%);
  color: ${C.n[0]};
}
/* At night the filled blue turns into a light tint that glares in a dark room:
   the panel takes the deep blue the selected tabs use, with the page's ink. */
html[data-theme="dark"] .login-brand {
  background: linear-gradient(150deg, ${C.pri[100]} 0%, ${C.pri[50]} 100%);
  color: ${C.n[900]};
}
.login-top-brand { display: block; }
@media (min-width: 900px) {
  .login-shell { grid-template-columns: 1.05fr 1fr; }
  .login-brand { display: flex; }
  .login-top-brand { display: none; }
  .login-form { padding-left: 44px !important; padding-right: 44px !important; }
}
.login-link { background: none; border: none; padding: 0; font: inherit; cursor: pointer; text-decoration: none; }
.login-link:hover { text-decoration: underline; }
.login-submit { transition: filter 0.15s, transform 0.1s; }
@media (hover: hover) { .login-submit:not(:disabled):hover { filter: brightness(1.06); } }
.login-submit:not(:disabled):active { transform: scale(0.99); }
.login-spin {
  width: 15px; height: 15px; border-radius: 50%; flex-shrink: 0;
  border: 2px solid ${C.pri[300]}; border-top-color: ${C.n[0]};
  animation: spin 0.8s linear infinite;
}
@media (prefers-reduced-motion: reduce) { .login-spin { animation: none; } }
`;

export default function LoginPage() {
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(true);
  const [focused, setFocused] = useState<"identifier" | "password" | null>(null);
  const [capsLock, setCapsLock] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Pre-fill the remembered email/phone on load.
  useEffect(() => {
    const saved = window.localStorage.getItem(REMEMBER_KEY);
    if (saved) {
      setIdentifier(saved);
      setRemember(true);
    }
  }, []);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    // One request at a time: Enter pressed again while the first is on its way
    // sent a second sign-in.
    if (loading) return;
    setError("");
    setLoading(true);
    try {
      const id = identifier.trim();
      await login(id, password, remember);
      // Persist (or clear) the remembered identifier only once login succeeds.
      if (remember) window.localStorage.setItem(REMEMBER_KEY, id);
      else window.localStorage.removeItem(REMEMBER_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const readCaps = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === "function") setCapsLock(e.getModifierState("CapsLock"));
  };

  // ── input styling with focus state ──
  const fieldWrap = (id: "identifier" | "password") =>
    ({
      display: "flex",
      alignItems: "center",
      gap: 10,
      minHeight: 46,
      padding: "0 12px 0 14px",
      borderRadius: 10,
      background: focused === id ? C.n[0] : C.n[50],
      border: `1.5px solid ${focused === id ? C.pri[400] : C.n[200]}`,
      boxShadow: focused === id ? `0 0 0 3px ${C.pri[50]}` : "none",
      transition: "border-color 0.15s, box-shadow 0.15s, background 0.15s",
    }) as const;

  const inputBase = {
    flex: 1,
    minWidth: 0,
    border: "none",
    outline: "none",
    background: "transparent",
    fontSize: 14,
    color: C.n[900],
    fontFamily: font,
    padding: "12px 0",
  } as const;

  const caption = { fontSize: 12, fontWeight: 600, color: C.n[800], display: "block", marginBottom: 7 } as const;

  return (
    <div
      // The height is `.screen-fill` (globals.css): `100vh` written here is
      // 112% of the screen under the page zoom, and the sign-in page scrolled.
      className="screen-fill"
      style={{
        fontFamily: font,
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: `radial-gradient(1200px 600px at 50% -10%, ${C.pri[50]} 0%, transparent 60%), linear-gradient(160deg, ${C.n[50]} 0%, ${C.n[100]} 100%)`,
        padding: 24,
        boxSizing: "border-box",
      }}
    >
      <style>{LOGIN_CSS}</style>

      <div
        className="login-shell"
        style={{
          background: C.n[0],
          border: `1px solid ${C.n[200]}`,
          borderRadius: 20,
          overflow: "hidden",
          boxShadow: shadowDialog,
        }}
      >
        {/* ── Brand panel (wide screens) ── */}
        <aside
          className="login-brand"
          style={{
            position: "relative",
            overflow: "hidden",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 32,
            padding: "40px 40px 32px",
            // background and colour are in LOGIN_CSS: they differ by night.
          }}
        >
          {/* Two quiet rings, drawn only for depth. */}
          <div aria-hidden style={{ position: "absolute", width: 360, height: 360, borderRadius: "50%", border: `1px solid ${C.pri[300]}`, right: -150, top: -130, opacity: 0.5 }} />
          <div aria-hidden style={{ position: "absolute", width: 260, height: 260, borderRadius: "50%", border: `1px solid ${C.pri[300]}`, left: -110, bottom: -120, opacity: 0.4 }} />

          <div style={{ position: "relative" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 13,
                  background: C.n[0],
                  color: C.pri[600],
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 15,
                  fontWeight: 700,
                  flexShrink: 0,
                }}
              >
                MHS+
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.01em" }}>Muqsit Health System</div>
            </div>

            <p style={{ fontSize: 28, lineHeight: 1.25, fontWeight: 700, letterSpacing: "-0.02em", margin: "44px 0 12px" }}>
              Your practice,
              <br />
              in one calm place.
            </p>
            <p style={{ fontSize: 14, lineHeight: 1.55, margin: 0, maxWidth: 340 }}>
              Patient management &amp; prescription system for doctors and their teams.
            </p>
          </div>

          <ul style={{ position: "relative", listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 14 }}>
            {POINTS.map((p) => (
              <li key={p.text} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13.5, lineHeight: 1.4 }}>
                <span
                  aria-hidden
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    border: `1px solid ${C.pri[300]}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon name={p.icon} size={16} />
                </span>
                {p.text}
              </li>
            ))}
          </ul>
        </aside>

        {/* ── Form ── */}
        <section className="login-form" style={{ padding: "40px 24px 32px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
          {/* Brand on top when there is no room for the panel. */}
          <div className="login-top-brand" style={{ textAlign: "center", marginBottom: 24 }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 52,
                height: 52,
                borderRadius: 15,
                background: `linear-gradient(135deg, ${C.pri[400]} 0%, ${C.pri[600]} 100%)`,
                color: C.n[0],
                fontSize: 16,
                fontWeight: 700,
                marginBottom: 10,
              }}
            >
              MHS+
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, color: C.n[900], letterSpacing: "-0.01em" }}>Muqsit Health System</div>
          </div>

          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.n[900], margin: "0 0 6px", letterSpacing: "-0.02em" }}>Welcome back</h1>
          <p style={{ fontSize: 13, color: C.n[600], margin: "0 0 26px" }}>Sign in to continue to your dashboard</p>

          <form onSubmit={submit} noValidate>
            {/* Email or phone */}
            <div style={{ marginBottom: 16 }}>
              <label data-caption style={caption}>Email or phone</label>
              <div style={fieldWrap("identifier")}>
                <Icon name="user" size={17} style={{ color: focused === "identifier" ? C.pri[600] : C.n[500], flexShrink: 0 }} />
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  onFocus={() => setFocused("identifier")}
                  onBlur={() => setFocused(null)}
                  placeholder="Email address or phone"
                  aria-label="Email or phone"
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  style={inputBase}
                  data-focus-ring="off"
                />
              </div>
            </div>

            {/* Password */}
            <div style={{ marginBottom: 14 }}>
              <label data-caption style={caption}>Password</label>
              <div style={fieldWrap("password")}>
                <Icon name="lock" size={17} style={{ color: focused === "password" ? C.pri[600] : C.n[500], flexShrink: 0 }} />
                <input
                  type={showPass ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={readCaps}
                  onKeyUp={readCaps}
                  onFocus={() => setFocused("password")}
                  onBlur={() => {
                    setFocused(null);
                    setCapsLock(false);
                  }}
                  placeholder="Enter your password"
                  aria-label="Password"
                  name="password"
                  autoComplete="current-password"
                  style={inputBase}
                  data-focus-ring="off"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((s) => !s)}
                  style={{ background: "none", border: "none", cursor: "pointer", color: C.n[500], padding: 6, borderRadius: 6, display: "flex", flexShrink: 0 }}
                  aria-label={showPass ? "Hide password" : "Show password"}
                  aria-pressed={showPass}
                >
                  <Icon name={showPass ? "eyeOff" : "eye"} size={17} />
                </button>
              </div>
              {capsLock && (
                <div role="status" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: C.warn[800], marginTop: 7 }}>
                  <Icon name="alert" size={14} />
                  Caps Lock is on
                </div>
              )}
            </div>

            {/* Remember + forgot */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: showForgot ? 10 : 22 }}>
              <label style={{ fontSize: 12.5, color: C.n[700], display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  style={{ accentColor: C.pri[400], width: 15, height: 15, margin: 0 }}
                />
                Remember me
              </label>
              <button
                type="button"
                className="login-link"
                onClick={() => setShowForgot((s) => !s)}
                aria-expanded={showForgot}
                style={{ fontSize: 12.5, color: C.pri[600], fontWeight: 600 }}
              >
                Forgot password?
              </button>
            </div>

            {showForgot && (
              <div
                role="status"
                style={{
                  fontSize: 12,
                  lineHeight: 1.5,
                  color: C.n[700],
                  background: C.n[50],
                  border: `1px solid ${C.n[200]}`,
                  borderRadius: 10,
                  padding: "10px 12px",
                  marginBottom: 18,
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <Icon name="mail" size={15} style={{ color: C.n[500], flexShrink: 0, marginTop: 1 }} />
                {/* No reset route exists (server has none, nor the admin app):
                    say so plainly rather than offer a link that does nothing. */}
                <span>Password reset is not available in the app yet.</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                style={{
                  fontSize: 12.5,
                  lineHeight: 1.45,
                  color: C.danger[800],
                  background: C.danger[50],
                  border: `1px solid ${C.danger[100]}`,
                  borderRadius: 10,
                  padding: "10px 12px",
                  marginBottom: 18,
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <Icon name="alert" size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="login-submit"
              disabled={loading}
              aria-busy={loading}
              style={{
                width: "100%",
                minHeight: 48,
                padding: "0 20px",
                borderRadius: 10,
                border: "none",
                background: loading ? C.pri[600] : `linear-gradient(135deg, ${C.pri[400]} 0%, ${C.pri[600]} 100%)`,
                color: C.n[0],
                fontSize: 15,
                fontWeight: 600,
                fontFamily: font,
                cursor: loading ? "progress" : "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
              }}
            >
              {loading && <span className="login-spin" aria-hidden />}
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "24px 0 16px", color: C.n[500], fontSize: 11.5 }}>
            <span style={{ flex: 1, height: 1, background: C.n[200] }} />
            New here?
            <span style={{ flex: 1, height: 1, background: C.n[200] }} />
          </div>

          <Link
            href="/signup"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              minHeight: 44,
              borderRadius: 10,
              border: `1.5px solid ${C.n[200]}`,
              color: C.pri[600],
              fontSize: 14,
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Create an account
          </Link>
        </section>
      </div>
    </div>
  );
}
