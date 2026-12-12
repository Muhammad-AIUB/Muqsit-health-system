"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { C, font } from "@/theme";
import { btnDisabled, btnPrimary, inputSm, shadowDialog } from "@/theme/styles";
import { ApiError, authApi } from "@/lib/api";
import { PASSWORD_RE } from "@/lib/passwordRule";

// The key LoginPage keeps the remembered email/phone under.
const REMEMBER_KEY = "mhs_remember_id";
// The server sends at most one code a minute.
const RESEND_WAIT_SECONDS = 60;

const FAILED = "Something went wrong. Check your internet connection and try again.";

const caption = { fontSize: 12, fontWeight: 600, color: C.n[800], display: "block", marginBottom: 6 } as const;
const field = { ...inputSm, width: "100%", boxSizing: "border-box", minHeight: 44, fontSize: 14, marginBottom: 14 } as const;
const linkButton = { background: "none", border: "none", padding: 0, font: "inherit", cursor: "pointer", color: C.pri[600], fontWeight: 600 } as const;

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<"identify" | "reset" | "done">("identify");
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [retype, setRetype] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    const saved = window.localStorage.getItem(REMEMBER_KEY);
    if (saved) setIdentifier(saved);
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  const passwordOk = PASSWORD_RE.test(password);
  const mismatch = retype.length > 0 && password !== retype;
  const canReset = code.length === 6 && passwordOk && password === retype;

  const run = async (action: () => Promise<void>) => {
    if (loading) return;
    setError("");
    setLoading(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : FAILED);
    } finally {
      setLoading(false);
    }
  };

  const sendCode = (e?: FormEvent) => {
    e?.preventDefault();
    if (!identifier.trim()) {
      setError("Enter your email or phone number.");
      return;
    }
    void run(async () => {
      const res = await authApi.forgotPassword(identifier.trim());
      setNotice(res.message);
      setWait(RESEND_WAIT_SECONDS);
      setStep("reset");
    });
  };

  const reset = (e: FormEvent) => {
    e.preventDefault();
    if (!canReset) return;
    void run(async () => {
      const res = await authApi.resetPassword(identifier.trim(), code, password);
      setNotice(res.message);
      setStep("done");
    });
  };

  const submit = (disabled: boolean) =>
    ({ ...btnPrimary("lg"), width: "100%", minHeight: 46, justifyContent: "center", ...(disabled ? btnDisabled : null) }) as const;

  return (
    <div
      className="screen-fill"
      style={{
        fontFamily: font,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: `linear-gradient(160deg, ${C.n[50]} 0%, ${C.n[100]} 100%)`,
        padding: 24,
        boxSizing: "border-box",
      }}
    >
      <main
        style={{
          width: "min(420px, 100%)",
          background: C.n[0],
          border: `1px solid ${C.n[200]}`,
          borderRadius: 20,
          boxShadow: shadowDialog,
          padding: "32px 24px 28px",
        }}
      >
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.n[900], margin: "0 0 6px" }}>
          {step === "done" ? "Password changed" : "Reset your password"}
        </h1>

        {step === "identify" && (
          <form onSubmit={sendCode} noValidate>
            <p style={{ fontSize: 13, color: C.n[600], lineHeight: 1.55, margin: "0 0 20px" }}>
              Enter the email or phone number of your account. We will email a 6-digit code to the account&apos;s address.
            </p>
            <label data-caption style={caption}>Email or phone</label>
            <input
              aria-label="Email or phone"
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              style={field}
            />
            {error && <ErrorLine text={error} />}
            <button type="submit" disabled={loading} aria-busy={loading} style={submit(loading)}>
              {loading ? "Sending…" : "Send code"}
            </button>
          </form>
        )}

        {step === "reset" && (
          <form onSubmit={reset} noValidate>
            <p role="status" style={{ fontSize: 13, color: C.n[600], lineHeight: 1.55, margin: "0 0 20px" }}>
              {notice} Check the spam folder too.
            </p>
            <label data-caption style={caption}>6-digit code</label>
            <input
              aria-label="Verification code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              style={{ ...field, letterSpacing: 8, textAlign: "center", fontSize: 18 }}
            />
            <label data-caption style={caption}>New password</label>
            <input
              aria-label="New password"
              type={showPass ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ ...field, marginBottom: 6 }}
            />
            <div style={{ fontSize: 11.5, color: passwordOk ? C.ok[600] : C.n[600], marginBottom: 14 }}>
              {passwordOk ? "✓ Strong password" : "At least 8 characters with uppercase, lowercase, a number and a special character"}
            </div>
            <label data-caption style={caption}>Retype new password</label>
            <input
              aria-label="Retype new password"
              type={showPass ? "text" : "password"}
              autoComplete="new-password"
              value={retype}
              onChange={(e) => setRetype(e.target.value)}
              style={{ ...field, marginBottom: 6, borderColor: mismatch ? C.danger[400] : C.n[200] }}
            />
            {mismatch && <div style={{ fontSize: 11.5, color: C.danger[800], marginBottom: 6 }}>Passwords do not match</div>}
            <label style={{ fontSize: 12.5, color: C.n[700], display: "flex", alignItems: "center", gap: 8, margin: "6px 0 18px", cursor: "pointer" }}>
              <input type="checkbox" checked={showPass} onChange={(e) => setShowPass(e.target.checked)} style={{ accentColor: C.pri[400], margin: 0 }} />
              Show password
            </label>
            {error && <ErrorLine text={error} />}
            <button type="submit" disabled={loading || !canReset} aria-busy={loading} style={submit(loading || !canReset)}>
              {loading ? "Please wait…" : "Change password"}
            </button>
            <div style={{ fontSize: 12.5, color: C.n[600], marginTop: 14, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <button
                type="button"
                style={linkButton}
                onClick={() => {
                  setStep("identify");
                  setCode("");
                  setError("");
                }}
              >
                Use another account
              </button>
              {wait > 0 ? (
                <span>Resend code in {wait}s</span>
              ) : (
                <button type="button" style={linkButton} disabled={loading} onClick={() => sendCode()}>
                  Resend code
                </button>
              )}
            </div>
          </form>
        )}

        {step === "done" && (
          <p role="status" style={{ fontSize: 13, color: C.n[700], lineHeight: 1.55, margin: "0 0 4px" }}>
            {notice} Every device that was signed in has been signed out.
          </p>
        )}

        <div style={{ textAlign: "center", marginTop: 20, fontSize: 13 }}>
          <Link href="/login" style={{ color: C.pri[600], fontWeight: 600, textDecoration: "none" }}>
            {step === "done" ? "Sign in" : "Back to sign in"}
          </Link>
        </div>
      </main>
    </div>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <div
      role="alert"
      style={{ fontSize: 12.5, lineHeight: 1.45, color: C.danger[800], background: C.danger[50], border: `1px solid ${C.danger[100]}`, borderRadius: 10, padding: "10px 12px", marginBottom: 14 }}
    >
      {text}
    </div>
  );
}
