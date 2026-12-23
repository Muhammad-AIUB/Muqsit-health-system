"use client";

import { useState } from "react";
import { C, font } from "@/theme";
import { btnDisabled, btnPrimary, btnSecondary, shadowCard } from "@/theme/styles";
import Icon from "@/components/common/Icon";
import { useAuth } from "@/context/AuthContext";
import type { SubscriptionNotice } from "@/hooks/usePayments";
import { isoToDdmmyyyy } from "@/lib/dateInput";
import { useDialog } from "@/lib/useDialog";
import { WorkstationIndicator } from "./WorkstationSwitcher";

// The monthly subscription has ended (owner, 23/12/2026: a warning every day, and
// after 5 days unpaid the account is turned off). The words are the owner's
// contract; the dates and the days left are the server's.

const OFF_TITLE = "This account is turned off";
const offText = (endsOn: string | null) =>
  `The monthly subscription ${endsOn ? `ended on ${isoToDdmmyyyy(endsOn)}` : "has ended"}. Renew it to use the account again. Nothing has been deleted.`;

/** The line on every screen, under the header. Without `onRenew`: no button (Payment is already open). */
export function SubscriptionBanner({ notice, assistant, onRenew }: {
  notice: SubscriptionNotice;
  assistant: boolean;
  onRenew?: () => void;
}) {
  const { state, endsOn, graceDaysLeft: days } = notice;
  const ended = `Your monthly subscription ${endsOn ? `ended on ${isoToDdmmyyyy(endsOn)}` : "has ended"}.`;
  const words = state === "off"
    ? `${OFF_TITLE}. ${offText(endsOn)}`
    : `${ended} ${assistant ? "Please tell the doctor." : `Pay within ${days} day${days === 1 ? "" : "s"} or this account will be turned off.`}`;
  return (
    <div role="status" data-subscription={state} style={{ flexShrink: 0, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, rowGap: 6, padding: "8px 20px", background: C.warn[50], borderBottom: `1px solid ${C.warn[100]}`, color: C.warn[800], fontSize: 12.5, fontFamily: font, fontVariantNumeric: "tabular-nums" }}>
      <span style={{ flex: "1 1 220px" }}>{words}</span>
      {!assistant && onRenew && <button type="button" onClick={onRenew} style={btnSecondary("sm")}>Renew</button>}
    </div>
  );
}

// In place of the app while the account is off. A dialog, last in the page, so a
// popup left open in the hidden app underneath no longer answers the keyboard.
// Escape does nothing: there is nothing to go back to. A user with more than one
// practice can go to another (the pill), whose drawer then has the keyboard.
export function SubscriptionOffScreen({ endsOn, assistant, onRenew, hasFocus }: {
  endsOn: string | null;
  assistant: boolean;
  onRenew: () => void;
  /** false while the workstation drawer is open over it. */
  hasFocus: boolean;
}) {
  const { logout } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const dialog = useDialog(hasFocus, () => {});
  return (
    <div className="screen-fill" style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: 16, boxSizing: "border-box", fontFamily: font }}>
      <div
        role="dialog" aria-modal="true" aria-label={OFF_TITLE} {...dialog}
        style={{ width: "min(480px, 100%)", boxSizing: "border-box", textAlign: "center", background: C.n[0], border: `1px solid ${C.n[200]}`, borderRadius: 12, boxShadow: shadowCard, padding: "28px 24px" }}
      >
        <div aria-hidden style={{ display: "flex", justifyContent: "center", color: C.n[600], marginBottom: 12 }}><Icon name="lock" size={28} /></div>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: C.n[900] }}>{OFF_TITLE}</h1>
        <p style={{ margin: "10px 0 0", fontSize: 13.5, lineHeight: 1.6, color: C.n[700], fontVariantNumeric: "tabular-nums" }}>{offText(endsOn)}</p>
        {assistant && <p style={{ margin: "8px 0 0", fontSize: 13.5, fontWeight: 600, color: C.n[900] }}>Please ask the doctor to renew.</p>}
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", flexWrap: "wrap", gap: 10, marginTop: 20 }}>
          {!assistant && <button type="button" onClick={onRenew} style={btnPrimary("md")}>Renew</button>}
          <WorkstationIndicator />
          <button
            type="button"
            disabled={leaving}
            onClick={() => { setLeaving(true); void logout(); }}
            style={leaving ? { ...btnSecondary("md"), ...btnDisabled } : btnSecondary("md")}
          >
            {leaving ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>
    </div>
  );
}
