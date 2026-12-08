"use client";

import AddCircleButton from "@/components/common/AddCircleButton";
import { useEffect, useId, useLayoutEffect, useState, useRef, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { C } from "@/theme";
import { btnPrimary, btnSecondary, scrim, shadowDialog, btnClose, dialogTitle, tabInk, tabOn } from "@/theme/styles";
import { useFieldRecents } from "@/hooks/useFieldRecents";
import { useDoctorPhrases } from "@/hooks/useDoctorPhrases";
import type { PhraseSource } from "@/lib/api";
import { BANGLA_ATTR } from "@/lib/banglaInput";
import { useMuqsit } from "@/context/MuqsitContext";
import { useDialog } from "@/lib/useDialog";
import { diagnosisKey } from "@/lib/rxDrugAdvice";
import Icon from "@/components/common/Icon";

interface ExpandableFieldProps {
  label: string;
  items: string[];
  setItems: Dispatch<SetStateAction<string[]>>;
  suggestions?: string[];
  allFields?: Record<string, string[]>;
  // Fixed quick-pick checkboxes shown under the input (e.g. Associated illness).
  checkboxOptions?: string[];
  // Called for each newly committed item (used for the activity feed).
  onAdd?: (item: string) => void;
  // Optional inline text box after each item (keyed by item text). When
  // provided, every bullet gets an editable box beside it.
  itemNotes?: Record<string, string>;
  onItemNote?: (item: string, note: string) => void;
  notePlaceholder?: string;
  // Opt-in (see lib/inlineEditFields): "✎ Edit" opens a box on every entry in
  // place instead of the popup, and Enter in any of them finishes the edit.
  inlineEdit?: boolean;
  // Opt-in (Final diagnosis): the "P.D" panel beside the popup — this patient's
  // diagnoses from past visits, ticked to carry them into today's list.
  previousItems?: string[];
  // Opt-in: offer the phrases THIS doctor has written on this surface before,
  // ranked above the profile recents and the static list. Server-backed and
  // doctor-scoped (`hooks/useDoctorPhrases`). Learned only from prescriptions
  // that were saved and printed, and counted by DISTINCT PATIENTS — so what
  // rises to the top is routine practice, not one memorable visit.
  learnedSource?: PhraseSource;
  // ⚕️ The assistant permission key that gates this field, when the LABEL is not
  // enough to identify it. Gating is normally by label (`canEditLabel`), but two
  // screens can spell one label the same way and mean different things: "Plan"
  // is both the OPD sidebar list (gated by `rx.note`) and the IPD clinical
  // sheet's own list (deliberately not gated by any assistant key). Whoever owns
  // the ambiguity says so here; everyone else keeps the label lookup.
  permKey?: string;
  // Opt-in: in BAN mode this field's boxes type Bangla (lib/banglaInput.ts).
  // Off by default so a new caller never picks it up by accident.
  bangla?: boolean;
  // Opt-in: the popup gets two tabs, "Investigations" (the usual box and
  // suggestions) and "Investigations group" (physician's request, 2026-09-24).
  // Advised tests only. The groups themselves are still to come from the
  // physician, so that tab holds no content yet, and nothing is made up there.
  investigationTabs?: boolean;
  // Opt-in picker rendered under the suggestions (Advised tests' "Select from
  // Directories"). It stages into the same Added list, so Done/Cancel apply.
  renderDirectory?: (selected: string[], toggle: (item: string) => void) => ReactNode;
  // Opt-in content of the "Investigations group" tab. `apply` stages several
  // items at once (a group's tests) into the same Added list.
  renderGroups?: (selected: string[], apply: (add: string[], remove: string[]) => void) => ReactNode;
  // Opt-in (OPD clinical sidebar, 2026-09-25): a line can be taken off by
  // itself, with an Undo bar to put it back where it was. Since the
  // physician's sheet of 15/10/2026 ("cross delete koro … accidental delete hoa
  // jabe") the ✕ is shown only inside ✎ Edit, beside each box of a field
  // corrected in place; a line being READ carries no ✕. A popup field takes a
  // line off from its chip in the popup, as it always has.
  removable?: boolean;
  // Opt-in (Final diagnosis only, physician's sheet of 15/10/2026): ••• left of
  // each line opens the Special advice box for it, green once advice is saved —
  // the same ••• the ℞ pad has beside a medicine.
  lineAdvice?: { has: (item: string) => boolean; open: (item: string) => void };
  // Opt-in (Final diagnosis only, physician 07/12/2026): a dashed "Additional
  // information…" box on the right of each line, as Previous complaints has. The
  // text belongs to the diagnosis and is kept beside it, never inside it
  // (`lib/finalDiagnosisNotes.ts`). Not drawn while ✎ Edit has the line open.
  lineNote?: { get: (item: string) => string; set: (item: string, note: string) => void; placeholder: string };
  // What the patient's past visits wrote beside each past diagnosis, by
  // `diagnosisKey`: shown in the Previous diagnosis panel. `onPickPrevious` is
  // told on Done which past diagnoses were TICKED in that panel (never one
  // typed by hand that happens to match), so its note can come with it.
  previousNotes?: Record<string, string>;
  onPickPrevious?: (picked: string[]) => void;
  // ⚕️ Told ONLY when the doctor corrects lines in place with ✎ Edit beside
  // the field: same lines, same order, some text changed. The popup's Done,
  // its ✕, a line's ✕ and Undo never call it — a change there is not a
  // correction of one line, and something keyed to a line (the Final
  // diagnosis note) must not follow it by position (independent review,
  // 08/12/2026).
  onCorrect?: (before: string[], after: string[]) => void;
}

// A layout effect warns when rendered on the server (Next pre-renders "use
// client" components too); there the plain effect stands in, as in
// HealthTrendsChart. In the browser it is the layout effect.
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * ✎ Edit's boxes re-aligned to the list as it is NOW. `base` is the list the
 * boxes were opened on, `lines` what they hold and `ids` the box each is (the
 * row's React key, so the INPUT — and the caret in it — moves with its line);
 * each line of `items` takes the box that was opened on the same text (first
 * unused, so a repeated line keeps its order), else a new box of its own text.
 * A box whose line is gone is dropped — its correction is never applied to
 * another line.
 */
export function alignEdit(
  base: readonly string[],
  lines: readonly string[],
  ids: readonly string[],
  items: readonly string[],
  freshId: () => string,
): { lines: string[]; ids: string[] } {
  const taken = new Set<number>();
  const out = { lines: [] as string[], ids: [] as string[] };
  for (const it of items) {
    const j = base.findIndex((b, k) => !taken.has(k) && b === it);
    if (j >= 0) taken.add(j);
    out.lines.push(j >= 0 ? lines[j] ?? it : it);
    out.ids.push(j >= 0 && ids[j] !== undefined ? ids[j] : freshId());
  }
  return out;
}

// How many places the app's STATIC suggestions may take. The doctor's own lines
// (learned phrases and recents) are not counted against it and never cut.
export const STATIC_SHOWN = 10;

export default function ExpandableField({ label, items, setItems, suggestions, allFields, checkboxOptions, onAdd, itemNotes, onItemNote, notePlaceholder, inlineEdit, previousItems, permKey, learnedSource, bangla, investigationTabs, renderDirectory, renderGroups, removable, lineAdvice, lineNote, previousNotes, onPickPrevious, onCorrect }: ExpandableFieldProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"items" | "groups">("items");
  const [inputVal, setInputVal] = useState("");
  // Inline edit (inlineEdit only): every line is open at once, staged here
  // until Enter. `editFocus` is the box that takes the caret when it opens.
  const [editOpen, setEditOpen] = useState(false);
  const [editLines, setEditLines] = useState<string[]>([]);
  // The BOX's id, not a place: a box that arrives later at that place must not
  // take the caret from the one being typed in.
  const [editFocus, setEditFocus] = useState("");
  // Staged items: edits live here until the user presses Done.
  const [draft, setDraft] = useState<string[]>([]);
  // The popup's ADDED chips carry their × only while this is on (physician's
  // sheet, 31/10/2026: a cross always on show is an accidental delete). Off at
  // every opening.
  const [chipEdit, setChipEdit] = useState(false);
  // ⚕️ While ✎ Edit is on, every typed line is a text box (as on the page, 31/10/2026
  // follow-up, physician 24/11/2026). `chipSnap` is the staged list as it was when the
  // edit began, kept in step with removals: a box left blank is a mis-key and
  // gets its old text back — only ✕ removes a line.
  const [chipSnap, setChipSnap] = useState<string[]>([]);
  // Per-doctor "recently typed" entries for this field (server-backed).
  const { getRecents, addRecents } = useFieldRecents();
  const recents = getRecents(label);
  // ⚕️ Phrases this doctor has written on this surface before (opt-in). They
  // rank ABOVE recents, which rank above the static list. Both are kept: the
  // learned list can only contain lines from prescriptions already printed, so
  // recents are what covers a line typed earlier today.
  const { phrases } = useDoctorPhrases(learnedSource ?? "advice", inputVal, !!learnedSource);
  const learned = phrases.map((p) => p.text);
  const inputRef = useRef<HTMLInputElement>(null);
  // This field's edit boxes, its bullet list and its ✓ Done button form ONE
  // group, scoped to this instance. Now that three fields open boxes in place,
  // a group name shared by all of them made "moved on to the next field" look
  // like "still inside this one", and the correction just typed was dropped.
  const groupId = useId();
  // When an assistant lacks this section's permission, it's visible but locked.
  const { canEditLabel, can, currentPatientId } = useMuqsit();
  const editable = permKey ? can(permKey) : canEditLabel(label);
  // This patient's past final diagnoses, offered as ticks in the popup.
  const pd = previousItems ?? [];

  const getFiltered = () => {
    // Learned phrases first, then recents, then the static suggestion list —
    // de-duplicated by text, because one line can legitimately be in all three.
    const seen = new Set<string>();
    const sugs = [...learned, ...recents, ...(suggestions || [])].filter((t) => {
      const k = t.trim().toLowerCase();
      if (!t.trim() || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const allText = Object.values(allFields || {}).flat().join(" ").toLowerCase();
    let scored = sugs.map((s, i) => {
      let score = 0;
      if (inputVal && s.toLowerCase().includes(inputVal.toLowerCase())) score += 10;
      if (allText.includes("fever") && (s.toLowerCase().includes("fever") || s.toLowerCase().includes("temp"))) score += 3;
      if (allText.includes("cough") && (s.toLowerCase().includes("cough") || s.toLowerCase().includes("lung"))) score += 3;
      if (allText.includes("diabetes") && (s.toLowerCase().includes("diab") || s.toLowerCase().includes("sugar"))) score += 3;
      if (allText.includes("hypertension") && (s.toLowerCase().includes("hypertens") || s.toLowerCase().includes("bp"))) score += 3;
      if (!inputVal) score += 1;
      // The order of `sugs` is learned → recents → static, so a position-based
      // bonus keeps that order without a second lookup per entry.
      if (i < learned.length) score += 3;                        // what this doctor actually writes
      else if (i < learned.length + recents.length) score += 2;  // typed recently, maybe not printed yet
      return { text: s, score };
    });
    if (inputVal) scored = scored.filter((s) => s.score > 0);
    scored.sort((a, b) => b.score - a.score);
    // ⚕️ What THIS doctor wrote (learned + recents) is never cut off the list
    // (physician's sheet, 31/10/2026: "amr age joto advice likhsi sob thakbe").
    // Only the app's static list is held to the first ten places, so a field
    // with a long built-in list does not bury the doctor's own lines.
    const own = new Set([...learned, ...recents].map((t) => t.trim().toLowerCase()));
    return scored
      // Anything already offered as its own tick — a checkbox quick-pick or a
      // P.D line — is not repeated down here.
      .filter((s) => !draft.includes(s.text) && !(checkboxOptions || []).includes(s.text) && !pd.includes(s.text))
      .filter((s, i) => own.has(s.text.trim().toLowerCase()) || i < STATIC_SHOWN);
  };

  // --- P.D panel (Final diagnosis only) -----------------------------------
  const pdChosen = pd.filter((d) => draft.includes(d));
  const allPdChosen = pd.length > 0 && pdChosen.length === pd.length;

  // Ticking carries a past diagnosis into today's list; unticking takes it back
  // out of the staged list only — the past prescription is never touched.
  // The past diagnoses the doctor TICKED in this opening of the popup — only
  // these bring a past note on Done (`onPickPrevious`).
  const [pdTicked, setPdTicked] = useState<string[]>([]);
  const togglePd = (d: string) => {
    if (draft.includes(d)) {
      setDraft(draft.filter((x) => x !== d));
      setPdTicked((t) => t.filter((x) => x !== d));
    } else {
      setDraft([...draft, d]);
      setPdTicked((t) => [...t, d]);
    }
  };

  // "Select all" / "Clear" move only the P.D lines; whatever else is staged
  // stays put. They are two plain actions rather than one tickbox, so nothing
  // in this panel can look ticked unless the doctor ticked it.
  const selectAllPd = () => {
    const added = pd.filter((d) => !draft.includes(d));
    setDraft([...draft, ...added]);
    setPdTicked((t) => [...t, ...added]);
  };
  const clearAllPd = () => {
    setDraft(draft.filter((x) => !pd.includes(x)));
    setPdTicked([]);
  };

  // Checkbox quick-picks: tick → goes to the Added list, untick → removed.
  const toggleOption = (opt: string) => {
    if (draft.includes(opt)) setDraft(draft.filter((d) => d !== opt));
    else setDraft([...draft, opt]);
  };

  const applyToDraft = (add: string[], remove: string[]) =>
    setDraft((prev) => [...prev.filter((d) => !remove.includes(d)), ...add.filter((a, i) => !prev.includes(a) && add.indexOf(a) === i)]);

  const addToDraft = (text: string) => {
    const v = text.trim();
    if (v && !draft.includes(v)) setDraft([...draft, v]);
    setInputVal("");
    inputRef.current && inputRef.current.focus();
  };

  // Suggestions with a "_" blank (e.g. "Fever for _ days") need a value
  // typed in first — clicking them fills the input with the cursor on the
  // blank instead of adding directly.
  const pickSuggestion = (text: string) => {
    if (text.includes("_")) {
      setInputVal(text);
      setTimeout(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        const i = text.indexOf("_");
        el.setSelectionRange(i, i + 1); // select the blank so typing replaces it
      }, 50);
    } else {
      addToDraft(text);
    }
  };
  const removeFromDraft = (idx: number) => {
    // A ticked past diagnosis taken off is no longer a ticked one.
    setPdTicked((t) => t.filter((x) => x !== draft[idx]));
    setDraft(draft.filter((_, i) => i !== idx));
    setChipSnap((prev) => prev.filter((_, i) => i !== idx));
  };
  const setDraftLine = (idx: number, v: string) => setDraft((prev) => prev.map((d, i) => (i === idx ? v : d)));
  // Blank boxes take their old text back; a line that was never in the snapshot
  // (added after the edit began) and is blank is simply not a line.
  const settledDraft = (list: string[]) =>
    list.map((d, i) => (d.trim() ? d.trim() : chipSnap[i] ?? "")).filter((d) => d.trim());
  const toggleChipEdit = () => {
    if (chipEdit) { setDraft((prev) => settledDraft(prev)); setChipEdit(false); return; }
    setChipSnap([...draft]);
    setChipEdit(true);
  };
  // Another path (suggestion, quick-pick, Add) changed the list's length: re-take
  // the snapshot so positions keep matching.
  useEffect(() => {
    if (chipEdit && chipSnap.length !== draft.length) setChipSnap([...draft]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.length, chipEdit]);

  const handleOpen = () => {
    if (!editable) return; // locked for this assistant — view only
    setDraft([...items]); // stage a copy — the real field is untouched until Done
    setPdTicked([]);
    setTab("items");
    setChipEdit(false);
    setOpen(true);
    setTimeout(() => inputRef.current && inputRef.current.focus(), 100);
  };

  const cancel = () => {
    setOpen(false);
    setInputVal("");
  };
  const dialog = useDialog(open, cancel);

  const done = () => {
    // Anything still in the input counts too.
    const staged = chipEdit ? settledDraft(draft) : draft;
    const finalDraft = inputVal.trim() && !staged.includes(inputVal.trim()) ? [...staged, inputVal.trim()] : staged;
    setItems(finalDraft);
    // Remember newly typed entries for future suggestions, and log them to the
    // activity feed.
    const newOnes = finalDraft.filter((d) => !items.includes(d));
    if (newOnes.length) addRecents(label, newOnes);
    newOnes.forEach((n) => onAdd?.(n));
    // A past diagnosis TICKED in carries the note the doctor wrote beside it;
    // one typed by hand does not, even when its text matches.
    const carried = newOnes.filter((n) => pd.includes(n) && pdTicked.includes(n));
    if (carried.length) onPickPrevious?.(carried);
    setOpen(false);
    setInputVal("");
  };

  // --- Inline edit: every line at once ------------------------------------
  //
  // ✎ Edit opens a box on EVERY entry, not one at a time, so a doctor
  // correcting a list reads and fixes it as a list. Enter in any box finishes
  // the whole edit; Escape abandons it. Nothing reaches the field until then —
  // the boxes are a staged copy, exactly like the + popup's.
  //
  // ⚕️ The boxes are a copy of the list as it was when they opened (`editBase`),
  // and the list can change under them: another device's state through the
  // mirror. Each box then follows its LINE, found by its text in the list as it
  // is now (`alignEdit`); a line that is gone takes its box with it, a line
  // that arrived gets a box of its own text. Before this, Enter wrote the old
  // list back by position — a line the other device removed came back, the
  // last line was lost, and a Final diagnosis note moved onto another line
  // (independent review, 08/12/2026). The rows are keyed by the box, not the
  // place: keyed by place, the input being typed in kept the caret while it
  // took the next line's text, and the rest of the word went onto that line
  // (third review, same day).
  //
  // The re-aligned boxes are worked out DURING the render that brings the new
  // list (`edit`), so the very first paint and every handler of that render
  // already see each box beside its own line; the layout effect then makes
  // them the state, before the browser paints or any key is pressed.
  const [editBase, setEditBase] = useState<string[]>([]);
  const [editIds, setEditIds] = useState<string[]>([]);
  const idSeq = useRef(0);
  const freshId = () => `box${++idSeq.current}`;
  // A cache, not state: what it holds is valid only between the render that
  // computed it and THAT render's layout effect, which makes it the state.
  // From the next render on, the state already says it (`editBase` equals
  // `items`), so the branch below clears it; it is never read as the boxes'
  // truth after that.
  const aligned = useRef<{ lines: string[]; ids: string[]; base: string[] } | null>(null);
  if (editOpen && !sameList(editBase, items)) {
    if (!aligned.current || !sameList(aligned.current.base, items)) {
      aligned.current = { ...alignEdit(editBase, editLines, editIds, items, freshId), base: [...items] };
    }
  } else {
    aligned.current = null;
  }
  const edit = aligned.current ?? { lines: editLines, ids: editIds };
  useIsoLayoutEffect(() => {
    const a = aligned.current;
    if (!editOpen || !a) return;
    setEditLines(a.lines);
    setEditIds(a.ids);
    setEditBase(a.base);
  });
  const startInlineEdit = (focus = 0) => {
    if (!editable || !inlineEdit) return;
    setEditLines([...items]);
    setEditBase([...items]);
    const ids = items.map(() => freshId());
    setEditIds(ids);
    setEditFocus(ids[focus] ?? "");
    setEditOpen(true);
  };

  const commitInlineEdit = () => {
    if (!editOpen) return;
    setEditOpen(false);
    const lines = edit.lines;
    // A blanked box is a mis-key, not a deletion: that line keeps what it had.
    // Removing an entry stays a deliberate act in the + popup.
    const next = items.map((it, i) => lines[i]?.trim() || it);
    if (next.every((v, i) => v === items[i])) return;
    setItems(next);
    onCorrect?.(items, next);
    const fresh = next.filter((v) => !items.includes(v));
    if (fresh.length) {
      addRecents(label, fresh);
      fresh.forEach((v) => onAdd?.(v));
    }
  };

  const cancelInlineEdit = () => setEditOpen(false);

  // --- ✕ on a line (inside ✎ Edit) ---------------------------------------
  // Removes that ONE line (by position, so a repeated line only loses the copy
  // clicked). The Undo bar stays until the doctor undoes or dismisses it, or
  // removes another line: a mis-click beside a diagnosis must be recoverable.
  // While the boxes are open the staged copy loses the same line, so what is
  // typed in the other boxes stays with its own line.
  //
  // ⚕️ Undo never writes a line twice (browser pass, 16/10/2026): "Pregnant"
  // taken off, written again from +, and the bar — still up — pressed, left
  // "Pregnant" AND "pregnant". `left` is how many copies of the line (capitals
  // and spacing set aside) the list kept at the removal; once it holds more,
  // the line is back: the bar is not drawn and Undo does nothing. (Derived on
  // each render, not cleared by an effect: a list that reaches this field a
  // render after the ✕ must not take the Undo away.) A line that was
  // in the list twice can still be put back, because that count includes the
  // copy that stayed.
  const [removed, setRemoved] = useState<{ item: string; idx: number; left: number } | null>(null);
  const sameLine = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
  const copiesOf = (list: readonly string[], item: string) => list.filter((l) => sameLine(l, item)).length;
  const writtenBack = !!removed && copiesOf(items, removed.item) > removed.left;
  // ⚕️ This field stays mounted when the doctor switches patient (it is keyed
  // by label), so an Undo left showing would put one patient's line into the
  // next patient's list. A new patient drops it.
  // ✎ Edit's boxes and the + popup close too: their staged lines are the last
  // patient's, and Enter or Done would write them into this one's list. That
  // includes no patient → a patient (a reloaded draft restored, Save & print
  // filing a new patient): what was staged before it is not that record's
  // either, so a half-typed popup is dropped then too (third review, 08/12/2026).
  useEffect(() => {
    setRemoved(null);
    setEditOpen(false);
    setOpen(false);
    setInputVal("");
  }, [currentPatientId]);
  const removeLine = (idx: number) => {
    const item = items[idx];
    if (item === undefined) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
    if (editOpen) {
      setEditLines((prev) => prev.filter((_, i) => i !== idx));
      setEditBase((prev) => prev.filter((_, i) => i !== idx));
      setEditIds((prev) => prev.filter((_, i) => i !== idx));
    }
    setRemoved({ item, idx, left: copiesOf(items, item) - 1 });
  };
  const undoRemove = () => {
    if (!removed || writtenBack) { setRemoved(null); return; }
    const { item, idx } = removed;
    setItems((prev) => [...prev.slice(0, idx), item, ...prev.slice(idx)]);
    if (editOpen) {
      const id = freshId();
      setEditLines((prev) => [...prev.slice(0, idx), item, ...prev.slice(idx)]);
      setEditBase((prev) => [...prev.slice(0, idx), item, ...prev.slice(idx)]);
      setEditIds((prev) => [...prev.slice(0, idx), id, ...prev.slice(idx)]);
    }
    setRemoved(null);
  };

  const filteredSugs = getFiltered();

  const greenTag: CSSProperties = { fontSize: 11, color: C.pri[600], background: C.pri[50], padding: "4px 10px 4px 12px", borderRadius: 6, display: "inline-flex", alignItems: "center", gap: 6, border: `0.5px solid ${C.pri[100]}` };

  return (
    <div style={{ marginBottom: 2 }}>
      {/* Collapsed row: label + add button, then selected items as a bullet list */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 28 }}>
        <span style={{ fontSize: 12, fontWeight: 500, color: C.n[800], cursor: editable ? "pointer" : "default" }} onClick={editable ? handleOpen : undefined}>{label}</span>
        {editable ? (
          <AddCircleButton aria-label={`Add ${label}`} onClick={handleOpen} />
        ) : (
          <span title="View only — you don't have access to edit this section" style={{ fontSize: 10, color: C.n[400] }}>🔒</span>
        )}
        {editable && items.length > 0 && (
          // Same button in both shapes, one line apart in behaviour: the popup
          // for every other field, the in-place boxes for an inlineEdit one.
          <button
            // Counted as part of the edit group, so clicking it does NOT trip
            // the boxes' "left the group → save" blur first. It used to: the
            // blur closed the edit, React re-rendered the button back into its
            // "✎ Edit" role, and the click that followed re-opened the boxes —
            // pressing Done looked like it did nothing.
            {...(inlineEdit ? { "data-inline-edit-group": groupId } : {})}
            onClick={inlineEdit ? (editOpen ? commitInlineEdit : () => startInlineEdit(0)) : handleOpen}
            title={inlineEdit ? (editOpen ? "Finish editing (or press Enter)" : "Edit every line here") : undefined}
            style={{ fontSize: 11, color: C.pri[600], background: C.pri[50], border: `0.5px solid ${editOpen ? C.pri[400] : C.pri[100]}`, borderRadius: 6, padding: "2px 10px", cursor: "pointer", fontFamily: "inherit" }}
          >{inlineEdit && editOpen ? "✓ Done" : "✎ Edit"}</button>
        )}
      </div>
      {items.length > 0 && (
        <div data-inline-edit-group={groupId} style={{ paddingLeft: 14, marginTop: 1, marginBottom: 4 }}>
          {items.map((item, idx) => (
            <div key={editOpen ? edit.ids[idx] ?? `at${idx}` : idx} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: C.n[800], padding: "1.5px 0" }}>
              {lineAdvice && !editOpen && (
                <button
                  type="button"
                  data-has-advice={lineAdvice.has(item) ? "yes" : undefined}
                  title={lineAdvice.has(item) ? "Special advice saved for this diagnosis — click to view" : "Add special advice to this diagnosis"}
                  aria-label={`Special advice for ${item}`}
                  onClick={() => lineAdvice.open(item)}
                  style={{ width: 22, flexShrink: 0, padding: 0, border: "none", background: "none", cursor: "pointer", fontSize: 13, lineHeight: 1, letterSpacing: -1, fontWeight: 700, color: lineAdvice.has(item) ? C.ok[400] : C.n[800], fontFamily: "inherit" }}
                >•••</button>
              )}
              <span style={{ color: C.n[500], lineHeight: 1.45, flexShrink: 0 }}>•</span>
              {editOpen ? (
                <input
                  {...(bangla ? BANGLA_ATTR : {})}
                  autoFocus={edit.ids[idx] === editFocus}
                  data-testid={`edit-${idx}`}
                  value={edit.lines[idx] ?? ""}
                  onChange={(e) => setEditLines((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
                  onKeyDown={(e) => {
                    // Enter anywhere finishes the whole edit — the doctor is
                    // done with the list, not with one line of it.
                    if (e.key === "Enter") { e.preventDefault(); commitInlineEdit(); }
                    else if (e.key === "Escape") { e.preventDefault(); cancelInlineEdit(); }
                  }}
                  // Moving between the boxes keeps the edit open; leaving the
                  // group altogether saves it. A correction typed and then
                  // clicked away from must not evaporate.
                  onBlur={(e) => {
                    const to = e.relatedTarget as HTMLElement | null;
                    if (to && to.closest(`[data-inline-edit-group="${groupId}"]`)) return;
                    commitInlineEdit();
                  }}
                  style={{ flex: itemNotes ? "0 0 auto" : 1, minWidth: 0, padding: "1px 6px", borderRadius: 5, border: `0.5px solid ${C.pri[400]}`, fontSize: 12, fontFamily: "inherit", color: C.n[900], background: C.n[0], outline: "none", lineHeight: 1.45 }}
                />
              ) : (
                <span
                  onDoubleClick={inlineEdit ? () => startInlineEdit(idx) : undefined}
                  title={inlineEdit && editable ? "Double-click, or press ✎ Edit, to correct these" : undefined}
                  style={{ flex: itemNotes ? "0 0 auto" : lineNote ? "0 1 auto" : 1, ...(lineNote ? { maxWidth: "55%", overflowWrap: "anywhere" as const } : {}), lineHeight: 1.45, cursor: inlineEdit && editable ? "text" : undefined }}
                >{item}</span>
              )}
              {lineNote && !editOpen && (editable || lineNote.get(item)) && (
                <input
                  {...(bangla ? BANGLA_ATTR : {})}
                  aria-label={`Additional information for ${item}`}
                  value={lineNote.get(item)}
                  onChange={(e) => lineNote.set(item, e.target.value)}
                  placeholder={lineNote.placeholder}
                  disabled={!editable}
                  style={{ flex: 1, minWidth: 0, border: "none", borderBottom: `0.5px dashed ${C.n[200]}`, outline: "none", background: "transparent", fontSize: 12, color: C.n[700], fontStyle: lineNote.get(item) ? "normal" : "italic", padding: "1px 2px", fontFamily: "inherit" }}
                />
              )}
              {itemNotes && (
                <input
                  {...(bangla ? BANGLA_ATTR : {})}
                  value={itemNotes[item] ?? ""}
                  onChange={(e) => onItemNote?.(item, e.target.value)}
                  placeholder={notePlaceholder ?? ""}
                  disabled={!editable}
                  style={{ flex: 1, minWidth: 0, marginLeft: 4, padding: "3px 8px", borderRadius: 5, border: `1px solid ${C.n[300]}`, fontSize: 11.5, fontFamily: "inherit", color: C.n[900], outline: "none", background: editable ? C.n[0] : C.n[50] }}
                />
              )}
              {removable && editable && editOpen && (
                // Inside the edit group, so pressing it does not trip the boxes'
                // "left the group → save" blur.
                <button
                  type="button"
                  aria-label={`Remove "${item}"`}
                  title="Remove this line"
                  onClick={() => removeLine(idx)}
                  style={{ width: 20, height: 20, flexShrink: 0, borderRadius: "50%", border: "none", background: C.danger[50], color: C.danger[800], fontSize: 11, lineHeight: 1, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, fontFamily: "inherit" }}
                >✕</button>
              )}
            </div>
          ))}
        </div>
      )}
      {removed && !writtenBack && editable && (
        <div role="status" data-inline-edit-group={groupId} style={{ display: "flex", alignItems: "center", gap: 8, margin: "2px 0 6px 14px", padding: "4px 8px", borderRadius: 6, background: C.n[50], border: `0.5px solid ${C.n[200]}`, fontSize: 11.5, color: C.n[700] }}>
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>Removed “{removed.item}”</span>
          <button type="button" onClick={undoRemove} style={{ border: "none", background: "none", color: C.pri[600], fontWeight: 600, fontSize: 11.5, cursor: "pointer", padding: 0, fontFamily: "inherit" }}>Undo</button>
          <button type="button" aria-label="Dismiss" onClick={() => setRemoved(null)} style={{ border: "none", background: "none", color: C.n[500], fontSize: 13, cursor: "pointer", padding: 0, lineHeight: 1, fontFamily: "inherit" }}>×</button>
        </div>
      )}

      {/* POPUP MODAL */}
      {open && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0, padding: 16,
          background: scrim, display: "flex", alignItems: "center", justifyContent: "center",
          zIndex: 1000,
        }} onClick={cancel}>
          <div role="dialog" aria-modal="true" aria-label={label} {...dialog} onClick={(e) => e.stopPropagation()} style={{
            width: `min(${pd.length > 0 ? 760 : 520}px, 100%)`, maxWidth: "100%", maxHeight: "80vh", background: C.n[0], borderRadius: 14,
            border: `0.5px solid ${C.n[200]}`, boxShadow: shadowDialog,
            display: "flex", flexDirection: "column", overflow: "hidden",
          }}>
            {/* Modal header */}
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "16px 20px", borderBottom: `0.5px solid ${C.n[200]}`,
            }}>
              <div>
                <div style={{ ...dialogTitle }}>{label}</div>
                <div style={{ fontSize: 11, color: C.n[500], marginTop: 2 }}>Add items, then press Done to apply</div>
              </div>
              <button aria-label="Close" onClick={cancel} style={btnClose}>×</button>
            </div>

            {investigationTabs && (
              <div role="tablist" style={{ display: "flex", gap: 4, padding: "0 20px", borderBottom: `0.5px solid ${C.n[200]}`, flexShrink: 0 }}>
                {([["items", "Investigations"], ["groups", "Investigations group"]] as const).map(([id, name]) => (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => setTab(id)}
                    style={{
                      padding: "10px 14px", border: "none", cursor: "pointer", fontFamily: "inherit",
                      ...(tab === id ? tabOn : { background: "transparent", color: tabInk }),
                      fontSize: 13, fontWeight: tab === id ? 600 : 400,
                      borderBottom: `2px solid ${tab === id ? C.pri[400] : "transparent"}`, marginBottom: -0.5,
                    }}
                  >{name}</button>
                ))}
              </div>
            )}

            {/* Modal body — with the P.D panel beside it when there is one */}
            <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
            <div style={{ padding: "16px 20px", flex: 1, minWidth: 0, overflowY: "auto" }}>
              {/* Staged items — live above the input, committed on Done.
                  Checkbox picks stay as (checked) checkboxes; typed/suggestion
                  items show as tags. */}
              {/* Not on the Investigations group tab (physician's request,
                  2026-09-24) — the picks are kept and shown on Investigations. */}
              {draft.length > 0 && !(investigationTabs && tab === "groups") && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", letterSpacing: "0.04em" }}>Added ({draft.length})</div>
                    {/* The chips' × shows only while this is on (physician's
                        sheet, 31/10/2026). A ticked quick-pick is unticked as
                        it always was. */}
                    {draft.some((d) => !(checkboxOptions || []).includes(d)) && (
                      <button
                        type="button"
                        aria-pressed={chipEdit}
                        onClick={toggleChipEdit}
                        style={{ marginLeft: "auto", fontSize: 11, color: C.pri[600], background: C.pri[50], border: `0.5px solid ${chipEdit ? C.pri[400] : C.pri[100]}`, borderRadius: 6, padding: "2px 10px", cursor: "pointer", fontFamily: "inherit" }}
                      >{chipEdit ? "✓ Done editing" : "✎ Edit"}</button>
                    )}
                  </div>
                  <div style={chipEdit ? { display: "flex", flexDirection: "column", gap: 6 } : { display: "flex", flexWrap: "wrap", gap: "6px 14px", alignItems: "center" }}>
                    {draft.map((item, idx) =>
                      (checkboxOptions || []).includes(item) ? (
                        <label key={idx} style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer", userSelect: "none", background: C.pri[50], border: `0.5px solid ${C.pri[100]}`, borderRadius: 6, padding: "4px 12px", alignSelf: "flex-start" }}>
                          <input
                            type="checkbox"
                            checked
                            onChange={() => toggleOption(item)}
                            style={{ width: 15, height: 15, accentColor: C.pri[400], cursor: "pointer" }}
                          />
                          <span style={{ fontSize: 12.5, color: C.pri[600], fontWeight: 600 }}>{item}</span>
                        </label>
                      ) : chipEdit ? (
                        <div key={idx} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span aria-hidden style={{ color: C.n[400], fontSize: 12 }}>•</span>
                          <input
                            data-testid={`chip-edit-${idx}`}
                            aria-label={`Edit ${label.toLowerCase()} line ${idx + 1}`}
                            value={item}
                            {...(bangla ? BANGLA_ATTR : {})}
                            onChange={(e) => setDraftLine(idx, e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); toggleChipEdit(); } }}
                            style={{ flex: 1, minWidth: 0, padding: "6px 10px", borderRadius: 6, fontSize: 13, border: `1px solid ${C.pri[400]}`, outline: "none", background: C.n[0], color: C.n[900], fontFamily: "inherit" }}
                          />
                          <button type="button" aria-label={`Remove from selection: ${item}`} onClick={() => removeFromDraft(idx)} style={{ width: 24, height: 24, borderRadius: "50%", border: "none", background: C.danger[50], color: C.danger[800], cursor: "pointer", fontSize: 14, lineHeight: 1, flexShrink: 0 }}>✕</button>
                        </div>
                      ) : (
                        <span key={idx} style={greenTag}>{item}</span>
                      ),
                    )}
                  </div>
                </div>
              )}

              {investigationTabs && tab === "groups" ? (
                // No groups exist yet: the physician will supply them. An empty
                // state, never a placeholder list — a made-up panel of tests
                // would be clinical content nobody approved.
                renderGroups ? renderGroups(draft, applyToDraft) : (
                <div style={{ padding: "28px 12px", textAlign: "center", color: C.n[500], fontSize: 12.5, lineHeight: 1.5 }}>
                  No investigation groups yet.
                </div>)
              ) : (<>
              {/* Input row */}
              <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
                <input ref={inputRef} value={inputVal} {...(bangla ? BANGLA_ATTR : {})}
                  onChange={(e) => setInputVal(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && inputVal.trim()) addToDraft(inputVal); }}
                  placeholder={`Type ${label.toLowerCase()} and press Enter...`}
                  style={{
                    flex: 1, padding: "10px 14px", borderRadius: 8, fontSize: 13,
                    border: `1px solid ${C.n[300]}`, outline: "none", background: C.n[50],
                    color: C.n[900], fontFamily: "inherit",
                  }} />
                <button onClick={() => { if (inputVal.trim()) addToDraft(inputVal); }} style={btnPrimary("md")}>Add</button>
              </div>

              {/* Fixed quick-pick checkboxes — ticked ones move up to Added */}
              {checkboxOptions && checkboxOptions.some((o) => !draft.includes(o)) && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 18px", marginBottom: 14 }}>
                  {checkboxOptions.filter((o) => !draft.includes(o)).map((opt) => (
                    <label key={opt} style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer", userSelect: "none" }}>
                      <input
                        type="checkbox"
                        checked={false}
                        onChange={() => toggleOption(opt)}
                        style={{ width: 15, height: 15, accentColor: C.pri[400], cursor: "pointer" }}
                      />
                      <span style={{ fontSize: 12.5, color: C.n[800] }}>{opt}</span>
                    </label>
                  ))}
                </div>
              )}

              {/* Suggestions: ★ this doctor's own learned phrases, then + what
                  they typed recently, then the standard list. No count is
                  shown (physician's sheet, 31/10/2026), and the list scrolls
                  rather than dropping any of the doctor's own lines. */}
              {filteredSugs.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>Suggestions</div>
                  <div data-testid="suggestion-list" style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 240, overflowY: "auto" }}>
                    {filteredSugs.map((s) => {
                      // The patient count still ORDERS the learned phrases (the
                      // server sorts by it); it is no longer written on the chip.
                      const lp = phrases.find((p) => p.text === s.text);
                      const isRecent = !!lp || recents.includes(s.text);
                      return (
                        <button key={s.text} onClick={() => pickSuggestion(s.text)} style={{
                          padding: "6px 14px", borderRadius: 6, fontSize: 11, cursor: "pointer",
                          border: `0.5px solid ${isRecent ? C.pri[100] : C.n[200]}`,
                          background: isRecent ? C.pri[50] : C.n[50],
                          color: isRecent ? C.pri[600] : C.n[800],
                          transition: "all 0.12s", fontFamily: "inherit", lineHeight: 1.3,
                        }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = C.pri[50]; e.currentTarget.style.borderColor = C.pri[400]; e.currentTarget.style.color = C.pri[600]; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = isRecent ? C.pri[50] : C.n[50]; e.currentTarget.style.borderColor = isRecent ? C.pri[100] : C.n[200]; e.currentTarget.style.color = isRecent ? C.pri[600] : C.n[800]; }}
                        >{lp ? "★ " : isRecent ? <Icon name="plusCircle" size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} /> : ""}{s.text}</button>
                      );
                    })}
                  </div>
                </div>
              )}
              {renderDirectory?.(draft, toggleOption)}
              </>)}
            </div>

            {/* P.D — this patient's diagnoses from past visits. Read-only text:
                ticking one carries it into today's list, nothing is written back
                to the visit it came from. */}
            {pd.length > 0 && (
              <div style={{ width: 240, flexShrink: 0, borderLeft: `0.5px solid ${C.n[200]}`, background: C.n[50], display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
                <div style={{ padding: "16px 18px 0", flexShrink: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, color: C.n[900], letterSpacing: "-0.01em" }}>Previous diagnosis</div>
                <div style={{ fontSize: 11, color: C.n[500], marginTop: 2, marginBottom: 10 }}>From this patient&apos;s past visits</div>

                {/* Actions, deliberately NOT a "select all" checkbox: a tickbox
                    that mirrors the rows below reads as though the doctor
                    pressed it when they only picked one diagnosis. */}
                <div style={{ display: "flex", alignItems: "center", gap: 10, paddingBottom: 8, marginBottom: 10, borderBottom: `0.5px solid ${C.n[200]}` }}>
                  <button onClick={selectAllPd} disabled={allPdChosen} style={{
                    background: "none", border: "none", padding: 0, fontFamily: "inherit", fontSize: 11.5,
                    color: allPdChosen ? C.n[400] : C.pri[600], cursor: allPdChosen ? "default" : "pointer",
                    textDecoration: allPdChosen ? "none" : "underline", textUnderlineOffset: 2,
                  }}>Select all</button>
                  {pdChosen.length > 0 && (
                    <button onClick={clearAllPd} style={{
                      background: "none", border: "none", padding: 0, fontFamily: "inherit", fontSize: 11.5,
                      color: C.n[600], cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 2,
                    }}>Clear</button>
                  )}
                  <span style={{ fontSize: 11, color: C.n[500], marginLeft: "auto" }}>{pdChosen.length}/{pd.length}</span>
                </div>
                </div>

                {/* Only the list scrolls — a long history must not push the
                    heading and the Select all / Clear actions off the panel. */}
                <div data-testid="pd-list" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 18px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
                  {pd.map((d) => (
                    <label key={d} data-testid={`pd-${d}`} style={{ display: "flex", alignItems: "flex-start", gap: 7, cursor: "pointer", userSelect: "none" }}>
                      <input
                        type="checkbox"
                        checked={draft.includes(d)}
                        onChange={() => togglePd(d)}
                        style={{ width: 15, height: 15, marginTop: 1, flexShrink: 0, accentColor: C.pri[400], cursor: "pointer" }}
                      />
                      <span style={{ fontSize: 12, color: draft.includes(d) ? C.pri[600] : C.n[800], lineHeight: 1.35 }}>
                        {d}
                        {previousNotes?.[diagnosisKey(d)] && (
                          <span data-testid={`pd-note-${d}`} style={{ marginLeft: 8, color: C.n[600] }}>{previousNotes[diagnosisKey(d)]}</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            </div>

            {/* Modal footer */}
            <div style={{
              display: "flex", justifyContent: "flex-end", gap: 8,
              padding: "12px 20px", borderTop: `0.5px solid ${C.n[200]}`, background: C.n[50],
            }}>
              <button onClick={cancel} style={btnSecondary("md")}>Cancel</button>
              <button onClick={done} style={btnPrimary("md")}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
