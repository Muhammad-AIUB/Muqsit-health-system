"use client";

import { PlusLabel } from "@/components/common/AddCircleButton";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { C, font } from "@/theme";
import { inputSm, fieldLabel, btnPrimary, btnSecondary, dialogTitle, scrim, btnDisabled, shadowDialog, shadowMenu } from "@/theme/styles";
import { patientAccessApi, patientsApi, type AccessCandidate, type Patient, type RelativeMatch } from "@/lib/api";
import { candidateLine, mayOpenOthers } from "@/lib/patientAccess";
import AccessCodeDialog from "./AccessCodeDialog";
import { ageFromDob, displayAge } from "@/lib/age";
import { YEAR_POLICY } from "@/lib/dateInput";
import DateField from "@/components/common/DateField";
import { useMuqsit } from "@/context/MuqsitContext";
import { useDialog } from "@/lib/useDialog";
import { useSexFromName } from "@/lib/useSexFromName";

// Reusable mobile-first patient lookup (3.docx). Typing a full 11-digit number
// surfaces every patient on it; the consumer's `onPick` fires when one is
// chosen, added as a related family member, or created brand-new. Used by the
// prescription header, the OPD queue form and the IPD admit form.

export const RELATIONS = ["Son", "Daughter", "Spouse", "Father", "Mother", "Brother", "Sister"];
export const cleanDigits = (v: string) => v.replace(/\D/g, "").slice(0, 11);

interface Props {
  value: string;
  onChange: (digits: string) => void;
  onPick: (p: Patient) => void;
  // Prefer this patient as the "Add person related to …" anchor when present.
  currentPatientId?: string | null;
  label?: string | null;
  placeholder?: string;
  wrapStyle?: CSSProperties;
  inputStyle?: CSSProperties;
}

