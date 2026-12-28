"use client";

import { printableOnExamination, type OeFinding } from "@/lib/onExaminationSummary";
import { patientHistory, printableHistory, type HxKind, type PatientHxEntry } from "@/lib/patientHistory";
import { patientsApi } from "@/lib/api";
import { useCallback, useMemo, useRef, useState } from "react";
import { C } from "@/theme";
import { confirmAction, tell } from "@/lib/dialogs";
import { btnDisabled, btnPrimary, btnSecondary, btnTonal } from "@/theme/styles";
import { useMuqsit, UNWRITABLE_PAD } from "@/context/MuqsitContext";
import { hidesMhsLogo } from "@/lib/practiceBrand";
import { useAuth } from "@/context/AuthContext";
import { buildPrescriptionHtml } from "@/lib/prescriptionDoc";
import { getKbdLang } from "@/lib/kbdLang";
import { rxForPrint } from "@/lib/rxLanguage";
import { followUpDate, followUpLine } from "@/lib/followUpDate";
import { sanitizeHtml } from "@/lib/safeHtml";
import { uploadImage } from "@/lib/api";
import { usePrescriptionLayout } from "@/hooks/usePrescriptionLayout";
import { useChamberLayout } from "@/hooks/useChambers";
import { useChamberId } from "@/lib/chamber";
import { effectiveLayout } from "@/lib/chamberLayout";
import { useActivityFeed, useActivityLog } from "@/hooks/useActivity";
import { usePatientChat } from "@/hooks/useChat";
import { useRxAlertInput } from "@/hooks/useRxAlertInput";
import { formatActivityTime } from "@/lib/activityFormat";
import { formatPc } from "@/lib/previousComplaints";
import { finalDiagnosisForPrint } from "@/lib/finalDiagnosisNotes";
import { isoToDdmmyyyy } from "@/lib/dateInput";
import { rxDrugHistoryEntries } from "@/lib/rxDrugHistory";
import { printableInvestigation } from "@/lib/investigationHidden";
import { sortFindingsByDate } from "@/lib/investigationOrder";
import { rxSnapshotKey } from "@/lib/rxSnapshot";
import { THUMB_UPLOAD } from "@/lib/imageThumbs";
import { linesForPrint } from "@/lib/drugSafety";
import { usePatientDrugSafety } from "@/hooks/usePatientDrugSafety";
import LeftColumn from "./LeftColumn";
import RightColumn from "./RightColumn";
import PatientGate from "./PatientGate";
import { inlineUploads } from "@/lib/inlineUploads";
import PatientChat from "./PatientChat";
import RxAlerts from "./RxAlerts";
import PrintSheetModal from "./PrintSheetModal";
import SaveNoticeLine from "./SaveNoticeLine";
import Icon from "@/components/common/Icon";
import { Loading } from "@/components/common/ListState";

// Only ever emit an href for an http(s) URL. A javascript:/data: payload (e.g. a
// stored-XSS attempt planted on the shared practice feed) yields undefined so
// the link is inert.
const safeUrl = (u?: string | null): string | undefined =>
  u && /^https?:\/\//i.test(u) ? u : undefined;

// Render the printable prescription HTML to a PNG File via an off-screen iframe
// (isolates the print stylesheet from the app). Returns null if it can't render.
async function capturePrescriptionImage(html: string): Promise<File | null> {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:1300px;border:0;opacity:0;pointer-events:none;";
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument;
    if (!doc) return null;
    doc.open(); doc.write(html); doc.close();
    await new Promise((r) => setTimeout(r, 350));            // let layout settle
    if (doc.fonts) { try { await doc.fonts.ready; } catch { /* ignore */ } }
    await Promise.all(Array.from(doc.images).map((img) =>    // wait for the logo
      img.complete ? null : new Promise((res) => { img.onload = img.onerror = () => res(null); })));
    await inlineUploads(doc);
    const sheet = (doc.querySelector(".sheet") as HTMLElement) ?? doc.body;
    const html2canvas = (await import("html2canvas")).default;
    const canvas = await html2canvas(sheet, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, windowWidth: 900, windowHeight: Math.max(1300, sheet.scrollHeight) });
    const blob: Blob | null = await new Promise((res) => canvas.toBlob((b) => res(b), "image/png", 0.95));
    if (!blob) return null;
    return new File([blob], `prescription-${Date.now()}.png`, { type: "image/png" });
  } finally {
    document.body.removeChild(iframe);
  }
}

