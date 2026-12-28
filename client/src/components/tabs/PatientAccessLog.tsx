"use client";

import { useQuery } from "@tanstack/react-query";
import { C } from "@/theme";
import { btnSecondary } from "@/theme/styles";
import { ApiError, patientsApi } from "@/lib/api";
import EmptyState from "@/components/common/EmptyState";

// dd/mm/yyyy and the clock in Bangladesh, whatever the device is set to.
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "numeric", minute: "2-digit", hour12: true,
});

// ⚕️ Who opened this patient's record. The server answers the patient's own
// doctor only; anyone else is told so, never shown an empty list.
export default function PatientAccessLog({ patientId }: { patientId: string | null }) {
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["patient-access-log", patientId],
    queryFn: () => patientsApi.accessLog(patientId as string),
    enabled: !!patientId,
    staleTime: 0,
    // A list kept from an earlier visit to this tab would hide a later opening.
    gcTime: 0,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });

  if (!patientId) return <EmptyState icon="eye" title="No patient is open" hint="Open a patient to see who has opened their record." />;
  if (error) {
    const refused = error instanceof ApiError && error.status === 403;
    return (
      <EmptyState
        icon={refused ? "lock" : "alert"}
        title={refused ? "Not available to you" : "The access log could not be read"}
        hint={refused ? error.message : "This does not mean that nobody opened the record."}
        action={refused ? undefined : <button onClick={() => void refetch()} style={btnSecondary()}>Try again</button>}
      />
    );
  }
  if (isPending) return <div role="status" style={{ padding: 24, fontSize: 13, color: C.n[600] }}>Loading the access log…</div>;

  return (
    <div>
      <div style={{ fontSize: 14, fontWeight: 500, color: C.n[900] }}>Who opened this record</div>
      <div style={{ fontSize: 12, color: C.n[600], margin: "4px 0 12px", lineHeight: 1.5 }}>
        Newest first, up to 200. Opening it again within 30 minutes is not listed twice. Seeing the patient in a list or a search is not recorded.
      </div>
      {data.length === 0 ? (
        <EmptyState icon="eye" title="No openings recorded yet" hint="Only openings since this log was added are kept." />
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, background: C.n[0], border: "0.5px solid " + C.n[200], borderRadius: 10 }}>
          {data.map((v, i) => (
            <li key={v.id} style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "10px 14px", fontSize: 13, color: C.n[900], borderTop: i ? "0.5px solid " + C.n[200] : "none" }}>
              <span style={{ flex: "0 0 180px", color: C.n[600], fontVariantNumeric: "tabular-nums" }}>{clock.format(new Date(v.at))}</span>
              <span style={{ fontWeight: 500 }}>{v.name}</span>
              {v.practice && <span style={{ color: C.n[600] }}>in the practice of {v.practice}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
