"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { C, font } from "@/theme";
import { useMuqsit } from "@/context/MuqsitContext";
import ExpandableField from "@/components/common/ExpandableField";
import InvestigationDirectory from "@/components/investigation/InvestigationDirectory";
import InvestigationGroups from "@/components/investigation/InvestigationGroups";
import Lock from "@/components/common/Lock";
import MedicinePad, { type Row } from "@/components/prescription/MedicinePad";
import { usePadSync } from "@/lib/usePadSync";
import { writableItems } from "@/lib/rxRows";
import { lineText } from "@/lib/rxPadHold";
import { tell } from "@/lib/dialogs";
import { useTemplates } from "@/hooks/useTemplates";
import { withTemplateLines } from "@/lib/rxTemplates";
import DrugAdviceBox from "@/components/prescription/DrugAdviceBox";
import BulkMedicineButton from "@/components/prescription/BulkMedicineButton";
import { savedAdviceFor } from "@/lib/rxDrugAdvice";
import { useRxAlertInput } from "@/hooks/useRxAlertInput";
import type { RxItem } from "@/types";
import { isInlineEditField } from "@/lib/inlineEditFields";
import Icon from "@/components/common/Icon";
import { followUpDate, followUpLine } from "@/lib/followUpDate";

export default function RightColumn({ mobile }: { mobile?: boolean }) {
  // Assembled here, matched inside RxPadAlerts's error boundary. Shared with
  // the banner in ReportsSection so the two can never disagree.
  const alertInput = useRxAlertInput();
  const {
    rxItems, setRxItems,
    advice, setAdvice, adviceTest, setAdviceTest, allFieldValues,
    followUpNum, setFollowUpNum, followUpUnit, setFollowUpUnit, followUpMandatory, setFollowUpMandatory, followUpShift, setFollowUpShift, ptDate,
    can, savedDrugAdvice, activeWorkstationId, currentPatientId, rxPadHeld, setRxPadHeld, editorEpoch,
  } = useMuqsit();

  const fuDate = followUpDate(ptDate, followUpNum, followUpUnit, followUpShift);

  // ••• special advice (physician's design, 2026-09-24): which medicine's box is open.
  const [adviceBox, setAdviceBox] = useState<{ drug: string; generic?: string } | null>(null);
  const drugAdvice = {
    has: (row: Row) => {
      const a = savedAdviceFor({ drug: row.drug, generic: row.generic }, savedDrugAdvice);
      return !!(a.medicine || a.generic);
    },
    open: (row: Row) => setAdviceBox({ drug: row.drug.trim(), generic: row.generic }),
  };

  // ⚕️ A line the pad cannot write that a redraw took off (lib/rxPadHold.ts):
  // it no longer fitted the prescription it was written beside. Said in a box,
  // because it is something the doctor typed and it is gone.
  const onDropped = useCallback((lost: Row[]) => {
    const one = lost.length === 1;
    tell({
      title: one ? "A line was taken off the ℞ pad" : `${lost.length} lines were taken off the ℞ pad`,
      body: `${one ? "It had" : "They had"} no medicine name, so ${one ? "it was" : "they were"} not part of the prescription, and the prescription changed so that ${one ? "it" : "they"} no longer fitted: ${lost.map((r) => `“${lineText(r)}”`).join(", ")}. If ${one ? "it is" : "they are"} still wanted, write ${one ? "it" : "them"} again on the line of ${one ? "its" : "their"} medicine.`,
    });
  }, []);
  // Pad edits → prescription model, and changes made elsewhere (templates,
  // prescribe-clear, Move to Rx, the BAN/EN switch) → pad: lib/usePadSync.ts.
  // ⚕️ Lines the pad cannot write are HELD beside `rxItems` in the editor state
  // (`rxPadHeld`), so they travel with the visit — the draft, `incompleteRx`,
  // the device mirror — and the store refuses Save & print while any is held,
  // also with this column off the screen (19/10/2026).
  const [rows, setRows] = usePadSync(rxItems, setRxItems, editorEpoch, { held: rxPadHeld, setHeld: setRxPadHeld, onDropped });

  // Quick templates: only the doctor's own saved OPD templates (from the server).
  const [tplSearch, setTplSearch] = useState("");
  const { data: allTemplates = [] } = useTemplates("opd");
  const shownTemplates = allTemplates.filter((t) => t.name.toLowerCase().includes(tplSearch.trim().toLowerCase()));


  // Clicking a template ADDS its medicines to the current prescription.
  const addTemplate = (items: RxItem[], name: string, extra?: { advice?: string[]; adviceTest?: string[] }) => {
    // ⚕️ The template's Advice and Advised tests join the visit's (24/11/2026):
    // added after what is already there, a line already present is not written
    // twice, and a section this user may not edit (assistant permissions) is
    // left alone — the same gate as the field itself.
    const addLines = (lines: string[] | undefined, set: (f: (prev: string[]) => string[]) => void, allowed: boolean) => {
      if (allowed && lines?.length) set((prev) => withTemplateLines(prev, lines));
    };
    addLines(extra?.advice, setAdvice, can("rx.advice"));
    addLines(extra?.adviceTest, setAdviceTest, can("rx.adviceTest"));
    if (!items.length) return;
    // ⚕️ Read the pad's way: a template saved before 18/10/2026 may begin with
    // a >>> line, which appended here would stand under the pad's last medicine.
    // It is left out, and said.
    const { items: ok, dropped } = writableItems(items);
    if (ok.length) setRxItems((prev) => [...prev, ...ok.map((it) => ({ ...it }))]);
    if (dropped) {
      tell({
        title: `${dropped} ${dropped === 1 ? "line" : "lines"} of “${name}” not added`,
        body: "A >>> dose in the template has no medicine directly above it, so it would have gone under another medicine. Open the template in Settings to put it right.",
      });
    }
  };

  // "Add Bulk Medicine" appends after the pad's last line, and the pad shows
  // ten lines before it scrolls: the medicines just added could be below its
  // edge, on the prescription and out of sight. The last of them is brought
  // into view and then the first, so that as many as fit are seen from the
  // first down.
  //
  // Only once the pad has DRAWN them. Its rows follow `rxItems` an effect
  // later, and until then the row at `first` is the empty typing line — which
  // was scrolled to instead, one line short of every medicine added (seen in
  // a browser, on a made-up pad, before this was committed). The pad has
  // drawn them when its rows are no longer the ones it had at the press
  // (`from`). They are then the last `count` lines before the typing line —
  // counted from the END, because a line the pad holds and cannot write
  // (lib/rxPadHold.ts) stays on the pad and is in no `rxItems`, so a line's
  // place in `rxItems` is not its place on the pad.
  const columnRef = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<{ count: number; from: Row[] } | null>(null);
  useEffect(() => {
    if (!added || rows === added.from) return;
    const row = (i: number) => columnRef.current?.querySelector<HTMLElement>(`[data-rx-row="${i}"]`);
    const last = rows.length - 2;
    row(last)?.scrollIntoView?.({ block: "nearest" });
    row(last - added.count + 1)?.scrollIntoView?.({ block: "nearest" });
    setAdded(null);
  }, [rows, added]);
  // Another patient's pad is not scrolled for what was added to the last one's.
  useEffect(() => setAdded(null), [currentPatientId]);

  return (
    <div ref={columnRef} style={{ display: "flex", flexDirection: "column", gap: mobile ? 8 : 10 }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ flex: 1, display: "flex", gap: 5, flexWrap: "wrap", minWidth: 0 }}>
          {shownTemplates.map((t, i) => (
            <button
              key={`${t.name}-${i}`}
              onClick={() => addTemplate(t.items, t.name, { advice: t.advice, adviceTest: t.adviceTest })}
              title={`Add ${t.items.length} item(s) from “${t.name}” to this prescription`}
              style={{ padding: "4px 12px", borderRadius: 6, fontSize: 11, cursor: "pointer", border: `0.5px solid ${C.n[200]}`, background: C.n[0], color: C.n[600], fontFamily: font }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = C.pri[400]; e.currentTarget.style.background = C.pri[50]; e.currentTarget.style.color = C.pri[600]; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = C.n[200]; e.currentTarget.style.background = C.n[0]; e.currentTarget.style.color = C.n[600]; }}
            >
              {t.name}
            </button>
          ))}
          {shownTemplates.length === 0 && (
            <span style={{ fontSize: 11, color: C.n[500], padding: "4px 2px" }}>No matching template.</span>
          )}
        </div>
        <div style={{ position: "relative", flexShrink: 0 }}>
          <input
            value={tplSearch}
            onChange={(e) => setTplSearch(e.target.value)}
            placeholder="Search templates…"
            style={{ width: 180, padding: "5px 28px 5px 10px", borderRadius: 7, border: `1px solid ${C.n[300]}`, fontSize: 11, fontFamily: font, color: C.n[900], background: C.n[0], outline: "none" }}
          />
          <span style={{ position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)", color: C.n[500], display: "flex", pointerEvents: "none" }}><Icon name="search" size={13} /></span>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 22, fontWeight: 500, color: C.pri[400], fontStyle: "italic" }}>℞</div>
        {/* "Add Bulk Medicine" (physician's request, 2026-10-13): the doctor's own
            medicines, ticked and appended to the pad as a template's are. OPD pad
            only — the IPD sheet, the Drug-history pad and the template editor do
            not render this column. The box it opens is ONE patient's: see the
            component. */}
        <BulkMedicineButton
          patientId={currentPatientId}
          workstationId={activeWorkstationId}
          allowed={can("rx.medicines")}
          existing={rxItems}
          onAppend={(items) => {
            setAdded({ count: items.length, from: rows });
            setRxItems((prev) => [...prev, ...items]);
          }}
        />
      </div>

      {/* Notebook-style prescription pad (same editor as Drug history) */}
      <Lock locked={!can("rx.medicines")}>
        <div style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 8, padding: "8px 12px" }}>
          {/* showHabits is the OPD prescription pad ONLY. The IPD order sheet,
              the Drug-history pad and the template editor render this same
              component and deliberately do not offer outpatient dose
              suggestions (design D5). */}
          {/* Ten medicine lines plus the trailing typing line fit before the pad
              starts to scroll (physician's decision 2026-08-28). Both bounds are
              also capped in `vh` so a laptop or a phone in landscape never gets a
              pad taller than its own screen — and the min stays below the max at
              every viewport height, or min-height would win and kill the scroll. */}
          {/* A new visit is a new pad: what it holds of its own (✎ Edit, the
              "keeps its name" notice, a drag) is not carried to the next patient. */}
          <MedicinePad
            key={editorEpoch}
            rows={rows}
            setRows={setRows}
            minHeight={mobile ? "min(280px, 45vh)" : "min(400px, 50vh)"}
            maxHeight="min(448px, 62vh)"
            noteText="Start typing a medicine or note…"
            showCheck={false}
            showHabits
            reorderable
            numberNotes
            alertInput={alertInput}
            drugAdvice={drugAdvice}
          />
        </div>
      </Lock>
      {adviceBox && <DrugAdviceBox drug={adviceBox.drug} generic={adviceBox.generic} onClose={() => setAdviceBox(null)} />}

      {/* ⚕️ `learnedSource` offers back the Advice lines THIS doctor has
          written before, ranked above the recents (physician’s request,
          2026-09-21). Doctor-scoped server-side. No built-in list since the
          physician's sheet of 31/10/2026: only his own advice is offered.
          Corrected in place like Final diagnosis, ✕ only inside ✎ Edit. */}
      <ExpandableField label="Advice" items={advice} setItems={setAdvice} allFields={allFieldValues} learnedSource="advice" bangla
        inlineEdit={isInlineEditField("Advice")} removable />
      <Lock locked={!can("rx.adviceTest")}>
        {/* No built-in suggestion list (physician's decision, 2026-09-24): the
            chips are only tests THIS doctor has added before — the recents
            saved on every Done, whether typed, ticked in a directory or picked. */}
        <ExpandableField label="Advised tests / investigation" items={adviceTest} setItems={setAdviceTest} allFields={allFieldValues} investigationTabs
          inlineEdit={isInlineEditField("Advised tests / investigation")} removable
          renderDirectory={(selected, toggle) => <InvestigationDirectory selected={selected} onToggle={toggle} />}
          renderGroups={(selected, apply) => <InvestigationGroups selected={selected} apply={apply} />} />
      </Lock>
      <Lock locked={!can("rx.followUp")}>
        <div>
        <span style={{ fontSize: 12, fontWeight: 500, color: C.n[800] }}>Follow-up</span>
        <div style={{ display: "flex", gap: 10, marginTop: 6, alignItems: "center", flexWrap: "wrap" }}>
          <input type="number" min="1" value={followUpNum} onChange={(e) => { setFollowUpNum(e.target.value); setFollowUpShift(0); }}
            placeholder="No." style={{ width: 60, padding: "6px 8px", borderRadius: 6, fontSize: 12, border: "1px solid " + C.n[300], outline: "none", background: C.n[0], color: C.n[900], fontFamily: "inherit", textAlign: "center" }} />
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: followUpUnit === "day" ? C.pri[600] : C.n[600], cursor: "pointer" }}>
            <input type="radio" name="fuUnit" checked={followUpUnit === "day"} onChange={() => { setFollowUpUnit("day"); setFollowUpShift(0); }} style={{ accentColor: C.pri[400] }} />
            Day
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: followUpUnit === "month" ? C.pri[600] : C.n[600], cursor: "pointer" }}>
            <input type="radio" name="fuUnit" checked={followUpUnit === "month"} onChange={() => { setFollowUpUnit("month"); setFollowUpShift(0); }} style={{ accentColor: C.pri[400] }} />
            Month
          </label>
          <div style={{ width: 1, height: 20, background: C.n[200], margin: "0 2px" }}></div>
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: followUpMandatory ? C.danger[800] : C.n[600], cursor: "pointer", fontWeight: followUpMandatory ? 500 : 400 }}>
            <input type="checkbox" checked={followUpMandatory} onChange={() => setFollowUpMandatory(!followUpMandatory)} style={{ accentColor: C.danger[400] }} />
            Mandatory
          </label>
        </div>
        {fuDate && (
          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: C.n[800] }}>{followUpLine(fuDate, "en")}</span>
            <button type="button" onClick={() => setFollowUpShift(followUpShift + 1)} aria-label="Move the follow-up date one day later"
              style={{ padding: "2px 8px", borderRadius: 6, fontSize: 12, fontWeight: 500, border: "1px solid " + C.pri[400], background: C.n[0], color: C.pri[600], cursor: "pointer", fontFamily: "inherit" }}>+1</button>
            {followUpShift > 0 && (
              <button type="button" onClick={() => setFollowUpShift(0)}
                style={{ padding: "2px 6px", border: "none", background: "transparent", fontSize: 11, color: C.n[600], cursor: "pointer", fontFamily: "inherit", textDecoration: "underline" }}>reset</button>
            )}
          </div>
        )}
        {followUpMandatory && followUpNum && (
          <div style={{ marginTop: 5, fontSize: 10.5, color: C.warn[800], background: C.warn[50], padding: "4px 10px", borderRadius: 4, display: "inline-block" }}>
            Reminder will be sent 2 days before follow-up date
          </div>
        )}
        </div>
      </Lock>
    </div>
  );
}