export default function PrescriptionView({ mobile }: { mobile?: boolean }) {
  const m = useMuqsit();
  const { savePrescription, savedMsg } = m;
  const { user } = useAuth();
  const { data: doctorLayout } = usePrescriptionLayout();
  // The active chamber's own print settings, else the doctor's (OPD only —
  // this is the OPD editor; the IPD sheet is untouched).
  const chamberId = useChamberId();
  const { data: chamberLayout } = useChamberLayout(chamberId);
  const layout = effectiveLayout(doctorLayout, chamberId, chamberLayout);
  const logActivity = useActivityLog();
  // 3.docx: a patient must be chosen (via the mobile lookup) before anything can
  // be written or saved.
  const gateOpen = !!m.currentPatientId;
  // ⚕️ ONE Save & print at a time. Two clicks a fraction apart used to run the
  // whole flow twice and record the consultation as TWO `Prescription` rows —
  // measured at 120ms apart, two rows 321ms apart. A ref, not state: both
  // clicks of a real double-press land before React has re-rendered, so a
  // state check would let the second one through. The state beside it is only
  // so the button can say what is happening; doctors press twice when nothing
  // appears to have happened.
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  // The printable sheet, shown in-app (see PrintSheetModal). `open` without
  // `html` is the interval between the doctor's click and the visit being
  // saved — the frame is on screen from the click, so nothing about printing
  // depends on a pop-up allowance any more.
  // `afterSave`: the sheet was opened by "Save & print" and not by "Preview
  // PDF". Closing it then must not put the focus back on a button that saves
  // (PrintSheetModal says why).
  const [sheet, setSheet] = useState<{ open: boolean; html: string | null; afterSave: boolean }>({ open: false, html: null, afterSave: false });
  const closeSheet = useCallback(() => setSheet({ open: false, html: null, afterSave: false }), []);
  // Assistants need the "Save and print" grant to save a prescription.
  const canSave = m.can("rx.savePrint") && gateOpen;
  // "Save to complete later" parks an unfinished visit. Deliberately NOT permission-gated:
  // it saves exactly what the background auto-save already writes for whoever is
  // typing, so gating it would only lose their work. It needs a patient and
  // something to save, and says which one is missing rather than going quiet.
  const canSaveDraft = gateOpen && m.hasRxContent;
  const draftTitle = !gateOpen
    ? "Select a patient (enter a mobile number) first"
    : !m.hasRxContent
      ? "Add a medicine or some clinical detail before saving."
      : "Save this unfinished prescription and start the next patient";

  // ⚕️ H/O drug hypersensitivity and High-Alert Medication (31/10/2026): the
  // same query the section on screen reads, so the sheet prints what is shown.
  const drugSafety = usePatientDrugSafety();

  // ⚕️ The list's lines for the sheet about to be built — asked for again, so
  // an entry another device added is on the paper. A list that could not be
  // loaded at all is never printed as "none recorded": the doctor is asked,
  // and saying no stops here (nothing saved, nothing printed). An older copy,
  // when the new ask fails, is what the screen shows and is printed.
  const drugSafetyForPrint = async (): Promise<string[] | null> => {
    if (!m.currentPatientId) return [];
    return linesForPrint(
      () => drugSafety.refetch(),
      () => confirmAction({
        title: "This patient's drug hypersensitivity / high-alert list could not be loaded.",
        body: "The printed prescription will not show it. Check the connection and try again, or print without it.",
        confirmLabel: "Print without it",
        cancelLabel: "Go back",
        danger: true,
      }),
    );
  };

  // ⚕️ The patient's Disease / Surgical history for the sheet about to be built
  // (sidebar History block, sheet 28/10/2026 item 7) — read again, so an entry
  // another doctor added is on the paper, and laid on the screen too. When it
  // cannot be read: the copy on screen, if the record loaded; with no copy at
  // all it is never printed as "none" — the doctor is asked, and no stops here.
  const NO_HX: Record<HxKind, PatientHxEntry[]> = { disease: [], surgical: [] };
  const historyForPrint = async (): Promise<Record<HxKind, PatientHxEntry[]> | null> => {
    const pid = m.currentPatientId;
    if (!pid || m.hideHistory) return NO_HX;
    try {
      const p = await patientsApi.get(pid);
      const list = Array.isArray(p?.onExaminationSummary) ? (p.onExaminationSummary as OeFinding[]) : null;
      if (list) {
        if (m.patientIdRef.current === pid) m.setOnExaminationSummary(list);
        return patientHistory(list);
      }
    } catch { /* falls through to the copy on screen */ }
    if (m.recordStatus === "ready") return patientHistory(m.onExaminationSummary);
    const go = await confirmAction({
      title: "This patient's disease and surgical history could not be loaded.",
      body: "The printed prescription will not show it. Check the connection and try again, or print without it.",
      confirmLabel: "Print without it",
      cancelLabel: "Go back",
      danger: true,
    });
    return go ? NO_HX : null;
  };

  // Build the printable prescription HTML from the current editor state.
  const buildHtml = (safetyLines: string[], hx: Record<HxKind, PatientHxEntry[]>) => {
    const rxMirrored = new Set(rxDrugHistoryEntries(m.rxItems, isoToDdmmyyyy(m.ptDate)));
    const printableDrugHistory = m.drugHistory.filter((e) => !rxMirrored.has(e));
    // ⚕️ The follow-up prints as the DATE the doctor sees on the pad (visit date
    // + number, +1 shifts included), in Bangla when BAN is on; the plain
    // "1 month" text only when no date can be worked out.
    const fuDate = followUpDate(m.ptDate, m.followUpNum, m.followUpUnit, m.followUpShift);
    const fuMandatory = m.followUpMandatory ? (getKbdLang() === "bn" ? " (বাধ্যতামূলক)" : " (mandatory)") : "";
    const followUp = fuDate
      ? followUpLine(fuDate, getKbdLang()) + fuMandatory
      : m.followUpNum && Number(m.followUpNum) > 0
        ? `${m.followUpNum} ${m.followUpUnit}${Number(m.followUpNum) > 1 ? "s" : ""}${m.followUpMandatory ? " (mandatory)" : ""}`
        : "";

    return buildPrescriptionHtml({
      doctorName: user?.displayName?.trim() || user?.name || "Doctor",
      patient: {
        name: m.ptName, age: m.ptAge, gender: m.ptGender,
        address: m.ptAddress, weight: m.ptWeight, date: isoToDdmmyyyy(m.ptDate), phone: m.ptPhone,
      },
      clinical: [
        { label: "Chief complaints", items: m.chiefComplaints },
        { label: "Previous complaints", items: m.previousComplaints.map(formatPc) },
        // ⚕️ This visit's History lines, then the patient's Disease / Surgical
        // history (`Disease Hx: …`, as On examination printed them before
        // they moved here) — or nothing, when ⊘ Hide is pressed (sheet
        // 28/10/2026, item 7; off by default, so History prints as before).
        { label: "History", items: printableHistory(m.history, hx, m.hideHistory) },
        // ⚕️ `printableInvestigation` drops what never printed (attached-report
        // markers, report-pool staging rows) AND what the doctor marked ⊘ Hide
        // on this visit. The finding itself stays in the record and on screen —
        // only this document omits it. See lib/investigationHidden.ts.
        // ⚕️ Newest visit first, same order the sidebar shows (2026-09-21).
        // The reported sheet printed 29 findings in the order they had been
        // typed across a year of visits, which nobody can scan.
        { label: "Investigation findings", items: sortFindingsByDate(printableInvestigation(m.investigation, m.hiddenInvestigation)) },
        // ⚕️ The ℞ mirror is stripped back out of the printed document. Today's
        // medicines ARE the ℞ table below; listing them again under "Drug
        // history" would tell whoever reads the sheet that the patient was
        // already on them BEFORE this visit — a false statement on a legal
        // medical document. Matched on the exact stored entry, so a medication
        // the doctor typed into Drug history by hand on this same date, which is
        // a real prior medication, still prints.
        // ⚕️ ⊘ Hide on the Drug history row takes the WHOLE section off this
        // document (physician's decision, 2026-09-21). The entries themselves
        // are untouched — still in the patient's record, still on screen.
        { label: "Drug history", items: m.hideDrugHistory ? [] : printableDrugHistory },
        // ⚕️ ⊘ Hide on the On-examination row takes the whole section off this
        // document (sheet 28/10/2026); off by default, so it prints as before.
        { label: "On examination", items: printableOnExamination(m.onExamination, m.hideOnExamination) },
        { label: "Note", items: m.note },
        { label: "Plan", items: m.plan },
        { label: "Provisional diagnosis", items: m.provisionalDiagnosis },
        { label: "Associated illness", items: m.associatedIllness },
        // ⚕️ The doctor's additional information prints beside its diagnosis
        // exactly as typed — "DM — Uncontrolled" (physician, 07/12/2026). A
        // diagnosis with none prints as it always did; a note whose diagnosis
        // is no longer on the list is not printed.
        { label: "Final diagnosis", items: finalDiagnosisForPrint(m.finalDiagnosis, m.finalDiagnosisNotes) },
      ],
      drugSafety: safetyLines,
      // ⚕️ The ℞ lines exactly as the doctor entered them. Prescribing warnings
      // are deliberately NOT carried onto the sheet: they are a live aid while
      // writing, and the physician's decision (2026-08-17) is that the printed
      // and saved prescription shows what the doctor entered, not what the
      // system inferred. See lib/prescriptionDoc.ts.
      // ⚕️ BAN prints the dose / food / duration in Bangla (physician's
      // decision, 2026-11-23); EN prints them as entered. Only this document is
      // converted — the pad and the record stay as entered (`lib/rxLanguage.ts`,
      // the physician's table; text it does not cover is printed as written).
      rx: rxForPrint(m.rxItems, getKbdLang()),
      // ⚕️ Advice prints exactly as typed, in whichever language the doctor typed
      // it (physician, 24/11/2026: no machine translation).
      advice: m.advice,
      adviceTest: m.adviceTest,
      followUp,
      followUpLabel: fuDate ? "" : undefined,
      // OPD + "extra page" → append a masked privacy copy as a second page.
      extraPrivacyPage: layout?.rxType === "opd" && layout?.opdLayout === "extra",
      // Page size + margins from Prescription settings (falls back to A4).
      page: layout ? {
        unit: layout.unit,
        width: layout.totalWidth,
        height: layout.totalHeight,
        marginLeft: layout.leftMargin,
        marginRight: layout.rightMargin,
        headerHeight: layout.headerHeight,
        footerHeight: layout.footerHeight,
      } : undefined,
      // Body section from Prescription settings. Saved since the wizard was
      // built and read by nothing until 2026-09-12 — moving the separator
      // slider changed the settings preview and never the paper. A blank
      // `split` still prints the sheet's historic 0.7/1.7 columns.
      body: layout ? {
        split: layout.bodySplit,
        leftTopMargin: layout.bodyLeftTopMargin,
        rightTopMargin: layout.bodyRightTopMargin,
        bottomLine: layout.bodyBottomLine,
      } : undefined,
      // Header section from Prescription settings, printed at the top of the
      // printable area (physician's decision, 2026-10-07). Sanitised HERE: the
      // builder runs without a DOM and prints what it is given. Images are
      // allowed — a clinic logo — but only from a web address or an upload.
      header: layout ? {
        split: layout.headerSplit,
        align: layout.headerAlign,
        html: sanitizeHtml(layout.headerHtml, { images: true }),
        leftHtml: sanitizeHtml(layout.headerLeftHtml, { images: true }),
        rightHtml: sanitizeHtml(layout.headerRightHtml, { images: true }),
      } : undefined,
      // Footer section, the header's twin at the foot of the page (2026-10-07).
      footerHtml: layout ? sanitizeHtml(layout.footerHtml, { images: true }) : undefined,
      // The practice's own setting (admin Profile settings, 16/11/2026).
      hideMhsLogo: hidesMhsLogo(m.activeWorkstation),
    });
  };

  // Save, put the printable sheet on screen, record on the activity feed, then
  // snapshot that same sheet into the patient's "All prescriptions" gallery.
  // The sheet is the identical document "Preview PDF" opens — the doctor prints
  // it from the same modal toolbar; this route just persists the visit first.
  // The snapshot is best-effort: a capture/upload failure never undoes a
  // successful save.
  const handleSave = async () => {
    // A save is already running — this click is the second half of a
    // double-press. Do nothing at all: not a second window, not a second row.
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await runSave();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const runSave = async () => {
    // ⚕️ A line the ℞ pad cannot write: refused, in words, before the sheet opens.
    if (m.rxPadUnwritable > 0) {
      tell({ title: "The prescription was not saved.", body: UNWRITABLE_PAD });
      return;
    }
    // Put the sheet's frame on screen at once, in its "saving" state. Skipped
    // for an empty form (hasRxContent mirrors savePrescription's own empty
    // check), which refuses to save anyway, so the modal can't flash open and
    // shut for nothing.
    const showing = m.hasRxContent;
    // Asked BEFORE the save: a doctor who goes back has filed nothing.
    let safetyLines: string[] = [];
    let hx = NO_HX;
    if (showing) {
      const lines = await drugSafetyForPrint();
      if (lines === null) return;
      safetyLines = lines;
      const h = await historyForPrint();
      if (h === null) return;
      hx = h;
    }
    if (showing) setSheet({ open: true, html: null, afterSave: true });

    // The save runs before anything that could throw. Nothing about rendering
    // the sheet may stand between the doctor's click and the visit being
    // persisted: a failure there must cost them the printout, never the record.
    const ok = await savePrescription();
    if (!ok) {
      // Never leave a printable prescription on screen for a visit that did not
      // save — the doctor could hand the patient a document the record has no
      // copy of. `savePrescription` has already said why: a failure in a box,
      // an empty form on the line under the buttons.
      closeSheet();
      return;
    }

    // Built once and used for both the on-screen sheet and the gallery snapshot,
    // so the stored image is provably the document that was printed. The editor is
    // untouched by the save, so this is still exactly what the doctor saw.
    let html: string;
    try {
      html = buildHtml(safetyLines, hx);
    } catch {
      closeSheet();
      tell({ title: "Prescription saved, but the printable sheet could not be built.", body: "Open Preview PDF to print it." });
      logActivity("Prescription", `Prescription for ${m.ptName.trim() || "patient"}`, "saved");
      return;
    }

    // Only fill a frame that is still on screen: a doctor who pressed Close
    // while the save was in flight must not have the sheet reappear on them.
    setSheet((prev) => (prev.open ? { ...prev, html } : prev));

    logActivity("Prescription", `Prescription for ${m.ptName.trim() || "patient"}`, "saved");
    // Snapshot the sheet into the patient's gallery — but only when it is a
    // sheet that gallery does not already hold. The doctor may press Save &
    // print any number of times on a visit they changed nothing on; that must
    // not file the same paper again (physician's decision, 2026-08-23). The
    // check is on the HTML, and it happens BEFORE the capture, so an unchanged
    // re-save also costs no render, no upload and no orphaned file on disk.
    try {
      const key = await rxSnapshotKey(html);
      if (m.claimRxSnapshot(key)) {
        try {
          const file = await capturePrescriptionImage(html);
          if (!file) throw new Error("capture produced no image");
          const url = await uploadImage(file);
          // A small copy for the gallery grid, best-effort and AFTER the sheet
          // itself is safely uploaded: the full-resolution sheet is the record
          // and a thumbnail that fails must never cost it. A tile with no small
          // copy falls back to the full image, as every sheet filed before this.
          let thumbUrl: string | undefined;
          try { thumbUrl = await uploadImage(file, THUMB_UPLOAD); } catch { /* optional */ }
          m.saveRxSnapshot(url, key, thumbUrl);
        } catch (e) {
          // Give the fingerprint back — an unchanged re-save must still be able
          // to file this sheet, since this attempt never reached the gallery.
          m.releaseRxSnapshot();
          throw e;
        }
      }
    } catch { /* ignore — image snapshot is optional */ }
  };

  // ⚕️ "Save to complete later" clears the editor once the draft is stored, and
  // the draft holds only what the pad can write: a line it cannot is refused
  // here as Save & print refuses it — in a box the doctor has to read, not the
  // line under the buttons (fourth review, 18/10/2026). `saveDraftNow`
  // refuses too.
  const saveForLater = () => {
    if (m.rxPadUnwritable > 0) {
      tell({ title: "The visit was not saved for later.", body: UNWRITABLE_PAD });
      return;
    }
    void m.saveDraftNow();
  };

  const previewPdf = async () => {
    // ⚕️ Its Print prints too: a sheet that silently leaves out a line the pad
    // cannot write is refused like Save & print (review, 18/10/2026).
    if (m.rxPadUnwritable > 0) {
      tell({ title: "The prescription cannot be previewed yet.", body: UNWRITABLE_PAD.replace(/^Not saved: a/, "A") });
      return;
    }
    const safetyLines = await drugSafetyForPrint();
    if (safetyLines === null) return;
    const hx = await historyForPrint();
    if (hx === null) return;
    try {
      setSheet({ open: true, html: buildHtml(safetyLines, hx), afterSave: false });
    } catch {
      tell({ title: "The printable sheet could not be built.", body: "Nothing you have written is affected." });
    }
  };

  if (mobile) {
    return (
      <>
        <PatientGate open={gateOpen}>
          <div style={{ marginBottom: 10 }}><div style={{ fontSize: 12, fontWeight: 500, marginBottom: 8, paddingBottom: 4, borderBottom: `1px solid ${C.n[200]}`, color: C.n[800] }}>Clinical assessment</div><LeftColumn /></div>
          <div style={{ marginBottom: 10 }}><div style={{ fontSize: 12, fontWeight: 500, marginBottom: 8, paddingBottom: 4, borderBottom: `1px solid ${C.pri[400]}`, color: C.pri[600] }}>Prescription</div><RightColumn mobile /></div>
        </PatientGate>
        <button onClick={saveForLater} disabled={!canSaveDraft || saving} title={draftTitle} style={{ ...btnTonal("lg"), ...(canSaveDraft ? null : btnDisabled), width: "100%", marginBottom: 8 }}>Save to complete later</button>
        <button onClick={handleSave} disabled={!canSave || saving} title={canSave ? undefined : gateOpen ? "You don't have permission to save & print" : "Select a patient (enter a mobile number) first"} style={{ ...btnPrimary("lg"), ...(canSave ? null : btnDisabled), width: "100%" }}>{saving ? "Saving…" : "Save & print"}</button>
        <SaveNoticeLine notice={savedMsg} gap={6} />
        {gateOpen && <><ReportsSection /><PatientChat /></>}
        {sheet.open && <PrintSheetModal html={sheet.html} afterSave={sheet.afterSave} onClose={closeSheet} />}
      </>
    );
  }

  return (
    <>
      <PatientGate open={gateOpen}>
        <div className="rxEditorGrid" style={{ display: "grid", gridTemplateColumns: "0.6fr 0.5px 1.4fr", gap: 0 }}>
          <div style={{ paddingRight: 12, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 500, marginBottom: 10, paddingBottom: 6, borderBottom: `1px solid ${C.n[200]}`, color: C.n[800] }}>Clinical assessment</div><LeftColumn /></div>
          <div className="rxEditorDivider" style={{ background: C.n[200] }} />
          <div style={{ paddingLeft: 16, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 500, marginBottom: 10, paddingBottom: 6, borderBottom: `1px solid ${C.pri[400]}`, color: C.pri[600] }}>Prescription</div><RightColumn /></div>
        </div>
        <style>{`
          /* Tablet & below: stack the two editor columns — the desktop grid gets
             too cramped (left column ~220px) at ~768px. Phones already use the
             mobile single-column layout via the mobile prop. */
          @media (max-width: 860px) {
            .rxEditorGrid { grid-template-columns: 1fr !important; }
            .rxEditorGrid > .rxEditorDivider { display: none; }
            .rxEditorGrid > div { padding-left: 0 !important; padding-right: 0 !important; }
          }
        `}</style>
      </PatientGate>
      {/* Wraps: "Save to complete later" is a long label, and this row also
          serves tablets (≥768px) where three buttons on one line get cramped. */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18, paddingTop: 14, borderTop: `0.5px solid ${C.n[200]}` }}>
        <button onClick={saveForLater} disabled={!canSaveDraft || saving} title={draftTitle} style={{ ...btnTonal("lg"), ...(canSaveDraft ? null : btnDisabled) }}>Save to complete later</button>
        <button onClick={handleSave} disabled={!canSave || saving} title={canSave ? undefined : gateOpen ? "You don't have permission to save & print" : "Select a patient (enter a mobile number) first"} style={{ ...btnPrimary("lg"), ...(canSave ? null : btnDisabled), flex: 1 }}>{saving ? "Saving…" : "Save & print prescription"}</button>
        <button onClick={() => void previewPdf()} style={btnSecondary("lg")}>Preview PDF</button>
      </div>
      <SaveNoticeLine notice={savedMsg} />
      {gateOpen && <><ReportsSection /><PatientChat /></>}
      {sheet.open && <PrintSheetModal html={sheet.html} afterSave={sheet.afterSave} onClose={closeSheet} />}
    </>
  );
}

