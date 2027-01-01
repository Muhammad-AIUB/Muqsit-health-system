"use client";

// The ℞ pad's `#` writing (physician's sheet, 30/12/2026): `#para` → generics;
// `#<generic>#<company>` → that generic's brands of that company. What is shown
// always belongs to what is typed now: an answer for earlier words is dropped.

import { useEffect, useState } from "react";
import { medicinesApi, type MedicineHit } from "@/lib/api";

interface Found { line: string; generics: string[]; brands: MedicineHit[]; failed: boolean }

export function useHashSearch(line: string): { mode: "generic" | "brand" | null; generics: string[]; brands: MedicineHit[]; note: string } {
  const parts = /^#([^#]*)(?:#(.*))?$/.exec(line);
  const generic = parts?.[1].trim() ?? "";
  const company = parts?.[2]?.trim() ?? "";
  const mode = !parts ? null : parts[2] === undefined ? "generic" : "brand";
  const ready = !!mode && !!generic && (mode === "generic" || !!company);
  const [found, setFound] = useState<Found | null>(null);

  useEffect(() => {
    if (!ready) return;
    let dropped = false;
    const timer = setTimeout(() => {
      const asked = mode === "generic"
        ? medicinesApi.generics(generic).then((generics) => ({ line, generics, brands: [], failed: false }))
        : medicinesApi.brands(generic, company).then((brands) => ({ line, generics: [], brands, failed: false }));
      asked
        .catch(() => ({ line, generics: [], brands: [], failed: true }))
        .then((f) => { if (!dropped) setFound(f); });
    }, 300);
    return () => { dropped = true; clearTimeout(timer); };
  }, [line, ready, mode, generic, company]);

  const now = ready && found?.line === line ? found : null;
  const generics = now?.generics ?? [];
  const brands = now?.brands ?? [];
  let note = "";
  if (now?.failed) note = "The medicines could not be searched. Check the connection and type again.";
  else if (mode === "generic") {
    if (!generic) note = "Type a generic name after #.";
    else if (generics.some((g) => g.toLowerCase() === generic.toLowerCase())) note = "For its trade names, type # and the company, e.g. #beximco";
    else if (now && generics.length === 0) note = "No generic has this name.";
  } else if (mode === "brand") {
    if (!company) note = "Type the company name.";
    else if (now && brands.length === 0) note = "Nothing of this company for this generic. The generic must be the whole name, as the list gives it.";
  }
  return { mode, generics, brands, note };
}
