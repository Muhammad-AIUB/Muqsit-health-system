"use client";

import { Fragment, useState } from "react";
import { useMuqsit } from "@/context/MuqsitContext";
import { suggestionDB } from "@/data/suggestions";
import ExpandableField from "@/components/common/ExpandableField";
import Lock from "@/components/common/Lock";
import InvestigationFindingsField from "@/components/investigation/InvestigationFindingsField";
import DrugHistoryField from "@/components/prescription/DrugHistoryField";
import DrugSafetyField from "@/components/prescription/DrugSafetyField";
import PreviousComplaintsField from "@/components/prescription/PreviousComplaintsField";
import PatientHistoryField from "@/components/prescription/PatientHistoryField";
import { PersonalNoteSection } from "@/components/prescription/PersonalNote";
import DrugAdviceBox from "@/components/prescription/DrugAdviceBox";
import { savedAdviceForDiagnosis } from "@/lib/rxDrugAdvice";
import { useActivityLog } from "@/hooks/useActivity";
import { usePreviousDiagnoses } from "@/hooks/usePreviousDiagnoses";
import { isInlineEditField } from "@/lib/inlineEditFields";
import { carryNotesOnEdit, noteFor, withNote } from "@/lib/finalDiagnosisNotes";
import { diagnosisKey } from "@/lib/rxDrugAdvice";
import { BANGLA_FIELDS } from "@/lib/banglaInput";