// ── Notifications, Chats & Reports ──────────────────────────
// One live feed merging the activity log (who added/saved what, with the detail)
// and the team chat, newest first. Polled, so it stays current without refresh.
function ReportsSection() {
  // Only the loaded patient's activity — this section renders only when a
  // patient is selected, so currentPatientId is always set here.
  const { currentPatientId } = useMuqsit();
  const { data: feed = [], isLoading } = useActivityFeed(currentPatientId);
  const { data: chat = [] } = usePatientChat(currentPatientId);

  // Live prescribing alerts, derived from what is in the editor right now.
  // Not persisted and not part of the feed sort: they sit above it, because
  // advice about the prescription being written must not scroll away under
  // chat messages.
  //
  // Only the INPUT is assembled here; the matching runs inside <RxAlerts>, so
  // its error boundary covers the computation too (see RxAlerts.tsx). The
  // assembly is shared with the ℞ pad's per-line bubbles so the two surfaces
  // can never disagree about what was checked.
  const alertInput = useRxAlertInput();

  const items = useMemo(() => {
    const acts = feed.map((a) => ({
      id: a.id, createdAt: a.createdAt, kind: "activity" as const,
      name: a.actorName, action: a.action, section: a.section, detail: a.detail, imageUrl: a.imageUrl,
    }));
    const msgs = chat.map((c) => ({
      id: `chat-${c.id}`, createdAt: c.createdAt, kind: "chat" as const,
      name: c.authorName, body: c.body, attachmentUrl: c.attachmentUrl,
    }));
    return [...acts, ...msgs].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [feed, chat]);

  return (
    <div style={{ marginTop: 22, paddingTop: 16, borderTop: `0.5px solid ${C.n[200]}` }}>
      <div style={{ fontSize: 13, fontWeight: 500, color: C.n[800], textAlign: "center", marginBottom: 12 }}>Notifications, Chats &amp; Reports</div>

      <RxAlerts input={alertInput} />

      <div style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 10, maxHeight: 300, overflowY: "auto" }}>
        {isLoading && items.length === 0 ? (
          <Loading compact />
        ) : items.length === 0 ? (
          <div style={{ padding: "16px", fontSize: 12, color: C.n[500], textAlign: "center" }}>Nothing yet — adds, saves &amp; chat messages will show here with name, date &amp; time.</div>
        ) : (
          items.map((it, idx) => (
            <div key={it.id} style={{ display: "flex", gap: 10, padding: "9px 14px", borderTop: idx === 0 ? "none" : `0.5px solid ${C.n[100]}` }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: it.kind === "chat" ? C.info[400] : it.action === "saved" ? C.ok[400] : C.warn[800], flexShrink: 0, marginTop: 6 }} />
              <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: C.n[800], lineHeight: 1.55 }}>
                <span style={{ color: C.n[500] }}>{formatActivityTime(it.createdAt)}: </span>
                <b style={{ color: C.n[900] }}>{it.name}</b>{" "}
                {it.kind === "chat" ? (
                  <>: message : <span style={{ fontStyle: "italic", color: C.n[700] }}>“{it.body || "(attachment)"}”</span>
                    {safeUrl(it.attachmentUrl) && <> <a href={safeUrl(it.attachmentUrl)} target="_blank" rel="noreferrer" style={{ color: C.info[800], textDecoration: "none", fontWeight: 500 }} aria-label="Open attachment"><Icon name="paperclip" size={13} style={{ verticalAlign: "-2px" }} /></a></>}
                  </>
                ) : (
                  <>{it.action === "saved" ? "saved" : "added"} {it.section}: <span style={{ fontWeight: 600 }}>{it.detail}</span>
                    {safeUrl(it.imageUrl) && <> <a href={safeUrl(it.imageUrl)} target="_blank" rel="noreferrer" style={{ color: C.info[800], textDecoration: "none", fontWeight: 500 }}><Icon name="paperclip" size={13} style={{ verticalAlign: "-2px", marginRight: 3 }} />View image</a></>}
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
