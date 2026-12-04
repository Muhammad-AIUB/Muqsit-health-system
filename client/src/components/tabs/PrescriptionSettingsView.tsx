"use client";

import { useEffect, useRef, useState } from "react";
import { C, font } from "@/theme";
import { effectVar } from "@/theme/palette";
import { btnPrimary, btnSecondary, pageTitle, btnDisabled, tabInk, tabOn } from "@/theme/styles";
import RichTextEditor, { type RichTextEditorHandle } from "@/components/common/RichTextEditor";
import { ApiError, chambersApi, prescriptionLayoutApi, type PrescriptionLayout, type PrescriptionLayoutInput } from "@/lib/api";
import { useQueryClient } from "@tanstack/react-query";
import { chamberLayoutKey } from "@/hooks/useChambers";
import { useActiveChamber } from "@/components/layout/ChamberPicker";
import { useMuqsit } from "@/context/MuqsitContext";
import { confirmAction } from "@/lib/dialogs";
import { DEFAULT_LEFT_SHARE, type PrescriptionBody, type PrescriptionDoc } from "@/lib/prescriptionDoc";
import { buildPadTestHtml } from "@/lib/padTestPage";
import PrintSheetModal from "@/components/prescription/PrintSheetModal";
import { type RxType, type OpdLayout } from "@/lib/rxPrivacy";
import { useUpdatePrescriptionLayout } from "@/hooks/usePrescriptionLayout";
import Icon, { type IconName } from "@/components/common/Icon";
import { pressable } from "@/lib/a11y";

// Mirrors the "Print Layout Configuration → Prescription pad" wizard:
// a 5-step header, a live page preview with margin labels, page-type cards
// and the page-size fields.
type StepId = "page" | "header" | "footer" | "body";

const STEPS: { id: StepId; label: string; icon: string }[] = [
  { id: "page", label: "Page Setup", icon: "▢" },
  { id: "header", label: "Header Section", icon: "▤" },
  { id: "footer", label: "Footer Section", icon: "▭" },
  { id: "body", label: "Body Section", icon: "▥" },
];

interface PageForm {
  totalHeight: string;
  totalWidth: string;
  leftMargin: string;
  rightMargin: string;
  headerHeight: string;
  footerHeight: string;
}

// The form as the printed sheet reads it — the same mapping `PrescriptionView`
// makes from a saved layout, so the test page sits where the sheet will.
const pageOf = (unit: "in" | "cm", f: PageForm): NonNullable<PrescriptionDoc["page"]> => ({
  unit,
  width: f.totalWidth,
  height: f.totalHeight,
  marginLeft: f.leftMargin,
  marginRight: f.rightMargin,
  headerHeight: f.headerHeight,
  footerHeight: f.footerHeight,
});
const bodyOf = (split: string): PrescriptionBody => ({ split });

const INITIAL: PageForm = {
  totalHeight: "11",
  totalWidth: "8.25",
  leftMargin: "0.3",
  rightMargin: "0.2",
  headerHeight: "1.7",
  footerHeight: "0.8",
};

