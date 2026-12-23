"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { C, font } from "@/theme";
import { btnDisabled, btnPrimary, btnSecondary, fieldLabel, inputMd } from "@/theme/styles";
import Icon from "@/components/common/Icon";
import { Loading, LoadError } from "@/components/common/ListState";
import { useMuqsit } from "@/context/MuqsitContext";
import { useCheckout, useInvalidatePayments, usePayment, usePaymentSummary } from "@/hooks/usePayments";
import { ApiError, type PaymentAnswer, type PaymentCheckoutInput, type PaymentSummary } from "@/lib/api";
import { isoToDdmmyyyy } from "@/lib/dateInput";
import { readTaka, takaProblem } from "@/lib/payment";

type Option = "sms" | "renew";

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

// The refusals the server words for a doctor. Anything else — a proxy's 502, a
// validator's list — is said here.
const WORDED = ["PAYMENT_NOT_CONFIGURED", "PAYMENT_GATEWAY", "NO_FEE_SET", "FREE_ACCOUNT"];

// Settings → Payment (owner, 11/12/2026 sheet): the SMS balance, Renew and Buy
// SMS, both paid online at the gateway. The price and what a payment adds are the
// server's: the amounts drawn here only show what it will work out, and what is
// sent is the number of months, or the taka.
export default function PaymentSettingsView({ onBack }: { onBack: () => void }) {
  const { isAssistantMode } = useMuqsit();
  const owner = !isAssistantMode;
  const summary = usePaymentSummary();
  const { data } = summary;

  return (
    <div style={{ fontFamily: font }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
        <button type="button" onClick={onBack} style={btnSecondary("sm")}><Icon name="arrowLeft" size={14} /> Back</button>
        <div style={{ fontSize: 16, fontWeight: 600 }}>Payment</div>
      </div>

      {owner && <PaymentReturn />}

      <Card>
        <div style={{ fontSize: 12, color: C.n[600] }}>SMS balance</div>
        {summary.error && (
          <LoadError compact title="Could not load your balance and subscription." onRetry={() => summary.refetch()} retrying={summary.isFetching} />
        )}
        {data && <div data-sms-wallet style={{ fontSize: 22, fontWeight: 600, color: C.n[900], fontVariantNumeric: "tabular-nums" }}>{data.smsBalance} SMS</div>}
        {!data && !summary.error && <Loading compact label="Loading balance…" />}
        <div style={{ fontSize: 12, color: C.n[600], marginTop: 4 }}>1 SMS = 0.50 taka (50 poisha). A Bangla SMS counts as more SMS than an English one.</div>
      </Card>

      {!owner ? (
        <Card>
          <div style={{ fontSize: 13, color: C.n[700] }}>Only the doctor can buy SMS or renew.</div>
        </Card>
      ) : (
        data && <Options summary={data} />
      )}
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 10, padding: "14px 16px", marginBottom: 12 }}>{children}</div>;
}

// EPS's own "Pay with EPS" strip, as the gateway gave it to its merchant
// (EPS-PGW_Footer_Merchant_Website, 23/12/2026): the image is theirs and is shown
// whole. Its white card is part of the image, so it reads the same at night.
function PayWithEps() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/payments/pay-with-eps.png"
      alt="Pay with EPS (Easy Payment System): Visa, Mastercard, American Express, bKash, Nagad, Rocket and others"
      width={1400}
      height={241}
      style={{ display: "block", width: "100%", maxWidth: 420, height: "auto", marginTop: 14 }}
    />
  );
}

function Options({ summary }: { summary: PaymentSummary }) {
  const free = summary.freeAccess;
  const [picked, setPicked] = useState<Option | null>(null);
  // Whoever comes here from the warning came to renew.
  const due = summary.subscription.state === "grace" || summary.subscription.state === "off";
  const option = picked ?? (due ? "renew" : null);
  return (
    <Card>
      <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 10 }}>Choose an option</div>
      <div role="group" aria-label="Payment options" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {(free ? (["sms"] as const) : (["renew", "sms"] as const)).map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={option === o}
            onClick={() => setPicked(o)}
            style={option === o ? btnPrimary("md") : btnSecondary("md")}
          >
            {o === "renew" ? "Renew" : "Buy SMS"}
          </button>
        ))}
      </div>
      {free && <div style={{ fontSize: 12.5, color: C.ok[800], marginTop: 10 }}>Your account is free: there is no subscription to renew.</div>}
      {option === "renew" && !free && <RenewForm summary={summary} />}
      {option === "sms" && <BuySmsForm smsPerTaka={summary.smsPerTaka} />}
      <PayWithEps />
    </Card>
  );
}

