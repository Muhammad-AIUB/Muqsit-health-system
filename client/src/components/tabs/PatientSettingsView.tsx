"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { C } from "@/theme";
import { confirmAction } from "@/lib/dialogs";
import { btnDisabled, btnPrimary, btnSecondary, scrim, shadowDialog, shadowMenu, btnClose, dialogTitle } from "@/theme/styles";
import { useMuqsit } from "@/context/MuqsitContext";
import { useCreatePatient, useUpdatePatient } from "@/hooks/usePatients";
import { useSexFromName } from "@/lib/useSexFromName";
import { patientsApi, uploadImage, type PatientInput } from "@/lib/api";
import { ptInfoToInput } from "@/lib/patientForm";
import type { FamilyMember, PtInfo } from "@/types";
import Pill from "@/components/common/Pill";
import Lock from "@/components/common/Lock";
import DateField from "@/components/common/DateField";
import { isImplausibleDate, YEAR_POLICY } from "@/lib/dateInput";
import { ageFromDob } from "@/lib/age";
import SupervisingDoctors from "./SupervisingDoctors";
import PatientAccessLog from "./PatientAccessLog";
import { IMAGE_ACCEPT } from "@/lib/imageFormats";
import { pressable } from "@/lib/a11y";
import Icon from "@/components/common/Icon";
import EmptyState from "@/components/common/EmptyState";
import { useDialog } from "@/lib/useDialog";

const districts = ["Dhaka","Faridpur","Gazipur","Gopalganj","Kishoreganj","Madaripur","Manikganj","Munshiganj","Narayanganj","Narsingdi","Rajbari","Shariatpur","Tangail","Chattogram","Cox's Bazar","Cumilla","Feni","Brahmanbaria","Noakhali","Lakshmipur","Chandpur","Khagrachhari","Rangamati","Bandarban","Rajshahi","Chapai Nawabganj","Naogaon","Natore","Pabna","Bogura","Sirajganj","Joypurhat","Khulna","Jessore","Satkhira","Narail","Chuadanga","Kushtia","Meherpur","Jhenaidah","Bagerhat","Magura","Barishal","Bhola","Jhalokathi","Pirojpur","Patuakhali","Barguna","Sylhet","Moulvibazar","Sunamganj","Habiganj","Rangpur","Dinajpur","Thakurgaon","Panchagarh","Kurigram","Lalmonirhat","Nilphamari","Gaibandha","Mymensingh","Netrokona","Jamalpur","Sherpur"];
const ethnicities = ["South Asian","Caucasian / European descent","African / African-American","East Asian","Southeast Asian","Middle Eastern / Arab","Native American / Indigenous Peoples","Pacific Islander / Polynesian","Hispanic / Latino","Aboriginal / Indigenous Australian","Jewish (Ashkenazi, Sephardic, Mizrahi)","Mediterranean","Scandinavian / Northern European","Black Caribbean","Mixed Ethnicity (Multiracial)"];
const religions = ["Islam","Hinduism","Christianity","Buddhism","Sikhism","Judaism","Confucianism","Other"];
const QUICK_TAGS: string[] = [];
// One relative, however the list around them was rebuilt: the linked patient
// when there is one, else every field the entry carries (the same identity
// `familyKey` uses in MuqsitContext).
function sameRelative(a: FamilyMember, b: FamilyMember): boolean {
  if (a === b) return true;
  const ia = (a as FamilyMember & { patientId?: unknown }).patientId;
  const ib = (b as FamilyMember & { patientId?: unknown }).patientId;
  if (ia || ib) return ia === ib;
  return a.name === b.name && a.relation === b.relation && a.mobile === b.mobile && a.nid === b.nid && a.sex === b.sex;
}

const RELATIONS = [
  { rel: "Spouse", icon: "♥", autoSex: "" },
  { rel: "Father", icon: "♂", autoSex: "Male" },
  { rel: "Mother", icon: "♀", autoSex: "Female" },
  { rel: "Brother", icon: "♂", autoSex: "Male" },
  { rel: "Sister", icon: "♀", autoSex: "Female" },
  { rel: "Son", icon: "♂", autoSex: "Male" },
  { rel: "Daughter", icon: "♀", autoSex: "Female" },
];