export default function LeftColumn() {
  const { currentPatientId, leftFields, allFieldValues, setShowInvPopup, setShowOePopup, invImages, canEditLabel, hiddenInvestigation, setHiddenInvestigation, hideDrugHistory, setHideDrugHistory, hideOnExamination, setHideOnExamination, savedDrugAdvice, finalDiagnosisNotes, setFinalDiagnosisNotes } = useMuqsit();
  const logActivity = useActivityLog();
  // "P.D" — offered inside the Final diagnosis popup only.
  const previousDiagnoses = usePreviousDiagnoses();
  // ⚕️ "Additional information" beside each Final diagnosis (physician,
  // 07/12/2026): kept in its own list, matched to the line by capitals and
  // spacing only (`lib/finalDiagnosisNotes.ts`) — never inside the diagnosis.
  const diagnosisNote = {
    get: (dx: string) => noteFor(finalDiagnosisNotes, dx),
    set: (dx: string, note: string) => setFinalDiagnosisNotes((prev) => withNote(prev, dx, note)),
    placeholder: "Additional information…",
  };
  // A past diagnosis ticked into today's list brings the note last written
  // beside it — only where this visit has none of its own for that line.
  const carryPreviousNotes = (picked: string[]) =>
    setFinalDiagnosisNotes((prev) =>
      picked.reduce((acc, dx) => {
        const note = previousDiagnoses.notes[diagnosisKey(dx)];
        return note && !noteFor(acc, dx) ? withNote(acc, dx, note) : acc;
      }, prev),
    );
  // ••• special advice per Final diagnosis (physician's sheet, 15/10/2026):
  // which diagnosis's box is open. The saved lines reach Advice through the
  // mirror in MuqsitContext, after the medicines' advice.
  const [adviceFor, setAdviceFor] = useState<string | null>(null);
  const diagnosisAdvice = {
    has: (dx: string) => !!savedAdviceForDiagnosis(dx, savedDrugAdvice),
    open: (dx: string) => setAdviceFor(dx.trim()),
  };

  return (
    <div>
      {leftFields.map((f) => {
        if (f.label === "Drug history") {
          return (
            // ⚕️ A read-only view since 2026-09-07 — it takes no setter and logs no
            // additions, because there is no longer any way to add one here: the
            // ℞ pad writes Current medications through the mirror. The Lock STAYS.
            // An assistant without `rx.drugHistory` could not reach this list
            // before and must not gain a patient's medications now.
            <Fragment key={f.label}>
              <Lock locked={!canEditLabel("Drug history")}>
                <DrugHistoryField items={f.items} hidden={hideDrugHistory} onHidden={setHideDrugHistory} />
              </Lock>
              {/* ⚕️ Directly after Drug history (physician's sheet, 31/10/2026).
                  Not behind the Lock: an allergy is never hidden from anyone
                  who can open the patient — the same key only gates its "+"
                  and "✎ Edit". Keyed by the patient, so nothing half-typed
                  or an Undo for one patient stays on the screen for the next. */}
              <DrugSafetyField key={currentPatientId ?? "none"} canEdit={canEditLabel("Drug history")} />
            </Fragment>
          );
        }
        if (f.label === "Previous complaints") {
          return <PreviousComplaintsField key={f.label} items={f.items} setItems={f.set} />;
        }
        if (f.label === "Investigation report findings" || f.label === "On examination") {
          const isInv = f.label === "Investigation report findings";
          const openFn = isInv ? () => setShowInvPopup(true) : () => setShowOePopup(true);
          return (
            <Lock key={f.label} locked={!canEditLabel(f.label)}>
              {/* ⚕️ ⊘ Hide: per line for Investigation (physician's decision,
                  2026-09-21); the whole section for On examination (sheet
                  28/10/2026, item 7 — "like the medication list"), which is
                  printed until ⊘ is pressed, as it always was. */}
              <InvestigationFindingsField
                label={f.label} items={f.items} invImages={invImages} onOpen={openFn}
                hidden={isInv ? hiddenInvestigation : undefined}
                onHidden={isInv ? setHiddenInvestigation : undefined}
                sectionHidden={isInv ? undefined : hideOnExamination}
                onSectionHidden={isInv ? undefined : setHideOnExamination}
              />
            </Lock>
          );
        }
        const isFinal = f.label === "Final diagnosis";
        const field = (
          <ExpandableField
            key={f.label}
            label={f.label}
            items={f.items}
            // A Final diagnosis line corrected in place keeps its note.
            setItems={isFinal ? (action) => {
              const next = typeof action === "function" ? action(f.items) : action;
              setFinalDiagnosisNotes((prev) => carryNotesOnEdit(f.items, next, prev));
              f.set(next);
            } : f.set}
            suggestions={suggestionDB[f.sugKey || f.label] || []}
            allFields={allFieldValues}
            checkboxOptions={f.label === "Associated illness" ? ["BA", "COPD", "Hypothyroidism", "CKD", "CLD"] : undefined}
            inlineEdit={isInlineEditField(f.label)}
            removable
            permKey={f.permKey}
            bangla={BANGLA_FIELDS.includes(f.label)}
            previousItems={isFinal ? previousDiagnoses.items : undefined}
            previousNotes={isFinal ? previousDiagnoses.notes : undefined}
            onPickPrevious={isFinal ? carryPreviousNotes : undefined}
            lineAdvice={isFinal ? diagnosisAdvice : undefined}
            lineNote={isFinal ? diagnosisNote : undefined}
            onAdd={(item) => logActivity(f.label, item)}
          />
        );
        // ⚕️ History: this visit's lines (above, as always) and the patient's
        // Disease / Surgical history under them, moved here from the
        // On-examination popup (physician's sheet 28/10/2026, item 7). Gated by
        // History's own key (`rx.history`).
        if (f.label === "History") {
          return <PatientHistoryField key={f.label} canEdit={canEditLabel("History")}>{field}</PatientHistoryField>;
        }
        return field;
      })}
      {/* ⚕️ Private to the signed-in user — not a clinical field, not printed
          with the prescription, and not gated by assistant keys: each user
          only ever reaches their own note (server/src/patient-notes). */}
      <PersonalNoteSection />
      {adviceFor !== null && <DrugAdviceBox diagnosis={adviceFor} onClose={() => setAdviceFor(null)} />}
    </div>
  );
}