export default function PrescriptionSettingsView({ onBack }: { onBack: () => void }) {
  // The page opens on a chooser (OPD / IPD / Customize). Picking a type opens
  // the layout wizard below; OPD additionally masks the patient's identity on
  // the printed prescription.
  const [mode, setMode] = useState<RxType | null>(null);
  // Active prescription type + OPD layout — persisted on the server (layout row).
  const [activeType, setActiveType] = useState<RxType>("ipd");
  const [opdLayout, setOpdLayoutState] = useState<OpdLayout>("single");
  const layoutMut = useUpdatePrescriptionLayout();
  // Save goes through the same hook so the ["prescription-layout"] cache the
  // printed sheet reads is updated with what was stored — a direct API call
  // left PrescriptionView printing the old header for up to its staleTime.
  const saveMut = useUpdatePrescriptionLayout();
  const [step, setStep] = useState<StepId>("page");
  const [form, setForm] = useState<PageForm>(INITIAL);
  const [unit, setUnit] = useState<"in" | "cm">("in");
  const [headerHtml, setHeaderHtml] = useState("");
  const [footerHtml, setFooterHtml] = useState("");
  // Header layout: a single block (aligned) or split into two sections.
  const [headerSplit, setHeaderSplit] = useState(false);
  const [headerAlign, setHeaderAlign] = useState<"left" | "center" | "right">("left");
  const [headerLeftHtml, setHeaderLeftHtml] = useState("");
  const [headerRightHtml, setHeaderRightHtml] = useState("");
  // Body section
  const [bodySplit, setBodySplit] = useState("");
  const [bodyLeftTop, setBodyLeftTop] = useState("0");
  const [bodyRightTop, setBodyRightTop] = useState("0");
  const [bodyBottomLine, setBodyBottomLine] = useState(false);
  const [saved, setSaved] = useState("");
  // The pad alignment test page, while it is open (Page Setup).
  const [testSheet, setTestSheet] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const headerEditorRef = useRef<RichTextEditorHandle>(null);

  // ⚕️ Whose settings these are (multi-chamber, 01/11/2026 — "different
  // prescription settings per chamber, OPD only"): the doctor's own ("General",
  // null), or one chamber's. A chamber with none of its own prints with the
  // General settings and starts from them here; the first Save gives it its own.
  // Only the practice doctor sets a chamber's (an assistant edits their own).
  const qc = useQueryClient();
  const { isAssistantMode } = useMuqsit();
  const { chambers } = useActiveChamber();
  const [target, setTarget] = useState<string | null>(null);
  const [chamberOwn, setChamberOwn] = useState(false);
  const targetRef = useRef<string | null>(null);
  const targetName = target ? chambers?.find((c) => c.id === target)?.name ?? "this chamber" : null;
  // Writes go where the form was loaded from.
  const writeLayout = async (input: PrescriptionLayoutInput) => {
    const t = targetRef.current;
    if (!t) return saveMut.mutateAsync(input);
    const ans = await chambersApi.saveLayout(t, input);
    qc.setQueryData(chamberLayoutKey(t), ans);
    if (targetRef.current === t) setChamberOwn(true);
    return ans.layout;
  };

  // Load the saved layout (or server defaults) for this doctor.
  // ⚕️ A failed load leaves the form on built-in defaults with EMPTY header and
  // footer — pressing Save then would overwrite the doctor's real print layout
  // with blanks. So a failed load locks Save and offers Retry instead.
  const load = (forTarget: string | null = targetRef.current) => {
    setLoading(true);
    setLoadFailed(false);
    const general = prescriptionLayoutApi.get();
    const source: Promise<PrescriptionLayout> = forTarget
      ? Promise.all([general, chambersApi.layout(forTarget)]).then(([g, c]) => {
          if (targetRef.current === forTarget) setChamberOwn(!!c.layout);
          return c.layout ?? g;
        })
      : general;
    source
      .then((l) => {
        if (targetRef.current !== forTarget) return; // another target was chosen meanwhile
        setActiveType(l.rxType);
        setOpdLayoutState(l.opdLayout);
        setUnit(l.unit);
        setForm({
          totalHeight: l.totalHeight,
          totalWidth: l.totalWidth,
          leftMargin: l.leftMargin,
          rightMargin: l.rightMargin,
          headerHeight: l.headerHeight,
          footerHeight: l.footerHeight,
        });
        setHeaderSplit(l.headerSplit);
        setHeaderAlign(l.headerAlign);
        setHeaderHtml(l.headerHtml);
        setHeaderLeftHtml(l.headerLeftHtml);
        setHeaderRightHtml(l.headerRightHtml);
        setFooterHtml(l.footerHtml);
        setBodySplit(l.bodySplit);
        setBodyLeftTop(l.bodyLeftTopMargin);
        setBodyRightTop(l.bodyRightTopMargin);
        setBodyBottomLine(l.bodyBottomLine);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const unitWord = unit === "in" ? "inches" : "cm";
  const unitShort = unit === "in" ? "inch" : "cm";

  const setField = (k: keyof PageForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setSaved("");
  };

  // Switching unit converts every value (1 inch = 2.54 cm), rounded to 2dp.
  const switchUnit = (next: "in" | "cm") => {
    if (next === unit) return;
    const factor = next === "cm" ? 2.54 : 1 / 2.54;
    const conv = (s: string) => {
      const n = parseFloat(s);
      return isNaN(n) ? s : String(Math.round(n * factor * 100) / 100);
    };
    setForm((f) => ({
      totalHeight: conv(f.totalHeight),
      totalWidth: conv(f.totalWidth),
      leftMargin: conv(f.leftMargin),
      rightMargin: conv(f.rightMargin),
      headerHeight: conv(f.headerHeight),
      footerHeight: conv(f.footerHeight),
    }));
    // Body-section measurements share the same unit.
    setBodySplit((s) => (s === "" ? "" : conv(s)));
    setBodyLeftTop((s) => conv(s));
    setBodyRightTop((s) => conv(s));
    setUnit(next);
    setSaved("");
  };

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const goNext = () => stepIndex < STEPS.length - 1 && setStep(STEPS[stepIndex + 1].id);
  const goPrev = () => stepIndex > 0 && setStep(STEPS[stepIndex - 1].id);
  const save = async () => {
    if (loadFailed) return;
    setSaving(true);
    setSaved("");
    try {
      await writeLayout({
        unit,
        ...form,
        headerSplit,
        headerAlign,
        headerHtml,
        headerLeftHtml,
        headerRightHtml,
        footerHtml,
        bodySplit,
        bodyLeftTopMargin: bodyLeftTop,
        bodyRightTopMargin: bodyRightTop,
        bodyBottomLine,
      });
      setSaved("Saved.");
      setTimeout(() => setSaved(""), 2500);
    } catch (e) {
      setSaved(e instanceof ApiError ? e.message : "Save failed. Check your internet connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  // Choosing a type also makes it the active prescription type for printing.
  const choose = (t: RxType) => {
    setActiveType(t);
    if (targetRef.current) void writeLayout({ rxType: t }).catch(() => {});
    else layoutMut.mutate({ rxType: t });
    setMode(t);
  };

  const pickOpdLayout = (l: OpdLayout) => {
    setOpdLayoutState(l);
    if (targetRef.current) void writeLayout({ opdLayout: l }).catch(() => {});
    else layoutMut.mutate({ opdLayout: l });
  };

  const switchTarget = async (next: string | null) => {
    if (next === targetRef.current) return;
    if (mode !== null && !(await confirmAction({
      title: `Open the settings of ${next ? chambers?.find((c) => c.id === next)?.name ?? "that chamber" : "General"}?`,
      body: "Changes on this page that are not saved are left behind.",
      confirmLabel: "Open",
    }))) return;
    targetRef.current = next;
    setTarget(next);
    setChamberOwn(false);
    setSaved("");
    load(next);
  };

  const toGeneral = async () => {
    const t = targetRef.current;
    if (!t) return;
    if (!(await confirmAction({
      title: `Print ${targetName} with the General settings?`,
      body: "This chamber's own prescription settings are removed.",
      confirmLabel: "Use General settings",
      danger: true,
    }))) return;
    try {
      const ans = await chambersApi.clearLayout(t);
      qc.setQueryData(chamberLayoutKey(t), ans);
      if (targetRef.current === t) { setChamberOwn(false); load(t); }
    } catch (e) {
      setSaved(e instanceof ApiError ? e.message : "Not changed. Check your internet connection and try again.");
    }
  };

  // "Settings for": General or one chamber (practice doctor only; shown when
  // the practice has more than its main chamber).
  const targetBar = !isAssistantMode && chambers && chambers.length > 1 ? (
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14, fontSize: 12.5, color: C.n[700] }}>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        <Icon name="chamber" size={16} />
        <span data-caption style={{ fontWeight: 600 }}>Settings for</span>
        <select
          aria-label="Settings for"
          value={target ?? ""}
          onChange={(e) => void switchTarget(e.target.value || null)}
          style={{ padding: "4px 8px", borderRadius: 6, border: `1px solid ${C.n[300]}`, background: C.n[0], color: C.n[900], fontFamily: "inherit", fontSize: 12.5 }}
        >
          <option value="">General (every chamber without its own)</option>
          {chambers.filter((c) => !c.isDefault).map((c) => <option key={c.id} value={c.id}>{c.name} (OPD)</option>)}
        </select>
      </label>
      {target && (chamberOwn
        ? <button onClick={() => void toGeneral()} style={btnSecondary("sm")}>Use General settings</button>
        : <span style={{ color: C.n[600] }}>{targetName} uses the General settings until you save its own here.</span>)}
    </div>
  ) : null;

  // ── Landing chooser: OPD / IPD / Customize ──
  if (mode === null) {
    return <>{targetBar}<TypeChooser onBack={onBack} active={activeType} onChoose={choose} /></>;
  }

  const isOpd = mode === "opd";

  return (
    <div style={{ fontFamily: font, maxWidth: 980 }}>
      {/* ── Top bar ── */}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12, rowGap: 8, marginBottom: 16 }}>
        <button onClick={() => setMode(null)} style={btnBack}><Icon name="arrowLeft" size={14} /> Back</button>
        <div style={pageTitle}>Prescription settings</div>
        <span style={{ fontSize: 11, fontWeight: 600, color: isOpd ? C.ok[800] : C.info[800], background: isOpd ? C.ok[50] : C.info[50], borderRadius: 6, padding: "4px 10px" }}>
          {isOpd ? "OPD · patient privacy on" : "IPD · full details"}
        </span>
        <span style={{ fontSize: 12, color: C.n[600], borderLeft: `1px solid ${C.n[200]}`, paddingLeft: 12 }}>
          Print Layout Configuration
        </span>
        <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: C.n[800], border: `0.5px solid ${C.n[200]}`, borderRadius: 8, padding: "6px 12px", background: C.n[0] }}>
          Prescription pad <span style={{ color: C.n[500] }}>▾</span>
        </span>
      </div>

      {targetBar}

      {/* ── OPD print options (single page vs extra privacy page) ── */}
      {isOpd && (
        <div style={{ display: "flex", gap: 12, marginBottom: 18, flexWrap: "wrap" }}>
          <OpdOption
            active={opdLayout === "single"}
            onClick={() => pickOpdLayout("single")}
            icon={["fileText"]}
            title="Full prescription in a single page"
            desc="Print one page with the patient's real name and full details."
          />
          <OpdOption
            active={opdLayout === "extra"}
            onClick={() => pickOpdLayout("extra")}
            icon={["fileText", "lock"]}
            title="Print an extra page for patient privacy"
            desc="Page 1 is the full prescription; page 2 repeats it with the name & mobile masked and the clinical details hidden."
          />
        </div>
      )}

      {/* ── Step wizard ── */}
      <div style={{ display: "flex", marginBottom: 18, border: `1px solid ${C.n[200]}`, borderRadius: 10, overflow: "hidden" }}>
        {STEPS.map((s, i) => {
          const active = s.id === step;
          return (
            <button
              key={s.id}
              onClick={() => setStep(s.id)}
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: 9,
                padding: "11px 14px",
                border: "none",
                borderLeft: i === 0 ? "none" : `1px solid ${active ? C.pri[600] : C.n[200]}`,
                background: active ? C.pri[600] : C.n[0],
                color: active ? C.n[0] : C.n[800],
                cursor: "pointer",
                fontFamily: "inherit",
                textAlign: "left",
              }}
            >
              <span
                style={{
                  width: 26,
                  height: 26,
                  flexShrink: 0,
                  borderRadius: 6,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 14,
                  background: active ? effectVar("on-fill-chip") : C.n[100],
                }}
              >
                {s.icon}
              </span>
              <span style={{ overflow: "hidden" }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.label}</div>
                <div style={{ fontSize: 11, color: active ? effectVar("on-fill-muted") : C.n[500] }}>Prescription</div>
              </span>
            </button>
          );
        })}
      </div>

      {/* ── Step content ── */}
      {step === "page" ? (
        <div className="psPageGrid" style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 12, padding: 22, display: "grid", gridTemplateColumns: "260px 1fr", gap: 30 }}>
          <style>{`@media (max-width: 720px){ .psPageGrid{ grid-template-columns: 1fr !important; gap: 20px !important; } }`}</style>
          <PagePreview form={form} unitShort={unitShort} />

          <div>
            <SectionTitle right={<UnitToggle unit={unit} onChange={switchUnit} />}>Page Size</SectionTitle>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: "16px 18px" }}>
              {/* ⚕️ "Top margin" / "Bottom margin" (physician's wording,
                  2026-10-07; they read "Header Height" / "Footer Height"
                  before). The STORED fields keep their names — headerHeight /
                  footerHeight — because the API, the database and every saved
                  layout carry them; only the words on screen changed. Both are
                  blank bands outside the printable area; the header the doctor
                  designs prints inside it, under the top margin. */}
              <NumField label={`Total Height (${unitWord})`} value={form.totalHeight} onChange={setField("totalHeight")} />
              <NumField label={`Left Margin (${unitWord})`} value={form.leftMargin} onChange={setField("leftMargin")} />
              <NumField label={`Top margin (${unitWord})`} value={form.headerHeight} onChange={setField("headerHeight")} />
              <NumField label={`Total Width (${unitWord})`} value={form.totalWidth} onChange={setField("totalWidth")} />
              <NumField label={`Right Margin (${unitWord})`} value={form.rightMargin} onChange={setField("rightMargin")} />
              <NumField label={`Bottom margin (${unitWord})`} value={form.footerHeight} onChange={setField("footerHeight")} />
            </div>
            {/* Pad alignment test page (04/12/2026): printed on the doctor's own
                pad, its dashed lines show where a prescription prints, so a
                line pre-printed on the pad can be checked against them. It
                uses the values on this page, saved or not. */}
            <div style={{ marginTop: 20, paddingTop: 16, borderTop: `0.5px solid ${C.n[200]}` }}>
              <button
                type="button"
                onClick={() => setTestSheet(buildPadTestHtml(pageOf(unit, form), bodyOf(bodySplit)))}
                style={{ ...btnSecondary("sm"), display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <Icon name="printer" size={14} /> Print test page
              </button>
              <div style={{ fontSize: 11, color: C.n[600], marginTop: 6, maxWidth: 460 }}>
                Print it on your prescription pad. Dashed lines show where the prescription prints; compare them with the lines printed on your pad.
              </div>
            </div>
          </div>
        </div>
      ) : step === "header" ? (
        <div style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 12, padding: 22 }}>
          <SectionTitle>Header content</SectionTitle>
          <div style={{ fontSize: 11, color: C.n[600], marginBottom: 12 }}>
            Design the header that prints at the top of every prescription — clinic name, doctor details, logo text, etc.
          </div>

          {/* Layout controls */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, color: C.n[600] }}>Alignment</span>
            <div style={{ display: "flex", gap: 14 }}>
              {([["left", "Left"], ["center", "Middle"], ["right", "Right"]] as const).map(([val, label]) => (
                <label
                  key={val}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    color: headerSplit ? C.n[500] : C.n[800],
                    cursor: headerSplit ? "not-allowed" : "pointer",
                    opacity: headerSplit ? 0.55 : 1,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!headerSplit && headerAlign === val}
                    disabled={headerSplit}
                    onChange={() => {
                      setHeaderAlign(val);
                      headerEditorRef.current?.setAlign(val);
                    }}
                    style={{ cursor: headerSplit ? "not-allowed" : "pointer" }}
                  />
                  {label}
                </label>
              ))}
            </div>
            <span style={{ width: 1, height: 20, background: C.n[200] }} />
            <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: C.n[800], cursor: "pointer" }}>
              <input type="checkbox" checked={headerSplit} onChange={(e) => setHeaderSplit(e.target.checked)} style={{ cursor: "pointer" }} />
              Split header into 2 sections
            </label>
          </div>

          {headerSplit ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, color: C.n[600], marginBottom: 6 }}>Left section</div>
                <RichTextEditor value={headerLeftHtml} onChange={setHeaderLeftHtml} minHeight={220} placeholder="Left section…" />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, color: C.n[600], marginBottom: 6 }}>Right section</div>
                <RichTextEditor value={headerRightHtml} onChange={setHeaderRightHtml} minHeight={220} placeholder="Right section…" />
              </div>
            </div>
          ) : (
            <RichTextEditor ref={headerEditorRef} value={headerHtml} onChange={setHeaderHtml} minHeight={240} placeholder="Type your prescription header here…" />
          )}
        </div>
      ) : step === "footer" ? (
        <div style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 12, padding: 22 }}>
          <SectionTitle>Footer content</SectionTitle>
          <div style={{ fontSize: 11, color: C.n[600], marginBottom: 10 }}>
            Design the footer that prints at the bottom of every prescription — signature line, address, contact, timing, etc.
          </div>
          <RichTextEditor value={footerHtml} onChange={setFooterHtml} minHeight={240} placeholder="Type your prescription footer here…" />
        </div>
      ) : (
        <BodySection
          totalWidth={form.totalWidth}
          leftMargin={form.leftMargin}
          rightMargin={form.rightMargin}
          unitShort={unitShort}
          unit={unit}
          onUnitChange={switchUnit}
          split={bodySplit}
          setSplit={setBodySplit}
          leftTop={bodyLeftTop}
          setLeftTop={setBodyLeftTop}
          rightTop={bodyRightTop}
          setRightTop={setBodyRightTop}
          bottomLine={bodyBottomLine}
          setBottomLine={setBodyBottomLine}
        />
      )}

      {/* ── Footer (Save + Next) ── */}
      <div style={{ position: "relative", display: "flex", justifyContent: "center", alignItems: "center", marginTop: 22, minHeight: 40 }}>
        {/* Directly UNDER the Save button, not at the far left of the row.
            It used to sit at `left: 0` of a full-width footer — ~700px from the
            button on a desktop, in 12px type — so a doctor pressing Save saw no
            response anywhere near where they were looking and read it as "the
            button does nothing" (reported 2026-09-12). Feedback belongs beside
            the control that produced it. Centred on the row, so it cannot
            collide with Previous (left: 0) or Next (right: 0). */}
        {loadFailed && !loading && (
          <span role="alert" style={{
            position: "absolute", top: "100%", marginTop: 6, left: "50%", transform: "translateX(-50%)",
            // 82vw, not 92: under the page zoom 92vw is 103% of a phone's screen.
            width: "max-content", maxWidth: "min(560px, 82vw)", textAlign: "center",
            fontSize: 12, color: C.danger[800], display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 8,
          }}>
            Could not load your saved settings — Save is locked so they are not overwritten.
            <button onClick={() => load()} style={{ ...btnBack, padding: "3px 10px" }}>Retry</button>
          </span>
        )}
        {saved && !loadFailed && (
          <span style={{
            position: "absolute", top: "100%", marginTop: 6, left: "50%", transform: "translateX(-50%)",
            whiteSpace: "nowrap", fontSize: 12, color: saved === "Saved." ? C.ok[600] : C.danger[800],
          }}>{saved}</span>
        )}
        {stepIndex > 0 && (
          <button onClick={goPrev} style={{ ...btnNext, background: C.n[100], color: C.n[800], position: "absolute", left: 0 }}>
            <span style={{ marginRight: 4 }}>‹</span> Previous
          </button>
        )}
        <button onClick={save} disabled={saving || loading || loadFailed} style={{ ...btnSave, ...(saving || loading || loadFailed ? btnDisabled : null) }}>
          {saving ? "Saving…" : "Save"}
        </button>
        {stepIndex < STEPS.length - 1 && (
          <button onClick={goNext} style={{ ...btnNext, position: "absolute", right: 0 }}>
            Next <span style={{ marginLeft: 4 }}>›</span>
          </button>
        )}
      </div>
      {testSheet !== null && (
        <PrintSheetModal html={testSheet} onClose={() => setTestSheet(null)} label="Pad alignment test page" />
      )}
    </div>
  );
}