// ── Patient photo (top-left corner of the info form) ─────────
// Uploads to the server and, when editing an existing patient, persists
// the photo on the record immediately.
function PatientPhotoCorner() {
  const { ptInfo, setPtInfo, currentPatientId } = useMuqsit();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // The patient on screen NOW, for an upload that finishes after a switch.
  const currentPatientIdRef = useRef(currentPatientId);
  currentPatientIdRef.current = currentPatientId;

  const onChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // The photo belongs to the patient it was picked for. If the doctor switches
    // patients mid-upload, it must still land on THAT record — and must not
    // appear on the next patient's form, where the next Save would store it.
    const patientId = currentPatientId;
    setBusy(true);
    setErr("");
    try {
      const url = await uploadImage(file);
      if (currentPatientIdRef.current === patientId) setPtInfo((prev) => ({ ...prev, picture: url }));
      if (patientId) await patientsApi.update(patientId, { pictureUrl: url });
    } catch {
      setErr("Upload failed");
    } finally {
      setBusy(false);
    }
  };

  const removePhoto = async () => {
    const patientId = currentPatientId;
    if (!(await confirmAction({ title: "Remove this patient's photo?", confirmLabel: "Remove photo", danger: true }))) return;
    // "This patient" was the one on screen when it was asked. The same rule as
    // the upload above: another patient's form must never be touched.
    if (currentPatientIdRef.current !== patientId) return;
    setBusy(true);
    setErr("");
    try {
      if (patientId) await patientsApi.update(patientId, { pictureUrl: null });
      if (currentPatientIdRef.current === patientId) setPtInfo((prev) => ({ ...prev, picture: null }));
    } catch {
      setErr("Could not remove");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ flexShrink: 0, width: 110, textAlign: "center" }}>
      <div style={{ position: "relative", width: 100, height: 100, margin: "0 auto" }}>
        <label
          style={{
            width: 100, height: 100, borderRadius: 10,
            border: `1.5px dashed ${ptInfo.picture ? C.pri[400] : C.n[300]}`,
            background: ptInfo.picture ? "transparent" : C.n[50],
            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
            cursor: "pointer", overflow: "hidden", boxSizing: "border-box",
          }}
        >
          {ptInfo.picture ? (
            <img src={ptInfo.picture} alt={ptInfo.name || "Patient"} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <>
              <span style={{ fontSize: 22, color: C.n[500], display: "flex" }}>{busy ? "…" : <Icon name="camera" size={22} />}</span>
              <span style={{ fontSize: 10.5, color: C.n[500], marginTop: 2 }}>Upload photo</span>
            </>
          )}
          <input type="file" accept={IMAGE_ACCEPT} style={{ display: "none" }} onChange={onChange} disabled={busy} />
        </label>
        {ptInfo.picture && !busy && (
          <button
            onClick={removePhoto}
            title="Remove photo"
            aria-label="Remove photo"
            style={{
              position: "absolute", top: -8, right: -8,
              width: 22, height: 22, borderRadius: "50%",
              border: `1.5px solid ${C.n[0]}`, background: C.danger[800], color: C.n[0],
              fontSize: 13, lineHeight: 1, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
            }}
          >
            ×
          </button>
        )}
      </div>
      <div style={{ fontSize: 10.5, color: err ? C.danger[800] : C.n[500], marginTop: 4 }}>
        {busy ? "Working…" : err ? err : ptInfo.picture ? "Click to change" : "For identification"}
      </div>
    </div>
  );
}

