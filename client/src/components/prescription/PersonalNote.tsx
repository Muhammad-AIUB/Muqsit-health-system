"use client";

// ⚕️ "My Personal Note for This Patient" (physician's request, 2026-09-24).
//
//  • The signed-in user's own. The server keys it by the authenticated user, never the workstation doctor, so an assistant, the
//    practice owner or a supervising doctor each write only their OWN — see
//    server/src/patient-notes. Another user reads it only when both have ticked
//    sharing for this patient (physician, 30/12/2026). It is never written to the activity feed,
//    never mirrored to another device and never part of the prescription.
//  • Dated entries, oldest first, each headed "Name / date / 24-hour time" in
//    8pt, never bold; "Hide my Identity" heads an entry "Anonymous:" and
//    highlights it. A note written before entries is kept and shown in place.
//  • Name / age / sex / address / mobile are filled from the patient's details
//    the first time, then kept exactly as they were at that first save.
//  • Edit starts new writing, "✎ Change" corrects one's own, Save (not
//    optimistic — the text stays if the save fails) and Print, which prints
//    this note alone.
//  • The box is opened FOR a patient and is that patient's until it is closed,
//    whatever the editor behind it moves on to (2026-10-12).

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { C, font, PAPER } from "@/theme";
import { effectVar } from "@/theme/palette";
import { btnPrimary, btnSecondary, dialogTitle, scrim, btnDisabled, shadowDialog, btnClose } from "@/theme/styles";
import { useMuqsit } from "@/context/MuqsitContext";
import { useAuth } from "@/context/AuthContext";
import { ApiError, patientNotesApi, type PatientNoteBlock, type PatientNoteInfo, type PatientNotesBundle } from "@/lib/api";
import { newId } from "@/lib/newId";
import { isBlankHtml, sanitizeHtml, wholeMarks } from "@/lib/safeHtml";
import { hasSensitive, sensitiveCss, stripSensitive } from "@/lib/sensitive";
import RichTextEditor, { HIGHLIGHT } from "@/components/common/RichTextEditor";
import Icon from "@/components/common/Icon";
import { noteStamp } from "@/lib/stamp";
import { useDialog } from "@/lib/useDialog";

const INFO_ROWS: { key: keyof PatientNoteInfo; label: string }[] = [
  { key: "name", label: "Patient Name" },
  { key: "age", label: "Age" },
  { key: "sex", label: "Sex" },
  { key: "address", label: "Address" },
  { key: "mobile", label: "Mobile Number" },
];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// "Hide my Identity": the writing is highlighted wherever it is shown or
// printed, in both screen modes (it is paper).
const ANONYMOUS_MARK = HIGHLIGHT;

export interface PrintedEntry { head: string; html: string; anonymous: boolean }

/** `Dr. Name / 30 Dec 2026 / 16:27`, or `Anonymous:`. */
const headOf = (b: Pick<PatientNoteBlock, "anonymous" | "authorName" | "writtenAt">) =>
  b.anonymous ? "Anonymous:" : [b.authorName, noteStamp(b.writtenAt)].filter(Boolean).join(" / ");

/** The printable page: this note alone, nothing else from the editor.
 *  Sensitive runs print only when `sensitive` is true — the doctor's choice at
 *  Print. Leaving them out is the default, so a caller that forgets to ask
 *  never puts them on paper. An entry left with nothing prints no head. */