// Asks the server for a payment and sends the browser to the gateway's page.
function useGoToGateway() {
  const checkout = useCheckout();
  // Set before anything is awaited: a second press in the same moment is nothing.
  const busy = useRef(false);
  const [going, setGoing] = useState(false);
  const [problem, setProblem] = useState("");

  // Back from the gateway with the browser's own Back button: the page can come
  // back exactly as it was left, with its button still off.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) { busy.current = false; setGoing(false); }
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const pay = async (input: PaymentCheckoutInput) => {
    if (busy.current) return;
    busy.current = true;
    setGoing(true);
    setProblem("");
    try {
      const { redirectUrl } = await checkout.mutateAsync(input);
      if (!/^https?:\/\//i.test(redirectUrl ?? "")) throw new Error("no payment page in the answer");
      window.location.assign(redirectUrl); // stays "going": the page is being left
    } catch (e) {
      busy.current = false;
      setGoing(false);
      setProblem(e instanceof ApiError && e.code && WORDED.includes(e.code)
        ? e.message
        : "The payment page could not be opened. Nothing has been paid. Check your internet connection and try again.");
    }
  };
  return { pay, going, problem, setProblem };
}

function PayButton({ label, going }: { label: string; going: boolean }) {
  return (
    <div>
      <button type="submit" disabled={going} style={going ? { ...btnPrimary("md"), ...btnDisabled } : btnPrimary("md")}>
        {going ? "Opening the payment page…" : label}
      </button>
    </div>
  );
}

const formStyle = { marginTop: 12, display: "flex", flexDirection: "column", gap: 10, maxWidth: 420 } as const;
const calculated = { ...inputMd, background: C.n[100], fontVariantNumeric: "tabular-nums" } as const;

// Calm: nothing was taken, and the doctor can press again.
function Problem({ text }: { text: string }) {
  if (!text) return null;
  return <div role="alert" style={{ background: C.warn[50], border: `0.5px solid ${C.warn[100]}`, borderRadius: 8, padding: "8px 10px", fontSize: 12.5, color: C.warn[800] }}>{text}</div>;
}

function RenewForm({ summary }: { summary: PaymentSummary }) {
  const [months, setMonths] = useState(1);
  const { pay, going, problem } = useGoToGateway();
  const { endsOn } = summary.subscription;
  const fee = summary.monthlyFee;
  const submit = (e: FormEvent) => { e.preventDefault(); void pay({ kind: "renew", months }); };
  return (
    <form onSubmit={submit} style={formStyle}>
      <div data-subscription-ends style={{ fontSize: 13, color: C.n[900], fontVariantNumeric: "tabular-nums" }}>
        Your monthly subscription ends: <b>{endsOn ? isoToDdmmyyyy(endsOn) : "not set yet"}</b>
      </div>
      {fee === null ? (
        <div style={{ fontSize: 13, color: C.n[700] }}>Your monthly fee has not been set yet. Please contact the Muqsit admin.</div>
      ) : (
        <>
          <div>
            <label data-caption htmlFor="pay-months" style={fieldLabel}>Months to renew</label>
            <select id="pay-months" value={months} disabled={going} onChange={(e) => setMonths(Number(e.target.value))} style={inputMd}>
              {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label data-caption htmlFor="pay-amount" style={fieldLabel}>Amount you pay (taka)</label>
            <input id="pay-amount" readOnly value={String(fee * months)} style={calculated} />
          </div>
          <Problem text={problem} />
          <PayButton label="Pay now" going={going} />
        </>
      )}
    </form>
  );
}

function BuySmsForm({ smsPerTaka }: { smsPerTaka: number }) {
  const [amount, setAmount] = useState("");
  const { pay, going, problem, setProblem } = useGoToGateway();
  const wrong = takaProblem(amount);
  const taka = wrong ? null : readTaka(amount);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (wrong || taka === null) return setProblem(wrong ?? "");
    void pay({ kind: "sms", amount: taka });
  };
  return (
    <form onSubmit={submit} noValidate style={formStyle}>
      <div>
        <label data-caption htmlFor="pay-amount" style={fieldLabel}>Amount you pay (taka)</label>
        <input
          id="pay-amount" inputMode="numeric" autoComplete="off" required value={amount} readOnly={going}
          onChange={(e) => { setAmount(e.target.value); setProblem(""); }}
          style={inputMd}
        />
      </div>
      <div>
        <label data-caption htmlFor="pay-sms" style={fieldLabel}>Number of SMS</label>
        <input id="pay-sms" readOnly value={taka === null ? "" : String(taka * smsPerTaka)} style={calculated} />
      </div>
      <Problem text={problem} />
      <PayButton label="Buy now" going={going} />
    </form>
  );
}

// ── Back from the gateway (`?payment=<id>`) ─────────────────
// The address says only WHICH payment; what became of it is the server's answer.
// The query stays while the answer is still open, so a reload asks again, and is
// taken off once it is final.
const paymentInAddress = () =>
  typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("payment") || null;

function PaymentReturn() {
  const [id, setId] = useState(paymentInAddress);
  const unknown = id === "unknown";
  const payment = usePayment(unknown ? null : id);
  const invalidate = useInvalidatePayments();
  const status = payment.data?.status;
  const settled = unknown || status === "paid" || status === "failed" || status === "cancelled";

  useEffect(() => {
    if (settled && paymentInAddress()) window.history.replaceState(null, "", window.location.pathname);
  }, [settled]);
  // The balance and the end date read before the payment was applied are old.
  useEffect(() => {
    if (status === "paid") void invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  if (!id) return null;
  const ok = <button type="button" onClick={() => setId(null)} style={btnSecondary("sm")}>OK</button>;

  if (unknown) {
    return <Outcome tone="warn" title="We could not find this payment." action={ok}>If money was taken from you, please contact the Muqsit admin.</Outcome>;
  }
  if (payment.data && status === "paid") {
    return <Outcome tone="ok" title="Payment received." action={ok}>{whatWasAdded(payment.data)}</Outcome>;
  }
  if (payment.data && settled) {
    const { failReason } = payment.data;
    return (
      <Outcome tone="warn" title={status === "cancelled" ? "The payment was cancelled." : "The payment did not go through."} action={ok}>
        Nothing was taken by this app and nothing was added.{failReason ? ` Reason: ${failReason}` : ""}
      </Outcome>
    );
  }
  if (payment.data) {
    return (
      <Outcome
        tone="warn"
        title="We are still waiting for the payment gateway's answer."
        action={
          <button type="button" onClick={() => payment.refetch()} disabled={payment.isFetching} style={payment.isFetching ? { ...btnSecondary("sm"), ...btnDisabled } : btnSecondary("sm")}>
            {payment.isFetching ? "Checking…" : "Check again"}
          </button>
        }
      />
    );
  }
  return (
    <Card>
      {payment.error
        ? <LoadError compact title="Could not check your payment." onRetry={() => payment.refetch()} retrying={payment.isFetching} />
        : <Loading compact label="Checking your payment…" />}
    </Card>
  );
}

function whatWasAdded(p: PaymentAnswer): string {
  if (p.kind === "sms") return p.sms === null ? "" : `${p.sms} SMS added to your balance.`;
  return p.endsOn ? `Your monthly subscription now ends: ${isoToDdmmyyyy(p.endsOn)}` : "";
}

function Outcome({ tone, title, children, action }: { tone: "ok" | "warn"; title: string; children?: ReactNode; action: ReactNode }) {
  const c = C[tone];
  return (
    <div role="status" data-payment-outcome={tone} style={{ background: c[50], border: `0.5px solid ${c[100]}`, borderRadius: 10, padding: "12px 16px", marginBottom: 12, color: c[800], display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, fontVariantNumeric: "tabular-nums" }}>
      <div style={{ flex: "1 1 220px" }}>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</div>
        {children && <div style={{ fontSize: 12.5, marginTop: 2 }}>{children}</div>}
      </div>
      {action}
    </div>
  );
}