export default function PatientMobileLookup({
  value, onChange, onPick, currentPatientId = null,
  label = "Mobile", placeholder = "01XXXXXXXXX", wrapStyle, inputStyle,
}: Props) {
  const { activeWorkstationId, activeWorkstation } = useMuqsit();
  const [matches, setMatches] = useState<Patient[]>([]);
  const [relatives, setRelatives] = useState<RelativeMatch[]>([]);
  // Patients of OTHER practices on this number (16/11/2026): shown by name, age
  // and sex only — they open with the patient's own code (AccessCodeDialog).
  const [others, setOthers] = useState<AccessCandidate[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [modal, setModal] = useState<
    | { kind: "related"; anchor: Patient }
    | { kind: "new"; number: string }
    | { kind: "code"; patient: AccessCandidate }
    | null
  >(null);
  // An isolated practice looks for no other practice's patient (admin Profile settings).
  const looksElsewhere = mayOpenOthers(activeWorkstation);
  const boxRef = useRef<HTMLDivElement>(null);
  // Which edge of the field the list hangs from. The list is wider than the
  // field and the app shell clips whatever leaves it: with Mobile at the end of
  // the header row (1280px wide) the list ran off the right edge and its one
  // action, "Add New", was cut off. A field in the right half hangs it leftwards.
  const [alignRight, setAlignRight] = useState(false);

  const digits = cleanDigits(value);

  // Debounced exact lookup once a complete 11-digit number is present. Also
  // surfaces family-tree members on this number (info-only — not patients).
  useEffect(() => {
    if (digits.length < 11) { setMatches([]); setRelatives([]); setOthers([]); return; }
    let cancel = false;
    setLoading(true);
    const t = setTimeout(() => {
      patientsApi
        .byMobile(digits)
        .then((rows) => { if (!cancel) { setMatches(rows); setOpen(true); } })
        .catch(() => { if (!cancel) setMatches([]); })
        .finally(() => { if (!cancel) setLoading(false); });
      patientsApi
        .relativesByMobile(digits)
        .then((rows) => { if (!cancel) setRelatives(rows); })
        .catch(() => { if (!cancel) setRelatives([]); });
      // Other practices' patients on this number. Secondary to the doctor's own
      // list, so a failure shows nothing (never an error over the list) — the
      // doctor's own patients and Add New are all there is, as before.
      if (looksElsewhere) {
        patientAccessApi
          .search(digits)
          .then((r) => { if (!cancel) setOthers(r.isolated ? [] : r.patients); })
          .catch(() => { if (!cancel) setOthers([]); });
      } else {
        setOthers([]);
      }
    }, 250);
    return () => { cancel = true; clearTimeout(t); };
  }, [digits, looksElsewhere]);

  useEffect(() => {
    if (!open || !boxRef.current) return;
    const r = boxRef.current.getBoundingClientRect();
    setAlignRight(r.left + r.width / 2 > window.innerWidth / 2);
  }, [open]);

  // Close the dropdown on an outside click.
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const pick = (p: Patient) => { onPick(p); setOpen(false); };

  // The patient new family members are related to: the loaded one if it's on
  // this number, otherwise the first match.
  const anchor = matches.find((p) => p.id === currentPatientId) ?? matches[0] ?? null;

  // Family-tree rows are info-only and only worth showing for people who are NOT
  // already a patient on this number (otherwise the same person shows twice).
  // De-duplicate by name + relation too.
  const patientNames = new Set(matches.map((p) => p.name.trim().toLowerCase()));
  const shownRelatives = relatives
    .filter((r) => r.name && !patientNames.has(r.name.trim().toLowerCase()))
    .filter((r, i, arr) => arr.findIndex((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase() && x.relation === r.relation) === i);

  return (
    <div ref={boxRef} style={{ position: "relative", ...wrapStyle }}>
      {label && <label data-caption style={fieldLabel}>{label}</label>}
      <input
        value={value}
        onChange={(e) => onChange(cleanDigits(e.target.value))}
        onFocus={() => { if (digits.length >= 11) setOpen(true); }}
        inputMode="tel"
        aria-label={label || "Mobile"}
        placeholder={placeholder}
        style={inputStyle ?? inputSm}
      />

      {open && digits.length >= 11 && (
        <div style={alignRight ? { ...dropdown, left: "auto", right: 0 } : dropdown}>
          {loading && <div style={rowMuted}>Searching…</div>}
          {!loading && matches.map((p) => (
            <button key={p.id} onClick={() => pick(p)} style={rowBtn} type="button">
              <span style={{ fontWeight: 600, color: C.n[900], fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                {p.name}
                {/* Another practice's patient this doctor supervises (4.docx). */}
                {!!p.doctorId && !!activeWorkstationId && p.doctorId !== activeWorkstationId && (
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: C.warn[800], background: C.warn[50], border: `0.5px solid ${C.warn[100]}`, borderRadius: 999, padding: "1px 7px", textTransform: "uppercase", letterSpacing: "0.03em" }}>Supervised</span>
                )}
              </span>
              <span style={{ fontSize: 11, color: C.n[500] }}>
                {p.mobile}
                {displayAge(p) ? ` · ${displayAge(p)}y` : ""}
                {p.sex ? ` · ${p.sex}` : ""}
              </span>
            </button>
          ))}
          {/* Family-tree members on this number — info only, not clickable. */}
          {!loading && shownRelatives.map((r, i) => (
            <div key={`rel-${i}`} style={rowInfo}>
              <span style={{ fontSize: 12.5, color: C.n[800] }}>
                <span style={{ fontWeight: 600 }}>{r.relation || "Relative"}</span>
                {r.name ? ` · ${r.name}` : ""} · {r.mobile}
              </span>
              <span style={{ fontSize: 11, color: C.n[500] }}>{r.patientName ? `${r.patientName}'s family` : "in a family tree"}</span>
            </div>
          ))}
          {/* Patients of other doctors on this number: not opened by a click — by
              the patient's own code, asked for in the box this row opens. */}
          {!loading && others.length > 0 && (
            <div role="group" aria-label="Other doctors' patients on this number">
              <div style={rowHeading}>Other doctors&apos; patients on this number</div>
              {others.map((o) => (
                <button key={o.id} onClick={() => { setModal({ kind: "code", patient: o }); setOpen(false); }} style={rowBtn} type="button">
                  <span style={{ fontWeight: 600, color: C.n[900], fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {o.name}
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: C.pri[700], background: C.pri[50], border: `0.5px solid ${C.pri[100]}`, borderRadius: 999, padding: "1px 7px", textTransform: "uppercase", letterSpacing: "0.03em" }}>Needs the patient&apos;s code</span>
                  </span>
                  {candidateLine(o) && <span style={{ fontSize: 11, color: C.n[500] }}>{candidateLine(o)}</span>}
                </button>
              ))}
            </div>
          )}
          {!loading && anchor && (
            <button onClick={() => { setModal({ kind: "related", anchor }); setOpen(false); }} style={rowAction} type="button">
              <PlusLabel>Add person related to {anchor.name}</PlusLabel>
            </button>
          )}
          {!loading && matches.length === 0 && (
            <button onClick={() => { setModal({ kind: "new", number: digits }); setOpen(false); }} style={{ ...rowAction, whiteSpace: "nowrap" }} type="button">
              No patient on this number — <b style={{ marginLeft: 3 }}>Add New</b>
            </button>
          )}
        </div>
      )}

      {modal?.kind === "related" && (
        <AddRelatedModal
          anchor={modal.anchor}
          number={digits}
          onClose={() => setModal(null)}
          onDone={(p) => { setModal(null); pick(p); }}
        />
      )}
      {modal?.kind === "new" && (
        <AddNewModal
          number={modal.number}
          onClose={() => setModal(null)}
          onDone={(p) => { setModal(null); pick(p); }}
        />
      )}
      {modal?.kind === "code" && (
        <AccessCodeDialog
          patient={modal.patient}
          onClose={() => setModal(null)}
          onOpened={(p) => { setModal(null); pick(p); }}
        />
      )}
    </div>
  );
}

// ── "Add person related to <anchor>" (image3) ───────────────────────────────
function AddRelatedModal({
  anchor, number, onClose, onDone,
}: { anchor: Patient; number: string; onClose: () => void; onDone: (p: Patient) => void }) {
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [age, setAge] = useState("");
  const [sex, setSex] = useState("");
  const [relation, setRelation] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const title = useSexFromName(setSex); // Mr / Mrs / Miss / Ms in the name → Sex

  const save = async () => {
    if (!name.trim()) return setErr("Enter the patient's name.");
    if (!relation) return setErr("Select the relationship.");
    setSaving(true); setErr("");
    try {
      const { newPatient } = await patientsApi.link({
        existingId: anchor.id, name: name.trim(), relation, mobile: number,
        ...identityInput(dob, age, sex),
      });
      onDone(newPatient);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
      setSaving(false);
    }
  };

  return (
    <ModalShell title={`Add person related to ${anchor.name}`} onClose={onClose}>
      <Field label="Name of the patient">
        <input autoFocus value={name} onChange={(e) => { setName(e.target.value); title.onName(e.target.value); }} placeholder="Full name" style={inputSm} />
      </Field>
      <IdentityFields sex={sex} setSex={title.pickSex} dob={dob} setDob={setDob} age={age} setAge={setAge} />
      <div style={{ marginTop: 14 }}>
        <div style={{ ...fieldLabel, marginBottom: 8 }}>
          This patient is {anchor.name}&apos;s&nbsp;:
        </div>
        <RelationRadio value={relation} onChange={setRelation} />
      </div>
      {err && <div style={errBox}>{err}</div>}
      <ModalButtons saving={saving} onSave={save} onClose={onClose} />
    </ModalShell>
  );
}

// ── "No patient on this number — Add New" (image6) ──────────────────────────
function AddNewModal({
  number, onClose, onDone,
}: { number: string; onClose: () => void; onDone: (p: Patient) => void }) {
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [age, setAge] = useState("");
  const [sex, setSex] = useState("");
  const [notOwner, setNotOwner] = useState(false); // number doesn't belong to the patient
  const [ownerName, setOwnerName] = useState("");
  const [ownerSex, setOwnerSex] = useState("");
  const title = useSexFromName(setSex); // Mr / Mrs / Miss / Ms in the name → Sex
  const ownerTitle = useSexFromName(setOwnerSex); // the same for the number owner
  const [relation, setRelation] = useState(""); // owner is patient's <relation>
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  // The patient already created by a Save whose link step then failed. A retry
  // must not create them a second time — it only redoes the link. Forgotten
  // when anything that defines that patient changes (and when the modal
  // closes, which unmounts it).
  const [createdId, setCreatedId] = useState<string | null>(null);
  useEffect(() => { setCreatedId(null); }, [name, dob, age, sex, notOwner, relation]);

  const identity = identityInput(dob, age, sex);

  const save = async () => {
    if (!name.trim()) return setErr("Enter the patient's name.");
    setSaving(true); setErr("");
    try {
      if (!notOwner) {
        const created = await patientsApi.create({ name: name.trim(), mobile: number, ...identity });
        onDone(created);
        return;
      }
      if (!ownerName.trim()) { setErr("Enter the number owner's name."); setSaving(false); return; }
      if (!relation) { setErr("Select the owner's relationship to the patient."); setSaving(false); return; }
      // The treated patient — the number is a relative's, so store it as such.
      let patientId = createdId;
      if (!patientId) {
        const patient = await patientsApi.create({
          name: name.trim(), relativeMobile: number, relativeRelation: relation, ...identity,
        });
        patientId = patient.id;
        setCreatedId(patientId);
      }
      // The number owner becomes a full patient on this number, linked both ways.
      await patientsApi.link({
        existingId: patientId, name: ownerName.trim(), relation, mobile: number, sex: ownerSex || undefined,
      });
      const fresh = await patientsApi.get(patientId);
      onDone(fresh);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Add new patient" onClose={onClose}>
      <Field label="Mobile no">
        <input value={number} readOnly style={{ ...inputSm, background: C.n[100], color: C.n[600] }} />
      </Field>
      <Field label="Name of the patient">
        <input autoFocus value={name} onChange={(e) => { setName(e.target.value); title.onName(e.target.value); }} placeholder="Full name" style={inputSm} />
      </Field>

      <IdentityFields sex={sex} setSex={title.pickSex} dob={dob} setDob={setDob} age={age} setAge={setAge} />

      <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, cursor: "pointer", fontSize: 12, color: C.n[700] }}>
        <input type="checkbox" checked={notOwner} onChange={(e) => setNotOwner(e.target.checked)} style={{ accentColor: C.pri[400], width: 15, height: 15 }} />
        This number does not belong to the patient
      </label>

      {notOwner && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: `0.5px dashed ${C.n[200]}` }}>
          <Field label="Whom this number belongs to">
            <input value={ownerName} onChange={(e) => { setOwnerName(e.target.value); ownerTitle.onName(e.target.value); }} placeholder="Number owner's name" style={inputSm} />
          </Field>
          <div style={{ marginTop: 10, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ flex: "0 0 130px" }}>
              <label data-caption style={fieldLabel}>Their sex</label>
              <select aria-label="Their sex" value={ownerSex} onChange={(e) => ownerTitle.pickSex(e.target.value)} style={{ ...inputSm, cursor: "pointer" }}>
                <option value="">—</option>
                <option>Male</option>
                <option>Female</option>
              </select>
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <div style={{ ...fieldLabel, marginBottom: 8 }}>The owner is the patient&apos;s&nbsp;:</div>
            <RelationRadio value={relation} onChange={setRelation} />
          </div>
        </div>
      )}

      {err && <div style={errBox}>{err}</div>}
      <ModalButtons saving={saving} onSave={save} onClose={onClose} />
    </ModalShell>
  );
}

