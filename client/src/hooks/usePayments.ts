"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { onSubscriptionOff, paymentsApi, type PaymentCheckoutInput, type PaymentSummary } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useMuqsit } from "@/context/MuqsitContext";

const PAYMENTS_KEY = ["payments"] as const;
const summaryKey = (practiceId: string | null) => [...PAYMENTS_KEY, "summary", practiceId] as const;

const MINUTE = 60_000;
// The app stays open for days: the warning has to come on the day, and a doctor
// (or an assistant) waiting at the "turned off" screen gets back in by themselves.
const nextLook = (q: Query<PaymentSummary>) =>
  q.state.status === "error" || q.state.data?.subscription?.state === "off" ? MINUTE : 30 * MINUTE;

/** Whose summary it is: the practice the request goes out for (X-Workstation). */
function usePracticeId(): string | null {
  const { user } = useAuth();
  const { activeWorkstationId } = useMuqsit();
  return activeWorkstationId ?? user?.id ?? null;
}

// The practice's fee, subscription and SMS balance. Asked whatever the browser
// says about being online, so a failure is said rather than read as an empty wallet.
export function usePaymentSummary() {
  const practiceId = usePracticeId();
  return useQuery<PaymentSummary>({
    queryKey: summaryKey(practiceId),
    queryFn: () => paymentsApi.summary(),
    networkMode: "always",
    refetchInterval: nextLook,
    refetchOnWindowFocus: true,
  });
}

/** One payment, read when the gateway has sent the doctor back. */
export function usePayment(id: string | null) {
  return useQuery({
    queryKey: [...PAYMENTS_KEY, "one", id],
    queryFn: () => paymentsApi.get(id as string),
    enabled: id !== null,
    networkMode: "always",
  });
}

// Never retried by itself: each one is a payment of its own at the gateway.
export function useCheckout() {
  return useMutation({
    mutationFn: (input: PaymentCheckoutInput) => paymentsApi.checkout(input),
    retry: false,
    networkMode: "always",
  });
}

// After a send the balance has moved; after a payment, the balance or the end date.
export function useInvalidatePayments() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: [...PAYMENTS_KEY, "summary"] });
}

export interface SubscriptionNotice {
  state: "grace" | "off";
  /** yyyy-mm-dd; null when a request was refused and the date is not here (yet). */
  endsOn: string | null;
  graceDaysLeft: number;
}

/**
 * What every screen has to be told about the practice's subscription, or null.
 *
 * Two things say "off": the summary, and a 402 SUBSCRIPTION_OFF on any request.
 * A 402 stands until a summary asked AFTER it has answered. Nothing is said while
 * the first summary is on its way or when it failed — that proves nothing — nor
 * before the practice is chosen (an assistant's own account is not the practice).
 * Called once, by the shell (`Muqsit.tsx`).
 */
export function useSubscriptionNotice(): SubscriptionNotice | null {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { activeWorkstationId } = useMuqsit();
  const practiceId = usePracticeId();
  const summary = usePaymentSummary();
  // Read, so this renders again on every answer, also one that says the same.
  const { data, dataUpdatedAt } = summary;

  const answers = (id: string | null) => qc.getQueryState(summaryKey(id))?.dataUpdateCount ?? 0;
  const [refused, setRefused] = useState<{ practiceId: string | null; answers: number } | null>(null);
  const refusedRef = useRef<typeof refused>(null);
  const userId = user?.id ?? null;
  useEffect(() => onSubscriptionOff((sentFor) => {
    const id = sentFor ?? userId;
    const now = answers(id);
    // A screen's requests are refused in a burst: the summary is asked once.
    if (refusedRef.current?.practiceId === id && refusedRef.current.answers === now) return;
    refusedRef.current = { practiceId: id, answers: now };
    setRefused(refusedRef.current);
    void qc.invalidateQueries({ queryKey: summaryKey(id) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [qc, userId]);

  // On again without a reload (renewed on another device, or by the admin): what
  // was refused meanwhile is asked for again.
  const state = data?.subscription?.state;
  const last = useRef<{ practiceId: string | null; state?: string }>({ practiceId: null });
  useEffect(() => {
    const before = last.current;
    last.current = { practiceId, state };
    if (before.practiceId === practiceId && before.state === "off" && state && state !== "off") {
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== PAYMENTS_KEY[0] });
    }
  }, [practiceId, state, qc]);

  if (!activeWorkstationId) return null;
  const sub = data?.subscription;
  const isRefused = refused !== null && refused.practiceId === practiceId && refused.answers === answers(practiceId);
  if (isRefused || (dataUpdatedAt > 0 && state === "off")) return { state: "off", endsOn: sub?.endsOn ?? null, graceDaysLeft: 0 };
  if (sub && state === "grace") return { state: "grace", endsOn: sub.endsOn, graceDaysLeft: sub.graceDaysLeft };
  return null;
}
