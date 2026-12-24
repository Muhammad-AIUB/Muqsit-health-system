import { C } from "./styles";

// The "MHS+" tile — one brand mark for the login screen and the sidebar.
export function BrandMark({ size }: { size: number }) {
  return (
    <div style={{ width: size, height: size, borderRadius: Math.round(size / 4.5), background: C.pri, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: Math.round(size * 0.3), fontWeight: 700, letterSpacing: "-0.02em", flexShrink: 0 }}>
      MHS+
    </div>
  );
}
