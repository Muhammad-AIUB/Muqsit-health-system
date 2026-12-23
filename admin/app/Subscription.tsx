"use client";

import { useRef, useState, type CSSProperties } from "react";
import { adminApi, ApiError, type DoctorSettings, type Registration } from "@/lib/api";
import { isoToDdmmyyyy, parseDateInput } from "@/lib/dateInput";
import { dhakaToday } from "@/lib/statistics";
import {
  endDateQuestion, endedWord, feeChoices, feePatch, feeQuestion, FEE_PROBLEM, OTHER, readFee,
  type SubscriptionQuestion,
} from "@/lib/subscription";
import { Dialog } from "./Dialog";

// The monthly subscription of one account (owner's sheet, 11/12/2026): the dropdown
// that took the place of the "Free" tick, and the day the subscription ends. The
// account list and the account's Profile settings draw these same two controls.
// Every change asks first; what is shown afterwards is what the SERVER answered
// (`onSettings`), and a change that failed leaves the old choice and says why.

interface Props { reg: Registration; onSettings: (s: DoctorSettings) => void }
type Patch = Partial<DoctorSettings>;

const C = { border: "#E3E6EA", danger: "#E24B4A", dangerDark: "#A32D2D", warnDark: "#854F0B", n600: "#565A5F", n900: "#202124", white: "#fff" };
const small: CSSProperties = { padding: "4px 8px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.white, color: C.n900, fontSize: 12, fontWeight: 500, fontFamily: "inherit", cursor: "pointer", whiteSpace: "nowrap" };
const field: CSSProperties = { width: "100%", padding: "10px 12px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 14, fontFamily: "inherit", outline: "none", boxSizing: "border-box" };

function useAskAndSave({ reg, onSettings }: Props) {
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<{ question: SubscriptionQuestion; patch: Patch } | null>(null);
  const [failed, setFailed] = useState("");

  const save = async (patch: Patch) => {
    setBusy(true);
    try {
      onSettings(await adminApi.updateSettings(reg.id, patch));
    } catch (e) {
      setFailed(e instanceof ApiError ? e.message : "The change was not made. Check your internet connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const dialogs = (back: () => void) => (
    <>
      {asked && (
        <Dialog
          {...asked.question}
          onAnswer={(ok) => {
            setAsked(null);
            back();
            if (ok) void save(asked.patch);
          }}
        />
      )}
      {failed && <Dialog title="That did not work" body={failed} onAnswer={() => { setFailed(""); back(); }} />}
    </>
  );

  return { busy, ask: (question: SubscriptionQuestion, patch: Patch) => setAsked({ question, patch }), dialogs };
}

// One box in the page's Dialog. A value that cannot be read says so under the box
// and stays as typed; nothing is asked or sent until it is right.
function TypeDialog({ title, body, label, hint, initial, read, onValue, onCancel, extra }: {
  title: string; body: string; label: string; hint: string; initial: string;
  /** The problem, or null once the value was taken. */
  read: (typed: string) => string | null;
  onValue: (typed: string) => void;
  onCancel: () => void;
  extra?: { label: string; onClick: () => void };
}) {
  const [text, setText] = useState(initial);
  const [problem, setProblem] = useState("");
  return (
    <Dialog
      title={title}
      body={body}
      confirm="Continue"
      onAnswer={(ok) => {
        if (!ok) { onCancel(); return; }
        const wrong = read(text);
        if (wrong) setProblem(wrong); else onValue(text);
      }}
    >
      <label style={{ display: "block", fontSize: 12, color: C.n600, marginTop: 14 }}>
        {label}
        <input
          autoFocus
          inputMode="numeric"
          autoComplete="off"
          value={text}
          placeholder={hint}
          aria-invalid={!!problem}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => { setText(e.target.value); setProblem(""); }}
          style={{ ...field, marginTop: 5, borderColor: problem ? C.danger : C.border }}
        />
      </label>
      {problem && <div role="alert" style={{ fontSize: 12, color: C.dangerDark, marginTop: 4 }}>{problem}</div>}
      {extra && <button type="button" onClick={extra.onClick} style={{ ...small, marginTop: 10 }}>{extra.label}</button>}
    </Dialog>
  );
}

export function FeeSelect({ reg, onSettings }: Props) {
  const { busy, ask, dialogs } = useAskAndSave({ reg, onSettings });
  const [typing, setTyping] = useState(false);
  const select = useRef<HTMLSelectElement>(null);
  const back = () => select.current?.focus();
  const { value, options } = feeChoices(reg);

  const choose = (fee: number | "free") => ask(feeQuestion(reg.name, reg, fee, dhakaToday()), feePatch(fee));

  return (
    <>
      {/* The value is always the saved one: a choice changes nothing here until the server has answered. */}
      <select
        ref={select}
        value={value}
        disabled={busy}
        aria-label={`Monthly subscription for ${reg.name}`}
        title="Monthly subscription (taka)"
        onChange={(e) => {
          const v = e.target.value;
          if (v === OTHER) setTyping(true);
          else choose(v === "free" ? "free" : Number(v));
        }}
        style={{ ...small, cursor: busy ? "wait" : "pointer" }}
      >
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {typing && (
        <TypeDialog
          title={`${reg.name}'s monthly subscription`}
          body="How much does this doctor pay for one month?"
          label="Amount in taka"
          hint="750"
          initial=""
          read={(t) => (readFee(t).ok ? null : FEE_PROBLEM)}
          onValue={(t) => {
            const r = readFee(t);
            setTyping(false);
            if (r.ok) choose(r.value);
          }}
          onCancel={() => { setTyping(false); back(); }}
        />
      )}
      {dialogs(back)}
    </>
  );
}

/** The end date and its Edit. `readOnly` (the Trash list) shows the date alone. */
export function EndDate({ reg, onSettings, readOnly }: Props & { readOnly?: boolean }) {
  const { busy, ask, dialogs } = useAskAndSave({ reg, onSettings });
  const [typing, setTyping] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const back = () => edit.current?.focus();
  const endsOn = reg.subscriptionEndsOn;
  const word = !reg.freeAccess && endsOn ? endedWord(endsOn, dhakaToday()) : null;

  const choose = (next: string | null) => {
    setTyping(false);
    ask(endDateQuestion(reg.name, reg, next, dhakaToday()), { subscriptionEndsOn: next });
  };

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
      <span style={word ? { color: C.warnDark, fontWeight: 600 } : undefined}>
        {reg.freeAccess ? "Free" : endsOn ? isoToDdmmyyyy(endsOn) : "—"}
        {/* Under the date, not after it: beside it the list's four actions no longer fit at 1280px. */}
        {word && <span style={{ display: "block", fontSize: 12 }}>{word}</span>}
      </span>
      {!readOnly && (
        <button ref={edit} type="button" disabled={busy} onClick={() => setTyping(true)} aria-label={`Edit the subscription end date for ${reg.name}`} style={{ ...small, cursor: busy ? "wait" : "pointer" }}>
          Edit
        </button>
      )}
      {typing && (
        <TypeDialog
          title={`When does ${reg.name}'s subscription end?`}
          body="The last day that is paid for. Type 310127 or 31/01/2027."
          label="Subscription ends"
          hint="dd/mm/yyyy"
          initial={endsOn ? isoToDdmmyyyy(endsOn) : ""}
          read={(t) => (parseDateInput(t).ok ? null : "Not a valid date. Type DDMMYY (310127) or DD/MM/YYYY.")}
          onValue={(t) => {
            const r = parseDateInput(t);
            if (r.ok) choose(r.iso);
          }}
          onCancel={() => { setTyping(false); back(); }}
          extra={endsOn ? { label: "Clear date", onClick: () => choose(null) } : undefined}
        />
      )}
      {dialogs(back)}
    </span>
  );
}