// ── OPD print option (radio-style card) ─────────────────────
function OpdOption({
  active,
  onClick,
  icon,
  title,
  desc,
}: {
  active: boolean;
  onClick: () => void;
  icon: IconName[];
  title: string;
  desc: string;
}) {
  return (
    <div
      onClick={onClick}
      {...pressable()}
      className="card-press"
      aria-pressed={active}
      style={{
        flex: "1 1 280px",
        display: "flex",
        gap: 11,
        background: active ? C.pri[50] : C.n[0],
        border: `1px solid ${active ? C.pri[400] : C.n[200]}`,
        borderRadius: 10,
        padding: "13px 15px",
        cursor: "pointer",
      }}
    >
      <span
        style={{
          width: 16,
          height: 16,
          borderRadius: "50%",
          border: `2px solid ${active ? C.pri[400] : C.n[300]}`,
          background: active ? C.pri[400] : C.n[0],
          boxShadow: active ? `inset 0 0 0 2.5px ${C.n[0]}` : "none",
          flexShrink: 0,
          marginTop: 2,
        }}
      />
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: C.n[900] }}>
          <span style={{ marginRight: 6, display: "inline-flex", gap: 2, verticalAlign: "-3px", color: C.n[600] }}>{icon.map((n) => <Icon key={n} name={n} size={15} />)}</span>{title}
        </div>
        <div style={{ fontSize: 11, color: C.n[600], marginTop: 3, lineHeight: 1.5 }}>{desc}</div>
      </div>
    </div>
  );
}