// ⚕️ Sex + date of birth / age, asked wherever a patient record is CREATED.
//
// Order is the product owner's (new corrections.docx #3): name, then sex, then
// date of birth or age. These decide dosing and reference ranges, and a record
// that starts blank on them tends to stay blank — the prescription header only
// lets a doctor fill what is missing, it does not chase them for it.
//
// All three stay OPTIONAL: an unrecorded sex must stay unrecorded rather than
// be guessed (see "never default a missing sex" in client/CLAUDE.md), and an
// unknown age must not block the doctor from opening the prescription.
//
// Date of birth OR age, not both: a DOB is the better record because it stays
// true, so when one is entered the age box shows what it computes to and stops
// taking input — a manual age typed alongside a DOB would be saved and never
// shown again (`displayAge` prefers the DOB), which is the trap PatientHeader
// already documents.
function IdentityFields({
  sex, setSex, dob, setDob, age, setAge,
}: {
  sex: string; setSex: (v: string) => void;
  dob: string; setDob: (v: string) => void;
  age: string; setAge: (v: string) => void;
}) {
  const fromDob = ageFromDob(dob);
  return (
    <div style={{ marginTop: 10, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
      <div style={{ flex: "0 0 130px" }}>
        <label data-caption style={fieldLabel}>Sex</label>
        <select aria-label="Sex" value={sex} onChange={(e) => setSex(e.target.value)} style={{ ...inputSm, cursor: "pointer" }}>
          <option value="">—</option>
          <option>Male</option>
          <option>Female</option>
          <option>Other</option>
        </select>
      </div>
      <div style={{ flex: "0 0 140px" }}>
        <div style={fieldLabel}>Date of birth</div>
        {/* Text entry, not a native picker: DDMMYY must work here the same as
            everywhere else, and `past` puts an ambiguous 2-digit year in the
            last century rather than the next one (030398 is 1998, not 2098). */}
        <DateField
          value={dob}
          onChange={setDob}
          futureAllowanceYears={YEAR_POLICY.past}
          pastLabel="A date of birth"
          allowEmpty
        />
      </div>
      <div style={{ flex: "0 0 100px" }}>
        <label data-caption style={fieldLabel}>Age</label>
        <input aria-label="Age"
          value={fromDob != null ? String(fromDob) : age}
          onChange={(e) => setAge(e.target.value.replace(/\D/g, "").slice(0, 3))}
          readOnly={fromDob != null}
          inputMode="numeric"
          placeholder="Years"
          title={fromDob != null ? "Computed from the date of birth — clear the date to type an age." : undefined}
          style={fromDob != null ? { ...inputSm, background: C.n[100], color: C.n[600] } : inputSm}
        />
        {fromDob != null && <div style={{ fontSize: 10.5, color: C.pri[600], marginTop: 2 }}>Auto from DOB</div>}
      </div>
    </div>
  );
}

/**
 * Identity → the create/link payload. A DOB wins and the manual age is dropped
 * (it would be dead data). A manual age is stamped with the year it was given
 * in, so it auto-increments instead of freezing at the value typed today.
 */
const identityInput = (dob: string, age: string, sex: string) => {
  if (dob) return { dob, sex: sex || undefined };
  const n = age.trim() ? Number(age) : undefined;
  return { age: n, ageAsOfYear: n != null ? new Date().getFullYear() : undefined, sex: sex || undefined };
};

// ── Small shared pieces ─────────────────────────────────────────────────────
function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useDialog(true, onClose);
  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: scrim, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, fontFamily: font, padding: 16 }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} {...dialog} style={{ background: C.n[0], borderRadius: 14, padding: 22, width: 440, maxWidth: "100%", boxShadow: shadowDialog }}>
        <div style={{ ...dialogTitle, marginBottom: 16 }}>{title}</div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ marginTop: 4 }}>
      <label data-caption style={fieldLabel}>{label}</label>
      {children}
    </div>
  );
}