export function personalNoteHtml(info: PatientNoteInfo, note: string | PrintedEntry[], printedOn: string, opts: { sensitive?: boolean } = {}): string {
  const clean = (html: string) => (opts.sensitive ? sanitizeHtml(html) : stripSensitive(html));
  const body = typeof note === "string"
    ? clean(note)
    : note
      .map((e) => ({ ...e, html: clean(e.html) }))
      .filter((e) => !isBlankHtml(e.html))
      .map((e) => `<div class="entry${e.anonymous ? " anon" : ""}"><div class="stamp">${esc(e.head)}</div><div>${e.html}</div></div>`)
      .join("");
  const rows = INFO_ROWS.map((r) => `<tr><th>${esc(r.label)}</th><td>${esc(info[r.key] ?? "") || "—"}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Personal note</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: Arial, "Nirmala UI", "Noto Sans Bengali", sans-serif; color: #1a1a1a; font-size: 13px; }
  h1 { font-size: 17px; margin: 0 0 4px; }
  .sub { color: #666; font-size: 11px; margin-bottom: 12px; }
  table { border-collapse: collapse; margin-bottom: 14px; }
  th { text-align: left; font-weight: 600; padding: 3px 14px 3px 0; color: #444; vertical-align: top; }
  td { padding: 3px 0; }
  .label { font-weight: 600; margin-bottom: 6px; }
  .note { line-height: 1.5; overflow-wrap: anywhere; }
  .entry { margin-bottom: 10px; }
  .stamp { font-size: 8pt; font-weight: 400; color: #444; }
  .anon { background: ${ANONYMOUS_MARK}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${sensitiveCss(".note", { inert: true })}
</style></head><body>
<h1>My Personal Note for This Patient</h1>
<div class="sub">Personal note · printed ${esc(printedOn)}</div>
<table>${rows}</table>
<div class="label">Note</div>
<div class="note">${body}</div>
</body></html>`;
}

function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) { frame.remove(); return; }
  doc.open(); doc.write(html); doc.close();
  setTimeout(() => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 1000);
  }, 150);
}

const noteKey = (userId: string | undefined, doctorId: string | undefined, patientId: string) =>
  ["patient-note", userId ?? "", doctorId ?? "", patientId];

/** Whose note is open, and the details the header showed when it was opened. */
interface OpenNote { patientId: string; details: PatientNoteInfo }

export function PersonalNoteSection() {
  const { currentPatientId, ptName, ptAge, ptGender, ptAddress, ptPhone } = useMuqsit();
  // ⚕️ The note is opened FOR a patient, and it is that patient's until it is
  // closed. It used to be handed `currentPatientId` on every render, and that
  // can change under an open note: another device picks the next patient from
  // the search box (device mirroring), or a patient chosen from the OPD queue
  // finishes loading after the note was opened. The box then held one
  // patient's typed words over the other's details — and Save wrote them into
  // the other's note; a print question asked about one note printed the other
  // (fourth review, 2026-10-12; e2e/tests/personal-note.spec.ts runs it with
  // two browsers).
  //
  // What this does NOT cover: the editor being CLEARED, or left for another
  // tab, from the other device. `PatientGate` and the tab router redraw the
  // editor then, and this section with it — the note closes, and words typed
  // and not saved are lost, as they always were (FUNCTIONAL-AUDIT.md).
  const [openFor, setOpenFor] = useState<OpenNote | null>(null);
  const { user } = useAuth();
  const qc = useQueryClient();
  const { activeWorkstation } = useMuqsit();
  // The same query the open note reads, so the tick and the note never disagree.
  const bundleKey = noteKey(user?.id, activeWorkstation?.doctorId, currentPatientId ?? "");
  const bundleQ = useQuery({ queryKey: bundleKey, queryFn: () => patientNotesApi.bundle(currentPatientId!), enabled: !!currentPatientId, staleTime: 0 });
  const [shareError, setShareError] = useState("");
  const share = useMutation({
    mutationFn: ({ patientId, shared }: { patientId: string; shared: boolean }) => patientNotesApi.setSharing(patientId, shared),
    onSuccess: (r, v) => {
      setShareError("");
      qc.setQueryData<PatientNotesBundle>(noteKey(user?.id, activeWorkstation?.doctorId, v.patientId), (old) => (old ? { ...old, shared: r.shared } : old));
      qc.invalidateQueries({ queryKey: noteKey(user?.id, activeWorkstation?.doctorId, v.patientId) });
    },
    onError: () => setShareError("Not changed. Is the connection up?"),
  });
  const open = () => {
    // Not while a note is open. This button stays in the page behind the note:
    // a mouse cannot reach it and Tab does not leave the note, but a screen
    // reader or a voice command can press it — and pressed with another
    // patient in the editor, it would hand the open box, typed words and all,
    // to that patient.
    if (!currentPatientId || openFor) return;
    setOpenFor({
      patientId: currentPatientId,
      details: { name: ptName.trim(), age: ptAge.trim(), sex: ptGender.trim(), address: ptAddress.trim(), mobile: ptPhone.trim() },
    });
  };
  return (
    <div style={{ marginTop: 18, paddingTop: 12, borderTop: `0.5px dashed ${C.n[300]}` }}>
      <button
        type="button"
        onClick={open}
        disabled={!currentPatientId}
        title={currentPatientId ? (bundleQ.data?.shared ? "Shared with doctors who also share" : "Only you can see this note") : "Load a saved patient to write a personal note"}
        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "8px 10px", borderRadius: 8, border: `0.5px solid ${C.pri[400]}`, background: C.pri[50], color: C.pri[800], fontSize: 13.5, fontWeight: 600, fontFamily: font, cursor: currentPatientId ? "pointer" : "not-allowed", opacity: currentPatientId ? 1 : 0.55, textAlign: "left" }}
      >
        <Icon name="lock" size={16} />
        <span style={{ flex: 1 }}>My Personal Note for This Patient</span>
      </button>
      {currentPatientId && (
        <label style={{ display: "flex", alignItems: "flex-start", gap: 8, marginTop: 8, fontSize: 12, color: C.n[700], fontFamily: font, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={bundleQ.data?.shared === true}
            disabled={!bundleQ.isSuccess || share.isPending}
            onChange={(e) => share.mutate({ patientId: currentPatientId, shared: e.target.checked })}
            style={{ marginTop: 2 }}
          />
          <span>Make my personal note available for all doctor for this patient.
            <span style={{ display: "block", fontSize: 11, color: C.n[500], marginTop: 2 }}>You see another doctor’s note only when both of you have ticked this.</span>
          </span>
        </label>
      )}
      {shareError && <div role="alert" style={{ fontSize: 12, color: C.danger[800], marginTop: 4 }}>{shareError}</div>}
      {openFor && <PersonalNoteBox {...openFor} onClose={() => setOpenFor(null)} />}
    </div>
  );
}