// ── Landing chooser (OPD / IPD / Customize) ─────────────────
function TypeChooser({
  onBack,
  active,
  onChoose,
}: {
  onBack: () => void;
  active: RxType;
  onChoose: (t: RxType) => void;
}) {
  const card = (opts: {
    type?: RxType;
    icon: IconName;
    title: string;
    desc: string;
    note?: string;
    disabled?: boolean;
  }) => {
    const isActive = opts.type === active;
    return (
      <div
        onClick={opts.disabled || !opts.type ? undefined : () => onChoose(opts.type!)}
        {...pressable(!opts.disabled && Boolean(opts.type))}
        className="card-press"
        style={{
          flex: "1 1 240px",
          background: C.n[0],
          border: `1px solid ${isActive ? C.pri[400] : C.n[200]}`,
          borderRadius: 12,
          padding: 18,
          cursor: opts.disabled ? "not-allowed" : "pointer",
          opacity: opts.disabled ? 0.6 : 1,
          position: "relative",
          boxShadow: isActive ? `0 0 0 3px ${C.pri[50]}` : "none",
        }}
      >
        {isActive && (
          <span style={{ position: "absolute", top: 12, right: 12, fontSize: 11, fontWeight: 600, color: C.pri[800], background: C.pri[50], borderRadius: 5, padding: "2px 8px" }}>
            Active
          </span>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <div style={{ width: 38, height: 38, borderRadius: 9, background: C.n[100], display: "flex", alignItems: "center", justifyContent: "center", color: C.n[700] }}><Icon name={opts.icon} size={20} /></div>
          <div style={{ fontSize: 14, fontWeight: 600, color: C.n[900] }}>{opts.title}</div>
        </div>
        <div style={{ fontSize: 12, color: C.n[600], lineHeight: 1.5 }}>{opts.desc}</div>
        {opts.note && (
          <div style={{ marginTop: 10, fontSize: 11, color: opts.disabled ? C.n[500] : C.pri[800], background: opts.disabled ? C.n[100] : C.pri[50], borderRadius: 6, padding: "6px 9px" }}>
            {opts.note}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ fontFamily: font, maxWidth: 900 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 6 }}>
        <button onClick={onBack} style={btnBack}><Icon name="arrowLeft" size={14} /> Back</button>
        <div style={pageTitle}>Prescription settings</div>
      </div>
      <div style={{ fontSize: 12, color: C.n[600], marginBottom: 18 }}>
        Choose the prescription type to set up. This becomes the active type used when you print.
      </div>

      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        {card({
          type: "opd",
          icon: "fileText",
          title: "OPD prescription",
          desc: "Outdoor / consultation prescription with the standard layout.",
        })}
        {card({
          type: "ipd",
          icon: "bed",
          title: "IPD prescription",
          desc: "In-patient prescription with the full layout and complete patient details.",
        })}
        {card({
          icon: "tool",
          title: "Customize prescription",
          desc: "Build a fully custom prescription layout from scratch.",
          note: "This feature is not available at this time.",
          disabled: true,
        })}
      </div>
    </div>
  );
}

// ── Page preview with margin labels ─────────────────────────
function PagePreview({ form, unitShort }: { form: PageForm; unitShort: string }) {
  const cap: React.CSSProperties = { fontSize: 11, color: C.n[600], whiteSpace: "nowrap" };
  const vLabel: React.CSSProperties = { ...cap, writingMode: "vertical-rl" };
  const u = unitShort;

  // Draw the paper to scale: the rectangle keeps the real width:height ratio,
  // and the prescription area is inset by the actual margins.
  const num = (s: string) => {
    const n = parseFloat(s);
    return isNaN(n) || n < 0 ? 0 : n;
  };
  const w = num(form.totalWidth) || 8.5;
  const h = num(form.totalHeight) || 11;
  const scale = Math.min(150 / w, 200 / h); // fit within a 150×200px bound
  const boxW = Math.max(40, w * scale);
  const boxH = Math.max(40, h * scale);
  // Clamp margins so the inner area never inverts on extreme input.
  const top = Math.min(num(form.headerHeight) * scale, boxH * 0.45);
  const bottom = Math.min(num(form.footerHeight) * scale, boxH * 0.45);
  const left = Math.min(num(form.leftMargin) * scale, boxW * 0.45);
  const right = Math.min(num(form.rightMargin) * scale, boxW * 0.45);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
      <div style={{ ...cap, marginBottom: 4 }}>Total Width: {form.totalWidth || "—"} {u}</div>
      <div style={{ ...cap, marginBottom: 6 }}>Top margin: {form.headerHeight || "—"} {u}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <div style={{ height: boxH, display: "flex", alignItems: "center" }}>
          <div style={{ ...vLabel, transform: "rotate(180deg)" }}>Total Height: {form.totalHeight || "—"} {u}</div>
        </div>
        <div style={{ height: boxH, display: "flex", alignItems: "center" }}>
          <div style={{ ...vLabel, transform: "rotate(180deg)" }}>Margin Left: {form.leftMargin || "—"} {u}</div>
        </div>
        <div style={{ position: "relative", width: boxW, height: boxH, border: `1px solid ${C.n[300]}`, background: C.n[0], flexShrink: 0 }}>
          {/* Prescription area, inset by the margins */}
          <div
            style={{
              position: "absolute",
              top,
              bottom,
              left,
              right,
              border: `1px dashed ${C.pri[400]}`,
              background: C.pri[50],
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 9,
              color: C.n[600],
              textAlign: "center",
              overflow: "hidden",
            }}
          >
            Prescription Area
          </div>
        </div>
        <div style={{ height: boxH, display: "flex", alignItems: "center" }}>
          <div style={vLabel}>Margin Right: {form.rightMargin || "—"} {u}</div>
        </div>
      </div>
      <div style={{ ...cap, marginTop: 6 }}>Bottom margin: {form.footerHeight || "—"} {u}</div>
    </div>
  );
}

// Inch / cm toggle pill.
export function UnitToggle({ unit, onChange }: { unit: "in" | "cm"; onChange: (u: "in" | "cm") => void }) {
  const opt = (id: "in" | "cm", label: string) => (
    <button
      onClick={() => onChange(id)}
      style={{
        padding: "4px 14px",
        borderRadius: 6,
        border: "none",
        cursor: "pointer",
        fontSize: 12,
        fontWeight: 500,
        fontFamily: "inherit",
        ...(unit === id ? tabOn : { background: "transparent", color: tabInk }),
        boxShadow: unit === id ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
      }}
    >
      {label}
    </button>
  );
  return (
    <div style={{ display: "inline-flex", gap: 2, background: C.n[100], borderRadius: 8, padding: 2 }}>
      {opt("in", "Inch")}
      {opt("cm", "cm")}
    </div>
  );
}

// ── Body section (two columns split by a separator) ─────────
const bodyNum = (s: string) => {
  const n = parseFloat(s);
  return isNaN(n) || n < 0 ? 0 : n;
};
const BODY_W = 560; // px width of the preview rectangle
const BODY_H = 300; // px height
const BODY_VMAX = 4; // vertical ruler goes 0 → 4 (page unit)

// Vertical ruler with an editable top-margin value box that slides along it.
function BodyVRuler({ value, onChange, u }: { value: string; onChange: (v: string) => void; u: string }) {
  const v = Math.min(bodyNum(value), BODY_VMAX);
  const y = (v / BODY_VMAX) * BODY_H;
  return (
    <div style={{ position: "relative", width: 66, height: BODY_H }}>
      <div style={{ position: "absolute", right: 4, top: 0, height: BODY_H, width: 1, background: C.n[300] }} />
      {[0, 1, 2, 3, 4].map((t) => (
        <div key={t} style={{ position: "absolute", top: (t / BODY_VMAX) * BODY_H, right: 10, fontSize: 9, color: C.n[600], transform: "translateY(-50%)", whiteSpace: "nowrap" }}>
          {t.toFixed(2)} {u}
        </div>
      ))}
      <div style={{ position: "absolute", top: y, right: 9, transform: "translateY(-50%)", display: "flex", alignItems: "center", gap: 2, border: `1px solid ${C.pri[400]}`, background: C.pri[50], borderRadius: 4, padding: "1px 3px" }}>
        <input value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" style={{ width: 26, border: "none", background: "transparent", fontSize: 10, outline: "none", fontFamily: "inherit", textAlign: "right", color: C.pri[800] }} />
        <span style={{ fontSize: 9, color: C.pri[600] }}>{u}</span>
      </div>
    </div>
  );
}

function BodySection({
  totalWidth,
  leftMargin,
  rightMargin,
  unitShort,
  unit,
  onUnitChange,
  split,
  setSplit,
  leftTop,
  setLeftTop,
  rightTop,
  setRightTop,
  bottomLine,
  setBottomLine,
}: {
  totalWidth: string;
  leftMargin: string;
  rightMargin: string;
  unitShort: string;
  unit: "in" | "cm";
  onUnitChange: (u: "in" | "cm") => void;
  split: string;
  setSplit: (v: string) => void;
  leftTop: string;
  setLeftTop: (v: string) => void;
  rightTop: string;
  setRightTop: (v: string) => void;
  bottomLine: boolean;
  setBottomLine: (v: boolean) => void;
}) {
  const u = unitShort;
  const bodyW = Math.max(0.1, bodyNum(totalWidth) - bodyNum(leftMargin) - bodyNum(rightMargin));
  // ⚕️ An untouched slider shows the split the SHEET actually prints, not the
  // middle of the page. It sat at bodyW / 2 while the printed sheet has always
  // used 0.7 / 1.7 — so the preview claimed a 50/50 layout that no prescription
  // has ever had. `DEFAULT_LEFT_SHARE` is imported from the print builder, so
  // the two cannot drift: what this screen draws is what comes out of the
  // printer.
  const sp = Math.min(split === "" ? bodyW * DEFAULT_LEFT_SHARE : bodyNum(split), bodyW);
  const leftPct = (sp / bodyW) * 100;
  const leftPx = (sp / bodyW) * BODY_W;
  const leftW = sp;
  const rightW = bodyW - sp;

  const hTicks: number[] = [];
  for (let i = 0; i <= Math.ceil(bodyW); i++) hTicks.push(i);

  const colLabel: React.CSSProperties = { position: "absolute", top: 26, textAlign: "center", fontSize: 12, color: C.n[800] };

  return (
    <div style={{ background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 12, padding: 22 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 8, marginBottom: 18, borderBottom: `1px solid ${C.n[200]}` }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: C.n[800] }}>Prescription Body Section</span>
        <UnitToggle unit={unit} onChange={onUnitChange} />
      </div>

      <div style={{ display: "flex", justifyContent: "safe center", gap: 4, overflowX: "auto" }}>
        <BodyVRuler value={leftTop} onChange={setLeftTop} u={u} />

        <div>
          {/* Preview rectangle split into two columns */}
          <div style={{ position: "relative", width: BODY_W, height: BODY_H, border: `1px solid ${C.n[300]}`, background: C.n[0] }}>
            <div style={{ position: "absolute", left: leftPx, top: 0, bottom: 0, borderLeft: `1px dashed ${C.n[500]}` }} />
            <div style={{ ...colLabel, left: 0, width: leftPx }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>Left Section</div>
              <div><b>Width:</b> {leftW.toFixed(2)}{u} ({leftPct.toFixed(2)}%)</div>
              <div style={{ marginTop: 4 }}><b>Top Margin:</b> {bodyNum(leftTop).toFixed(2)}{u}</div>
            </div>
            <div style={{ ...colLabel, left: leftPx, width: BODY_W - leftPx }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>Right Section</div>
              <div><b>Width:</b> {rightW.toFixed(2)}{u} ({(100 - leftPct).toFixed(2)}%)</div>
              <div style={{ marginTop: 4 }}><b>Top Margin:</b> {bodyNum(rightTop).toFixed(2)}{u}</div>
            </div>
            {bottomLine && <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, borderBottom: `2px solid ${C.n[600]}` }} />}
          </div>

          {/* Horizontal separator-position slider */}
          <div style={{ position: "relative", width: BODY_W, marginTop: 12 }}>
            <input
              type="range"
              min={0}
              max={bodyW}
              step={0.01}
              value={sp}
              onChange={(e) => setSplit(e.target.value)}
              style={{ width: "100%", accentColor: C.pri[400] }}
            />
            <div style={{ position: "relative", height: 16, marginTop: 2 }}>
              {hTicks.map((t) => (
                <span key={t} style={{ position: "absolute", left: `${Math.min((t / bodyW) * 100, 100)}%`, fontSize: 9, color: C.n[600], transform: "translateX(-50%)" }}>
                  {t.toFixed(2)}
                </span>
              ))}
              <span style={{ position: "absolute", left: `${leftPct}%`, transform: "translateX(-50%)", top: -1, fontSize: 9, fontWeight: 600, color: C.pri[800], background: C.pri[50], border: `1px solid ${C.pri[400]}`, borderRadius: 4, padding: "0 4px" }}>
                {sp.toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        <BodyVRuler value={rightTop} onChange={setRightTop} u={u} />
      </div>

      <div style={{ marginTop: 18, textAlign: "center" }}>
        <div style={{ fontSize: 12, color: C.n[600], marginBottom: 8 }}>Separator Line Between Sections</div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12, color: C.n[800], cursor: "pointer" }}>
          <input type="checkbox" checked={bottomLine} onChange={(e) => setBottomLine(e.target.checked)} style={{ cursor: "pointer" }} />
          Bottom Line
        </label>
      </div>
    </div>
  );
}

// ── Small building blocks ───────────────────────────────────
function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 8, marginBottom: 16, borderBottom: `1px solid ${C.n[200]}` }}>
      <span style={{ fontSize: 14, fontWeight: 600, color: C.n[800] }}>{children}</span>
      {right}
    </div>
  );
}

function NumField({ label, value, onChange }: { label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: C.n[600], marginBottom: 6 }}>{label}</div>
      <input aria-label={label} value={value} onChange={onChange} inputMode="decimal" style={field} />
    </div>
  );
}

// ── Styles ──────────────────────────────────────────────────
const field: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "9px 12px",
  borderRadius: 8,
  border: `0.5px solid ${C.n[200]}`,
  fontSize: 13,
  fontFamily: "inherit",
  color: C.n[900],
  background: C.n[0],
  outline: "none",
};
const btnBack: React.CSSProperties = btnSecondary("sm");
const btnSave: React.CSSProperties = { ...btnPrimary("lg"), fontWeight: 600, padding: "0 28px" };
const btnNext: React.CSSProperties = { ...btnPrimary("lg"), fontWeight: 600, padding: "0 24px" };