function RelationRadio({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
      {RELATIONS.map((r) => {
        const on = value === r;
        return (
          <button
            key={r}
            type="button"
            onClick={() => onChange(r)}
            style={{
              padding: "6px 13px", borderRadius: 999, fontSize: 12, fontWeight: on ? 600 : 400,
              cursor: "pointer", fontFamily: font,
              border: `1px solid ${on ? C.pri[400] : C.n[200]}`,
              background: on ? C.pri[50] : C.n[0],
              color: on ? C.pri[600] : C.n[700],
            }}
          >
            {r}
          </button>
        );
      })}
    </div>
  );
}

function ModalButtons({ saving, onSave, onClose }: { saving: boolean; onSave: () => void; onClose: () => void }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
      <button type="button" onClick={onClose} disabled={saving} style={{ ...btnSecondary("md"), ...(saving ? btnDisabled : null) }}>Cancel</button>
      <button type="button" onClick={onSave} disabled={saving} style={{ ...btnPrimary("md"), fontWeight: 600, ...(saving ? btnDisabled : null) }}>{saving ? "Saving…" : "Save"}</button>
    </div>
  );
}

const dropdown: CSSProperties = {
  position: "absolute", top: "100%", left: 0, minWidth: 230, marginTop: 4, zIndex: 50,
  background: C.n[0], border: `0.5px solid ${C.n[200]}`, borderRadius: 10,
  boxShadow: shadowMenu, overflow: "hidden",
};
const rowBtn: CSSProperties = {
  display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1, width: "100%",
  padding: "9px 13px", border: "none", borderBottom: `0.5px solid ${C.n[100]}`,
  background: C.n[0], cursor: "pointer", textAlign: "left", fontFamily: font,
};
const rowAction: CSSProperties = {
  display: "flex", alignItems: "center", width: "100%", padding: "9px 13px", border: "none",
  background: C.pri[50], color: C.pri[700], cursor: "pointer", textAlign: "left",
  fontSize: 12, fontWeight: 500, fontFamily: font,
};
const rowMuted: CSSProperties = { padding: "9px 13px", fontSize: 12, color: C.n[500] };
const rowHeading: CSSProperties = { padding: "7px 13px 4px", fontSize: 11, fontWeight: 600, color: C.n[600], background: C.n[50], borderBottom: `0.5px solid ${C.n[100]}` };
// Family-tree match — info only (no pointer, not a button).
const rowInfo: CSSProperties = {
  display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1, width: "100%",
  padding: "8px 13px", borderBottom: `0.5px solid ${C.n[100]}`, background: C.n[50],
  textAlign: "left", fontFamily: font, cursor: "default",
};
const errBox: CSSProperties = {
  marginTop: 12, fontSize: 12, color: C.danger[800], background: C.danger[50],
  border: `1px solid ${C.danger[100]}`, borderRadius: 8, padding: "8px 12px",
};