function PersonalNoteBox({ patientId, details, onClose }: OpenNote & { onClose: () => void }) {
  const { activeWorkstation } = useMuqsit();
  const { user } = useAuth();
  const qc = useQueryClient();
  // Keyed by the signed-in user too, so switching account never serves another
  // person's note from cache.
  const key = noteKey(user?.id, activeWorkstation?.doctorId, patientId);
  const q = useQuery({ queryKey: key, queryFn: () => patientNotesApi.bundle(patientId), staleTime: 0 });

  const saved = q.data?.note ?? null;
  const info = saved?.patientInfo ?? details;
  const stored = q.data?.blocks ?? [];
  const myName = user?.displayName || user?.name || "";

  // ⚕️ Each piece of writing has ONE text: what has been typed since it was
  // loaded or last saved, and until something is, the stored text. The box
  // shows it, Save sends it and Print prints it — nothing reads anything else,
  // and no copy of the loaded text is kept.
  const [typed, setTypedState] = useState<Record<string, string>>({});
  const typedNow = useRef(typed); // the same, for a save that comes back later
  const setTyped = (id: string, html: string | null) => {
    const next = { ...typedNow.current };
    if (html === null) delete next[id]; else next[id] = html;
    typedNow.current = next;
    setTypedState(next);
  };
  // New writing not yet on the server. Its id is made here, so a save sent
  // again after a lost answer is the same entry, not a second one.
  const [drafts, setDrafts] = useState<{ id: string; anonymous: boolean; startedAt: string }[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  // Ids a save has carried out of this box. The server may hold such an entry,
  // and it fixes "Hide my Identity" when the entry is made.
  const sent = useRef(new Set<string>());

  const rows: PatientNoteBlock[] = [
    ...stored,
    ...drafts
      .filter((d) => !stored.some((b) => b.id === d.id))
      .map((d) => ({ id: d.id, mine: true, earlier: false, anonymous: d.anonymous, authorName: myName, writtenAt: d.startedAt, html: "" })),
  ];
  const textOf = (b: PatientNoteBlock) => typed[b.id] ?? b.html;
  const onServer = (id: string) => stored.some((b) => b.id === id);
  const shown = rows.filter((b) => b.id === openId || !isBlankHtml(textOf(b)));
  // Emptying stored text is a change, and so is emptying words that were SENT
  // (the server may hold them); new writing that holds nothing is not.
  const pending = rows.filter((b) => typed[b.id] !== undefined && (onServer(b.id) || sent.current.has(b.id) || !isBlankHtml(typed[b.id])));
  const dirty = pending.length > 0;

  const [error, setError] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [askPrint, setAskPrint] = useState(false);

  const startDraft = (anonymous: boolean) => {
    const id = newId();
    setDrafts((d) => [...d, { id, anonymous, startedAt: new Date().toISOString() }]);
    setOpenId(id);
  };
  const openDraft = drafts.find((d) => d.id === openId && !onServer(d.id));
  // "Hide my Identity" is for what is written from here on: words already typed
  // keep the head they were typed under.
  // ⚕️ A draft already sent is not turned over either, emptied or not (a lost
  // answer, a save still on its way): what follows is a NEW entry.
  const hideIdentity = (anonymous: boolean) => {
    if (!openDraft) return;
    if (sent.current.has(openDraft.id) || !isBlankHtml(typed[openDraft.id] ?? "")) startDraft(anonymous);
    else setDrafts((d) => d.map((x) => (x.id === openDraft.id ? { ...x, anonymous } : x)));
  };

  // Nothing of the user's own yet: the box opens straight into writing, once.
  const started = useRef(false);
  const loaded = q.isSuccess;
  const noneOfMine = loaded && !stored.some((b) => b.mine);
  useEffect(() => {
    if (!loaded || started.current) return;
    started.current = true;
    if (noneOfMine) startDraft(false);
  }, [loaded, noneOfMine]);

  const printable = (): PrintedEntry[] => shown.map((b) => ({ head: headOf(b), html: textOf(b), anonymous: b.anonymous }));
  // A note with sensitive text asks how to print it; any other prints at once.
  const onPrint = () => {
    if (shown.some((b) => hasSensitive(textOf(b)))) { setAskPrint(true); return; }
    printHtml(personalNoteHtml(info, printable(), today));
  };
  const printAs = (sensitive: boolean) => {
    setAskPrint(false);
    printHtml(personalNoteHtml(info, printable(), today, { sensitive }));
  };

  const keep = (change: (b: PatientNotesBundle) => PatientNotesBundle) =>
    qc.setQueryData<PatientNotesBundle>(key, (old) => change(old ?? { note: null, shared: false, blocks: [] }));

  const save = useMutation({
    // One at a time, in the order written, so the server stamps them in it.
    mutationFn: async (work: { block: PatientNoteBlock; html: string }[]) => {
      for (const { block, html } of work) {
        if (block.earlier) {
          const note = await patientNotesApi.save(patientId, { html, patientInfo: details });
          keep((b) => ({ ...b, note, blocks: b.blocks.map((x) => (x.id === block.id ? { ...x, html: note.html, writtenAt: note.updatedAt } : x)) }));
        } else {
          const entry = await patientNotesApi.saveEntry(patientId, block.id, { html, anonymous: block.anonymous, patientInfo: details });
          keep((b) => ({ ...b, blocks: b.blocks.some((x) => x.id === entry.id) ? b.blocks.map((x) => (x.id === entry.id ? entry : x)) : [...b.blocks, entry] }));
          setDrafts((d) => d.filter((x) => x.id !== block.id));
        }
        // ⚕️ Only what was SENT has been saved. The box stays open for writing
        // while the request is on its way, and whatever was typed in that time
        // is still unsaved.
        if (typedNow.current[block.id] === html) setTyped(block.id, null);
      }
    },
    onSuccess: () => {
      setError("");
      if (Object.values(typedNow.current).some((html) => !isBlankHtml(html))) return;
      // Nothing is left unsaved: new writing that holds nothing goes, and so
      // does the line that asked about unsaved changes.
      if (Object.keys(typedNow.current).length === 0) { setOpenId(null); setDrafts([]); }
      setConfirmClose(false);
    },
    onError: (e) => setError(e instanceof ApiError ? `Note NOT saved: ${e.message}` : "Note NOT saved. Is the connection up?"),
  });
  const onSave = () => {
    // Every id is spoken for at the press, also one still waiting its turn: its
    // words and its head are already fixed.
    for (const b of pending) sent.current.add(b.id);
    save.mutate(pending.map((block) => ({ block, html: textOf(block) })));
  };

  const requestClose = () => {
    if (dirty && !confirmClose) { setConfirmClose(true); return; }
    onClose();
  };
  // Two popups, one inside the other, and the hook gives each the keyboard
  // while it is the one on top: the "how should it be printed?" question owns
  // Escape and Tab while it is up, then the note has them back.
  const dialog = useDialog(true, requestClose);
  const printQuestion = useDialog(askPrint, () => setAskPrint(false));

  const today = (() => { const d = new Date(); return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`; })();
  const btn = (primary: boolean, disabled = false) => ({
    ...(primary ? btnPrimary("md") : btnSecondary("md")), fontWeight: 600,
    ...(disabled ? btnDisabled : null),
  });

  // ⚕️ ONE box, as the physician drew it: every piece under its own head, and
  // the piece being written inside the same frame, under the editor's toolbar.
  const headLine = (b: PatientNoteBlock) => (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
      <span data-note-stamp style={{ fontSize: "8pt", fontWeight: 400, color: PAPER.muted, ...(b.anonymous ? { color: PAPER.color, background: ANONYMOUS_MARK } : null) }}>{headOf(b)}</span>
      {b.mine && b.id !== openId && (
        <button type="button" onClick={() => setOpenId(b.id)} style={{ marginLeft: "auto", border: "none", background: "none", color: PAPER.muted, cursor: "pointer", padding: 0, fontSize: 11.5, fontFamily: font }}>✎ Change</button>
      )}
    </div>
  );
  // Paper in both modes, as the editor is (theme PAPER).
  const paper = { padding: "8px 14px", background: PAPER.background, color: PAPER.color };
  const written = (b: PatientNoteBlock) => (
    <div key={b.id} data-anonymous={b.anonymous ? "" : undefined} style={paper}>
      {headLine(b)}
      <div
        className="pn-view"
        style={{ fontSize: 13.5, background: b.anonymous ? ANONYMOUS_MARK : undefined, lineHeight: 1.5, overflowWrap: "anywhere" }}
        dangerouslySetInnerHTML={{ __html: b.mine ? sanitizeHtml(textOf(b)) : stripSensitive(textOf(b)) }}
      />
    </div>
  );
  const noteBox = () => {
    const at = shown.findIndex((b) => b.id === openId);
    const open = shown[at];
    if (!open) {
      return <div data-note-box style={{ border: `0.5px solid ${C.n[200]}`, borderRadius: 10, overflow: "hidden" }}>{shown.map(written)}</div>;
    }
    return (
      <div data-note-box>
        <RichTextEditor
          key={open.id}
          value={textOf(open)}
          // The editor reports its text every time the focus leaves it, typed
          // in or not. The same text is not a change. (`wholeMarks`: a note
          // stored with a link inside a mark is reported without it.)
          onChange={(html) => {
            const text = typedNow.current[open.id] ?? open.html;
            if (html === text || html === wholeMarks(text)) return;
            setTyped(open.id, html);
            setConfirmClose(false);
          }}
          minHeight={open.id === openDraft?.id ? 160 : 100}
          placeholder="Write your personal note…"
          allowImages={false}
          highlight
          sensitive
          surface={open.anonymous ? ANONYMOUS_MARK : PAPER.background}
          above={<>{shown.slice(0, at).map(written)}<div data-anonymous={open.anonymous ? "" : undefined} style={{ ...paper, paddingBottom: 0 }}>{headLine(open)}</div></>}
          below={<>{shown.slice(at + 1).map(written)}</>}
          toolbarExtra={openDraft?.id === open.id ? (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, color: C.n[800], cursor: "pointer", padding: "0 6px" }}>
              <input type="checkbox" checked={open.anonymous} onChange={(e) => hideIdentity(e.target.checked)} />
              Hide my Identity
            </label>
          ) : undefined}
        />
      </div>
    );
  };

  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}
      style={{ position: "fixed", inset: 0, background: scrim, zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
    >
      <div role="dialog" aria-modal="true" aria-label="My Personal Note for This Patient" {...dialog} style={{ position: "relative", width: "min(720px, 100%)", maxHeight: "100%", display: "flex", flexDirection: "column", background: C.n[0], borderRadius: 12, boxShadow: shadowDialog, fontFamily: font }}>
        <style>{sensitiveCss(".pn-view", { inert: true })}</style>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 18px", borderBottom: `0.5px solid ${C.n[200]}` }}>
          <div style={{ flex: 1 }}>
            <div style={{ ...dialogTitle }}>My Personal Note for This Patient</div>
            <div style={{ fontSize: 11.5, color: C.n[600], marginTop: 2 }}><Icon name="lock" size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />{q.data?.shared ? "Shared — doctors who also share can read this, except sensitive information." : "Private — only you can see this note."} It is not part of the prescription.</div>
          </div>
          <button type="button" onClick={requestClose} aria-label="Close" style={btnClose}>×</button>
        </div>

        <div style={{ padding: "12px 18px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 12 }}>
          {q.isLoading && <div style={{ fontSize: 12.5, color: C.n[500] }}>Loading your note…</div>}
          {q.isError && (
            <div role="alert" style={{ fontSize: 12.5, color: C.danger[800], background: C.danger[50], borderRadius: 8, padding: "8px 11px" }}>
              Your note could not be loaded. <button type="button" onClick={() => q.refetch()} style={{ border: "none", background: "none", color: C.danger[800], textDecoration: "underline", cursor: "pointer", padding: 0, fontFamily: font }}>Try again</button>
            </div>
          )}
          {q.isSuccess && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "5px 16px", fontSize: 13, background: C.n[50], border: `0.5px solid ${C.n[200]}`, borderRadius: 8, padding: "10px 12px" }}>
                {INFO_ROWS.map((r) => (
                  <div key={r.key} style={{ display: "contents" }}>
                    <div style={{ color: C.n[600], fontWeight: 500 }}>{r.label}</div>
                    <div style={{ color: C.n[900], overflowWrap: "anywhere" }}>{info[r.key] || "—"}</div>
                  </div>
                ))}
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: C.n[600], textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>Note</div>
                {shown.length === 0 && <div style={{ fontSize: 13, color: C.n[500], padding: "10px 0" }}>No note yet. Press Edit to write one.</div>}
                {shown.length > 0 && noteBox()}
              </div>
            </>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 18px", borderTop: `0.5px solid ${C.n[200]}`, flexWrap: "wrap" }}>
          {/* The message keeps room only when there is one. Empty, it used to
              hold 160px all the same, and on a phone that left Edit alone at the
              right of one line with Save and Print at the left of the next. Now
              the three stand together at the right, under the message if any. */}
          <div style={{ flex: error || confirmClose ? "1 1 240px" : "1 1 0", minWidth: 0, fontSize: 12, color: error || confirmClose ? C.danger[800] : C.n[500] }}>
            {error || (confirmClose ? (
              <span>Unsaved changes. <button type="button" onClick={onClose} style={{ border: "none", background: "none", color: C.danger[800], textDecoration: "underline", cursor: "pointer", padding: 0, fontSize: 12, fontFamily: font }}>Discard them</button> or Save.</span>
            ) : "")}
          </div>
          <button type="button" onClick={() => startDraft(false)} disabled={!!openDraft || !q.isSuccess} style={{ ...btn(false, !!openDraft || !q.isSuccess), marginLeft: "auto" }}>Edit</button>
          <button type="button" onClick={onSave} disabled={!dirty || save.isPending} style={btn(true, !dirty || save.isPending)}>
            {save.isPending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            onClick={onPrint}
            disabled={!q.isSuccess}
            title="Print this personal note only"
            style={btn(false, !q.isSuccess)}
          >
            <Icon name="printer" size={15} /> Print
          </button>
        </div>

        {askPrint && (
          <div
            onMouseDown={(e) => { if (e.target === e.currentTarget) setAskPrint(false); }}
            style={{ position: "absolute", inset: 0, zIndex: 3, background: effectVar("veil-surface"), borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
          >
            <div role="dialog" aria-modal="true" aria-label="Print the note" {...printQuestion} style={{ width: "min(380px, 100%)", background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 10, boxShadow: shadowDialog, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.n[900] }}>This note has sensitive information</div>
              <div style={{ fontSize: 12.5, color: C.n[600] }}>How should it be printed?</div>
              <button type="button" onClick={() => printAs(true)} style={{ ...btn(false), justifyContent: "flex-start" }}><Icon name="lock" size={14} /> Print with sensitive information</button>
              <button type="button" onClick={() => printAs(false)} style={{ ...btn(true), textAlign: "left" }}>Print without sensitive information</button>
              <button type="button" onClick={() => setAskPrint(false)} style={{ border: "none", background: "none", color: C.n[600], fontSize: 12.5, cursor: "pointer", fontFamily: font, alignSelf: "flex-end" }}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