export default function PatientSettingsView() {
  const {
    ptInfo, setPtInfo, ptSettingsTab, setPtSettingsTab,
    familyMembers, saveFamilyMembers, showFamilyForm, setShowFamilyForm,
    familyRelation, setFamilyRelation, familyForm, setFamilyForm,
    ptName, ptGender, ptPhone, setPtName, setPtAge, setPtGender, setPtPhone,
    setPtAddress, setPtHospitalId,
    currentPatientId, setCurrentPatientId, hmDrugs, watchPatient, can,
    ptEditing: editing, setPtEditing: setEditing,
  } = useMuqsit();
  const familyDialog = useDialog(showFamilyForm, () => setShowFamilyForm(false));

  // ⚕️ Taking a relative off asks first, and the page stays live while it asks.
  // So the answer is applied to the tree as it is THEN, read through this ref —
  // never to the copy the button was drawn with: another device may have added
  // a relative meanwhile, and writing the older list back would drop them.
  const live = useRef({ currentPatientId, familyMembers, saveFamilyMembers });
  live.current = { currentPatientId, familyMembers, saveFamilyMembers };
  const removeRelative = async (fm: FamilyMember, at: number) => {
    const forPatient = currentPatientId;
    if (!(await confirmAction({ title: `Remove ${fm.name || "this member"} (${fm.relation}) from the family tree?`, confirmLabel: "Remove", danger: true }))) return;
    const now = live.current;
    if (now.currentPatientId !== forPatient) return; // asked about another patient
    const idx = now.familyMembers[at] && sameRelative(now.familyMembers[at], fm) ? at : now.familyMembers.findIndex((m) => sameRelative(m, fm));
    if (idx === -1) return; // already gone
    now.saveFamilyMembers(now.familyMembers.filter((_, j) => j !== idx));
  };

  const createPatient = useCreatePatient();
  const updatePatient = useUpdatePatient();
  const saving = createPatient.isPending || updatePatient.isPending;
  const [formMsg, setFormMsg] = useState<{ text: string; ok: boolean } | null>(null);
  // Existing patients open read-only; "Edit" unlocks the fields, "Save" persists
  // and re-locks. A brand-new patient starts editable. The editing flag lives in
  // context (ptEditing) so device mirroring can sync it; re-locking on patient
  // change happens there too.
  const pI = ptInfo;
  const setPi = <K extends keyof PtInfo>(f: K, v: PtInfo[K]) => setPtInfo((prev) => ({ ...prev, [f]: v }));
  // Mr / Mrs / Miss / Ms at the start of the name fills Sex — for a patient
  // being CREATED only; an existing patient's recorded sex is never changed by
  // editing their name.
  const title = useSexFromName((v) => { setPi("sex", v); setPtGender(v); });
  const titleReset = title.reset;
  useEffect(() => { setFormMsg(null); titleReset(); }, [currentPatientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const savePatient = async () => {
    if (!pI.name.trim()) {
      setFormMsg({ text: "Name is required", ok: false });
      return;
    }
    const input = ptInfoToInput({ ...pI, age: piAge || pI.age });
    try {
      if (currentPatientId) {
        await updatePatient.mutateAsync({ id: currentPatientId, input });
      } else {
        const created = await createPatient.mutateAsync(input);
        setCurrentPatientId(created.id);
        // Carry over anything entered before the patient existed (family tree,
        // health-monitoring ticks, watch flag) — their per-change PATCHes
        // no-op without a patient id. Non-fatal.
        const carryOver: Partial<PatientInput> = {};
        if (familyMembers.length) carryOver.familyMembers = familyMembers;
        if (hmDrugs.size) carryOver.hmSelectedDrugs = Array.from(hmDrugs);
        if (watchPatient) carryOver.watched = true;
        if (Object.keys(carryOver).length) {
          await patientsApi.update(created.id, carryOver).catch(() => {});
        }
      }
      // Mirror the saved patient into the (locked) prescription header so it
      // auto-fills from Patient Settings.
      if (pI.name) setPtName(pI.name);
      if (piAge || pI.age) setPtAge(piAge || pI.age);
      // Unconditional: clearing the sex here must clear it in the header too,
      // and `if (pI.sex)` silently kept the old value on screen.
      setPtGender(pI.sex);
      if (pI.mobile) setPtPhone(pI.mobile);
      setPtAddress(pI.fullAddress);
      setPtHospitalId(pI.hospitalId);
      setEditing(false); // re-lock after a successful save
      setFormMsg({ text: currentPatientId ? "Patient updated!" : "Patient created!", ok: true });
    } catch (e) {
      setFormMsg({ text: e instanceof Error ? e.message : "Save failed", ok: false });
    }
  };

  // Calendar age, the same helper the header and the patient list use. Dividing
  // the elapsed milliseconds by 365.25 days looks equivalent and is not: leap
  // days accumulate, so someone born 27 Jul 1996 read 29 here on their 30th
  // birthday while every other screen said 30. Age drives dosing — one function.
  const computeAge = (dob: string) => {
    const a = ageFromDob(dob);
    return a == null ? "" : String(a);
  };
  const piAge = computeAge(pI.dob);

  const piLbl: CSSProperties = { display: "block", fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 };
  const piInp: CSSProperties = { width: "100%", padding: "8px 10px", borderRadius: 6, fontSize: 13, border: "1px solid " + C.n[300], outline: "none", background: C.n[0], color: C.n[900], boxSizing: "border-box", fontFamily: "inherit" };
  const piSel: CSSProperties = Object.assign({}, piInp, { padding: "8px 6px" });
  const piRow: CSSProperties = { display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" };
  const psTabStyle = (id: string): CSSProperties => ({ padding: "6px 16px", borderRadius: 7, border: "none", cursor: ptSettingsTab === "security" && id === "security" ? "not-allowed" : "pointer", fontSize: 12, background: ptSettingsTab === id ? C.info[50] : "transparent", color: ptSettingsTab === id ? C.info[800] : C.n[600], fontWeight: ptSettingsTab === id ? 500 : 400, fontFamily: "inherit", opacity: id === "security" ? 0.5 : 1 });
  const filteredDistricts = districts.filter((d) => !pI.district || d.toLowerCase().indexOf(pI.district.toLowerCase()) >= 0);

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, rowGap: 6, marginBottom: 16, borderBottom: "0.5px solid " + C.n[200], paddingBottom: 8 }}>
        <button onClick={() => setPtSettingsTab("info")} style={psTabStyle("info")}>Patient information</button>
        <button onClick={() => {}} style={psTabStyle("security")} title="Coming soon">Data security level</button>
        <button onClick={() => setPtSettingsTab("doctors")} style={psTabStyle("doctors")}>Supervising doctor list</button>
        <button onClick={() => setPtSettingsTab("family")} style={psTabStyle("family")}>Family tree</button>
        <button onClick={() => setPtSettingsTab("access")} style={psTabStyle("access")}>Access log</button>
      </div>

      {ptSettingsTab === "info" && (
        <Lock locked={!can("pt.info")}><div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <div style={{ fontSize: 14, fontWeight: 500 }}>Patient information</div>
            <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, fontWeight: 600, background: currentPatientId ? C.info[50] : C.pri[50], color: currentPatientId ? C.info[800] : C.pri[600] }}>
              {currentPatientId ? "Editing existing" : "New patient"}
            </span>
          </div>
          <div style={{ background: C.n[0], border: "0.5px solid " + C.n[200], borderRadius: 10, padding: 16, display: "flex", flexWrap: "wrap", gap: 16, rowGap: 12, alignItems: "flex-start" }}>
            {/* Photo lives OUTSIDE the disabled fieldset so it can be uploaded any
                time (it saves immediately, independent of the Edit/Save flow). */}
            <PatientPhotoCorner />
            {/* Read mode is "locked", not "faded". The whole form used to sit at 60%
                opacity until Edit was pressed, which put the patient's own name,
                mobile and age at about 4.4:1 on the screen they are READ from far
                more often than they are changed. The boxes go grey like the locked
                boxes of the patient header and the text stays at full strength
                (.read-form in globals.css). */}
            <fieldset disabled={!editing} className="read-form" style={{ flex: 1, minWidth: 0, border: "none", margin: 0, padding: 0 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={piRow}>
                  <div style={{ flex: "1 1 200px" }}><label data-caption style={piLbl}>Name *</label><input aria-label="Name" style={piInp} value={pI.name} onChange={(e) => { setPi("name", e.target.value); if (!currentPatientId) title.onName(e.target.value); }} placeholder="Full name" /></div>
                  <div style={{ flex: "1 1 160px" }}><label data-caption style={piLbl}>Hospital ID</label><input aria-label="Hospital ID" style={piInp} value={pI.hospitalId} onChange={(e) => setPi("hospitalId", e.target.value)} placeholder="Hospital ID" /></div>
                  <div style={{ flex: "0 0 140px" }}>
                    <div style={piLbl}>Date of birth</div>
                    {/* Text entry, not a native picker: DDMMYY must work here the
                        same as in the prescription header. `past` also forbids a
                        future birth date outright. */}
                    <DateField
                      value={pI.dob}
                      onChange={(iso) => { setPi("dob", iso); setPtAge(computeAge(iso)); }}
                      futureAllowanceYears={YEAR_POLICY.past}
                      pastLabel="A date of birth"
                      // Optional: a patient may carry a manual age instead, and
                      // a wrong date of birth has to be removable.
                      allowEmpty
                      style={piInp}
                      hint={
                        // A record saved before the century fix can hold a future
                        // DOB. Say so; never rewrite it behind the doctor's back.
                        isImplausibleDate(pI.dob ? new Date(pI.dob) : null, YEAR_POLICY.past) ? (
                          <div
                            style={{ fontSize: 10.5, color: C.warn[600], marginTop: 2, lineHeight: 1.3 }}
                            title="Recorded date of birth is in the future. Please correct it."
                          >
                            ⚠ Recorded date is in the future
                          </div>
                        ) : null
                      }
                    />
                  </div>
                  <div style={{ flex: "0 0 70px" }}><label data-caption style={piLbl}>Age *</label><input aria-label="Age" style={piInp} value={piAge || pI.age} onChange={(e) => { setPi("age", e.target.value); if (!pI.dob) setPtAge(e.target.value); }} placeholder="Auto" />{piAge && <div style={{ fontSize: 10.5, color: C.pri[600], marginTop: 2 }}>Auto from DOB</div>}</div>
                  <div style={{ flex: "0 0 100px" }}><label data-caption style={piLbl}>Sex *</label><select aria-label="Sex" style={piSel} value={pI.sex} onChange={(e) => title.pickSex(e.target.value)}><option value="">—</option><option>Male</option><option>Female</option><option>Other</option></select></div>
                </div>
                <div style={piRow}>
                  <div style={{ flex: "1 1 200px" }}><label data-caption style={piLbl}>Ethnicity</label><select aria-label="Ethnicity" style={piSel} value={pI.ethnicity} onChange={(e) => setPi("ethnicity", e.target.value)}><option value="">Select ethnicity…</option>{ethnicities.map((e) => <option key={e}>{e}</option>)}</select></div>
                  <div style={{ flex: "1 1 150px" }}><label data-caption style={piLbl}>Religion</label><select aria-label="Religion" style={piSel} value={pI.religion} onChange={(e) => setPi("religion", e.target.value)}><option value="">—</option>{religions.map((r) => <option key={r}>{r}</option>)}</select></div>
                  <div style={{ flex: "0 0 130px" }}><label data-caption style={piLbl}>Blood group &amp; Rh</label><select aria-label="Blood group & Rh" style={piSel} value={pI.bloodGroup} onChange={(e) => setPi("bloodGroup", e.target.value)}><option value="">—</option><option>A+</option><option>A-</option><option>B+</option><option>B-</option><option>AB+</option><option>AB-</option><option>O+</option><option>O-</option><option>Other</option></select></div>
                </div>
              </div>

            <div style={{ fontSize: 11, fontWeight: 500, color: C.n[800], marginBottom: 8, marginTop: 4, paddingBottom: 4, borderBottom: "0.5px solid " + C.n[200] }}>Contact numbers</div>
            <div style={piRow}>
              <div style={{ flex: "1 1 160px" }}><label data-caption style={piLbl}>Patient mobile * (11 digit)</label><input aria-label="Patient mobile (11 digit)" style={piInp} value={pI.mobile} onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); if (v.length <= 11) { setPi("mobile", v); setPtPhone(v); } }} placeholder="01XXXXXXXXX" maxLength={11} />{pI.mobile && pI.mobile.length !== 11 && <div style={{ fontSize: 10.5, color: C.danger[800], marginTop: 2 }}>Must be 11 digits</div>}</div>
              <div style={{ flex: "1 1 160px" }}><label data-caption style={piLbl}>NID number</label><input aria-label="NID number" style={piInp} value={pI.nid} onChange={(e) => setPi("nid", e.target.value.replace(/\D/g, ""))} placeholder="National ID" /></div>
              <div style={{ flex: "1 1 160px" }}><label data-caption style={piLbl}>Spouse mobile (11 digit)</label><input aria-label="Spouse mobile (11 digit)" style={piInp} value={pI.spouseMobile} onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); if (v.length <= 11) setPi("spouseMobile", v); }} placeholder="01XXXXXXXXX" maxLength={11} /></div>
            </div>
            <div style={piRow}>
              <div style={{ flex: "1 1 160px" }}><label data-caption style={piLbl}>1st degree relative mobile *</label><input aria-label="1st degree relative mobile" style={piInp} value={pI.relativeMobile} onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); if (v.length <= 11) setPi("relativeMobile", v); }} placeholder="01XXXXXXXXX" maxLength={11} /></div>
              <div style={{ flex: "1 1 200px" }}><label data-caption style={piLbl}>Relation</label><select aria-label="Relation" style={piSel} value={pI.relativeRelation} onChange={(e) => setPi("relativeRelation", e.target.value)}><option value="">Select relation…</option><option>Father</option><option>Mother</option><option>Sister</option><option>Brother</option><option>Son</option><option>Daughter</option></select></div>
            </div>

            <div style={{ fontSize: 11, fontWeight: 500, color: C.n[800], marginBottom: 8, marginTop: 4, paddingBottom: 4, borderBottom: "0.5px solid " + C.n[200] }}>Financial</div>
            <div style={piRow}>
              <div style={{ flex: "1 1 200px" }}><div style={piLbl}>Patient&apos;s / attendant&apos;s monthly income</div><div style={{ position: "relative" }}><span aria-hidden style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 13, color: C.n[500], pointerEvents: "none" }}>৳</span><input aria-label="Monthly income in taka" style={{ ...piInp, paddingLeft: 26 }} value={pI.monthlyIncome || ""} onChange={(e) => setPi("monthlyIncome", e.target.value.replace(/[^0-9]/g, ""))} placeholder="e.g. 25000" /></div></div>
            </div>

            <div style={{ fontSize: 11, fontWeight: 500, color: C.n[800], marginBottom: 8, marginTop: 4, paddingBottom: 4, borderBottom: "0.5px solid " + C.n[200] }}>Address</div>
            <div style={piRow}>
              <div style={{ flex: "1 1 200px", position: "relative" }}>
                <label data-caption style={piLbl}>District (type to search)</label>
                <input aria-label="District (type to search)" style={piInp} value={pI.district} onChange={(e) => setPi("district", e.target.value)} placeholder="Start typing district..." />
                {pI.district && pI.district.length > 0 && filteredDistricts.length > 0 && filteredDistricts.length < 10 && !districts.includes(pI.district) && (
                  <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: C.n[0], border: "0.5px solid " + C.n[200], borderRadius: 6, maxHeight: 150, overflowY: "auto", zIndex: 10, boxShadow: shadowMenu }}>
                    {filteredDistricts.map((d) => (
                      <div key={d} onClick={() => setPi("district", d)} {...pressable()} style={{ padding: "6px 10px", fontSize: 11, cursor: "pointer", borderBottom: "0.5px solid " + C.n[100] }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = C.pri[50]; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>{d}</div>
                    ))}
                  </div>
                )}
              </div>
              <div style={{ flex: "2 1 300px" }}><label data-caption style={piLbl}>Full address</label><input aria-label="Full address" style={piInp} value={pI.fullAddress} onChange={(e) => setPi("fullAddress", e.target.value)} placeholder="House, Road, Area, Upazila..." /></div>
            </div>

            <div style={{ fontSize: 11, fontWeight: 500, color: C.n[800], marginBottom: 8, marginTop: 4, paddingBottom: 4, borderBottom: "0.5px solid " + C.n[200] }}>Tags</div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, color: C.n[600], marginBottom: 6 }}>Add tags to categorize this patient (e.g., VIP, Chronic, Elderly, Diabetic, Follow-up)</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                {(pI.tags || []).map((tag, i) => (
                  <span key={i} style={{ fontSize: 11, color: C.pri[600], background: C.pri[50], padding: "4px 8px 4px 10px", borderRadius: 6, display: "inline-flex", alignItems: "center", gap: 5, border: "0.5px solid " + C.pri[100] }}>
                    {tag}
                    <button aria-label="Remove tag" onClick={() => setPi("tags", (pI.tags || []).filter((_, idx) => idx !== i))} style={{ background: "none", border: "none", color: C.pri[400], cursor: "pointer", fontSize: 13, padding: 0, lineHeight: 1 }}>×</button>
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input id="tagInput" placeholder="Type a tag and press Enter..." onKeyDown={(e) => {
                  if (e.key === "Enter" && e.currentTarget.value.trim()) {
                    const newTag = e.currentTarget.value.trim();
                    if (!(pI.tags || []).includes(newTag)) setPi("tags", (pI.tags || []).concat([newTag]));
                    e.currentTarget.value = "";
                  }
                }} style={piInp} />
                <button onClick={() => {
                  const inp = document.getElementById("tagInput") as HTMLInputElement | null;
                  if (inp && inp.value.trim()) {
                    const newTag = inp.value.trim();
                    if (!(pI.tags || []).includes(newTag)) setPi("tags", (pI.tags || []).concat([newTag]));
                    inp.value = "";
                  }
                }} style={btnPrimary("sm")}>Add tag</button>
              </div>
              {/* Quick tag suggestions */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
                {QUICK_TAGS.map((st) => {
                  const already = (pI.tags || []).includes(st);
                  return (
                    <button key={st} onClick={() => { if (!already) setPi("tags", (pI.tags || []).concat([st])); }}
                      style={{ padding: "3px 10px", borderRadius: 5, fontSize: 10.5, cursor: already ? "default" : "pointer",
                        border: "0.5px solid " + (already ? C.pri[400] : C.n[200]),
                        background: already ? C.pri[50] : C.n[50],
                        color: already ? C.pri[600] : C.n[600],
                        opacity: already ? 0.5 : 1, fontFamily: "inherit",
                      }}>{already ? "✓ " : ""}{st}</button>
                  );
                })}
              </div>
            </div>

            </fieldset>
            <div style={{ display: "flex", gap: 12, marginTop: 8, alignItems: "center" }}>
              {currentPatientId && (
                <button onClick={() => { setEditing(true); setFormMsg(null); }} disabled={editing} style={{ ...btnSecondary("md"), ...(editing ? { ...btnDisabled, cursor: "default" } : { color: C.info[800] }) }}>
                  Edit
                </button>
              )}
              <button onClick={savePatient} disabled={saving || !editing} style={{ ...btnPrimary("md"), ...((saving || !editing) ? btnDisabled : null) }}>
                {saving ? "Saving…" : "Save"}
              </button>
              {formMsg && (
                <span style={{ fontSize: 12, fontWeight: 500, color: formMsg.ok ? C.ok[600] : C.danger[800] }}>{formMsg.text}</span>
              )}
            </div>
          </div>
        </div></Lock>
      )}

      {ptSettingsTab === "security" && (
        <div style={{ textAlign: "center", padding: 50, color: C.n[500] }}>
          <div style={{ fontSize: 28, marginBottom: 8, opacity: 0.4 }}>⊛</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: C.n[800] }}>Data security level</div>
          <div style={{ fontSize: 12, marginTop: 4 }}>This feature is currently disabled and will be available in a future update.</div>
        </div>
      )}

      {ptSettingsTab === "access" && <PatientAccessLog patientId={currentPatientId} />}

      {ptSettingsTab === "doctors" && (
        <Lock locked={!can("pt.doctors")}><div>
          <SupervisingDoctors />
        </div></Lock>
      )}

      {ptSettingsTab === "family" && (
        <Lock locked={!can("pt.family")}><div>
          <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 12 }}>Family tree</div>

          {/* Patient info summary */}
          <div style={{ background: C.pri[50], border: "0.5px solid " + C.pri[100], borderRadius: 10, padding: 14, marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: C.pri[600], textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>Patient</div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12 }}>
              <div><span style={{ color: C.n[600] }}>Name: </span><span style={{ fontWeight: 500 }}>{ptName || "—"}</span></div>
              <div><span style={{ color: C.n[600] }}>Mobile: </span><span style={{ fontWeight: 500 }}>{ptPhone || "—"}</span></div>
              <div><span style={{ color: C.n[600] }}>NID: </span><span style={{ fontWeight: 500 }}>{pI.nid || "—"}</span></div>
              <div><span style={{ color: C.n[600] }}>Sex: </span><span style={{ fontWeight: 500 }}>{ptGender}</span></div>
            </div>
          </div>

          {/* Add relation buttons */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
            {RELATIONS.map((r) => (
              <button key={r.rel} onClick={() => {
                setFamilyRelation(r.rel);
                setFamilyForm({ name: "", mobile: "", nid: "", sex: r.autoSex });
                setShowFamilyForm(true);
              }} style={btnSecondary("sm")}>
                <span style={{ fontSize: 13 }}>{r.icon}</span> Add {r.rel.toLowerCase()}
              </button>
            ))}
          </div>

          {/* Family member list */}
          <div style={{ background: C.n[0], border: "0.5px solid " + C.n[200], borderRadius: 10, padding: familyMembers.length > 0 ? "4px 16px" : 16 }}>
            {familyMembers.length === 0 && (
              <EmptyState compact icon="users" title="No family members added yet" hint="Use the buttons above to add one." />
            )}
            {familyMembers.map((fm, i) => {
              const relColors: Record<string, { bg: string; fg: string }> = {
                Spouse: { bg: C.danger[50], fg: C.danger[800] },
                Father: { bg: C.info[50], fg: C.info[800] },
                Mother: { bg: C.ok[50], fg: C.ok[600] },
                Brother: { bg: C.info[50], fg: C.info[800] },
                Sister: { bg: C.ok[50], fg: C.ok[600] },
                Son: { bg: C.warn[50], fg: C.warn[800] },
                Daughter: { bg: C.warn[50], fg: C.warn[800] },
              };
              const rc = relColors[fm.relation] || { bg: C.n[100], fg: C.n[800] };
              return (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: i < familyMembers.length - 1 ? "0.5px solid " + C.n[200] : "none" }}>
                  <div style={{ width: 36, height: 36, borderRadius: "50%", background: rc.bg, color: rc.fg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 500 }}>
                    {fm.name.charAt(0)}{fm.name.indexOf(" ") > 0 ? fm.name.charAt(fm.name.indexOf(" ") + 1) : ""}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{fm.name}</div>
                    <div style={{ fontSize: 11, color: C.n[600] }}>{fm.sex}{fm.mobile ? " · " + fm.mobile : ""}{fm.nid ? " · NID: " + fm.nid : ""}</div>
                  </div>
                  <Pill bg={rc.bg} fg={rc.fg}>{fm.relation}</Pill>
                  <button title="Remove from family tree" onClick={() => removeRelative(fm, i)}
                    style={{ background: "none", border: "none", color: C.n[500], cursor: "pointer", fontSize: 14, padding: "2px 6px" }}>×</button>
                </div>
              );
            })}
          </div>

          {/* Add family member modal */}
          {showFamilyForm && (
            <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, padding: 16, background: scrim, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}
              onClick={() => setShowFamilyForm(false)}>
              <div role="dialog" aria-modal="true" aria-label="Add family member" {...familyDialog} onClick={(e) => e.stopPropagation()} style={{ width: "min(460px, 100%)", maxWidth: "100%", maxHeight: "100%", background: C.n[0], borderRadius: 14, border: "0.5px solid " + C.n[200], boxShadow: shadowDialog, overflowX: "hidden", overflowY: "auto" }}>
                <div style={{ padding: "16px 20px", borderBottom: "0.5px solid " + C.n[200], display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <div>
                    <div style={{ ...dialogTitle }}>Add {familyRelation.toLowerCase()}</div>
                    <div style={{ fontSize: 11, color: C.n[500], marginTop: 2 }}>Fill in the details below</div>
                  </div>
                  <button aria-label="Close" onClick={() => setShowFamilyForm(false)} style={btnClose}>×</button>
                </div>
                <div style={{ padding: "16px 20px" }}>
                  <div style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", marginBottom: 4 }}>Name</div>
                    <input aria-label="Name" value={familyForm.name} onChange={(e) => setFamilyForm(Object.assign({}, familyForm, { name: e.target.value }))}
                      placeholder="Full name" style={{ width: "100%", padding: "8px 10px", borderRadius: 6, fontSize: 12, border: "1px solid " + C.n[300], outline: "none", boxSizing: "border-box", fontFamily: "inherit", color: C.n[900] }} />
                  </div>
                  <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", marginBottom: 4 }}>Mobile (11 digit)</div>
                      <input aria-label="Mobile (11 digit)" value={familyForm.mobile} onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); if (v.length <= 11) setFamilyForm(Object.assign({}, familyForm, { mobile: v })); }}
                        placeholder="01XXXXXXXXX" maxLength={11} style={{ width: "100%", padding: "8px 10px", borderRadius: 6, fontSize: 12, border: "1px solid " + C.n[300], outline: "none", boxSizing: "border-box", fontFamily: "inherit", color: C.n[900] }} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", marginBottom: 4 }}>NID number</div>
                      <input aria-label="NID number" value={familyForm.nid} onChange={(e) => setFamilyForm(Object.assign({}, familyForm, { nid: e.target.value.replace(/\D/g, "") }))}
                        placeholder="National ID" style={{ width: "100%", padding: "8px 10px", borderRadius: 6, fontSize: 12, border: "1px solid " + C.n[300], outline: "none", boxSizing: "border-box", fontFamily: "inherit", color: C.n[900] }} />
                    </div>
                  </div>
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: C.n[600], textTransform: "uppercase", marginBottom: 4 }}>Sex {familyForm.sex && <span style={{ fontSize: 10.5, color: C.pri[600], fontWeight: 400 }}>(auto-set from relation)</span>}</div>
                    <select value={familyForm.sex} onChange={(e) => setFamilyForm(Object.assign({}, familyForm, { sex: e.target.value }))}
                      style={{ width: "100%", padding: "8px 6px", borderRadius: 6, fontSize: 12, border: "1px solid " + C.n[300], outline: "none", boxSizing: "border-box", fontFamily: "inherit", color: C.n[900] }}>
                      <option value="">Select</option><option>Male</option><option>Female</option><option>Other</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 20px", borderTop: "0.5px solid " + C.n[200], background: C.n[50] }}>
                  <button onClick={() => setShowFamilyForm(false)} style={btnSecondary("md")}>Cancel</button>
                  <button onClick={() => {
                    if (familyForm.name.trim()) {
                      saveFamilyMembers(familyMembers.concat([Object.assign({}, familyForm, { relation: familyRelation })]));
                      setShowFamilyForm(false);
                    }
                  }} style={btnPrimary("md")}>Add {familyRelation.toLowerCase()}</button>
                </div>
              </div>
            </div>
          )}
        </div></Lock>
      )}
    </div>
  );
}
