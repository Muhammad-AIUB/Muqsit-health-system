import { Suspense } from "react";
import type { Metadata } from "next";
import ForgotPasswordPage from "@/components/layout/ForgotPasswordPage";
import { RedirectIfAuthed } from "@/components/auth/guards";

export const metadata: Metadata = { title: "Reset password — Muqsit Health System" };

export default function ForgotPassword() {
  return (
    <Suspense>
      <RedirectIfAuthed>
        <ForgotPasswordPage />
      </RedirectIfAuthed>
    </Suspense>
  );
}
