// The lists of the console, in the order the sidebar shows them.
export const NAV = [
  { id: "premium", label: "Premium accounts" },
  { id: "primary", label: "Primary accounts" },
  { id: "secondary", label: "Secondary accounts" },
  { id: "trash", label: "Trash" },
  { id: "payments", label: "SMS payments" },
] as const;
export type NavId = (typeof NAV)[number]["id"];

// Which list is open is kept in the address (`/?tab=trash`), so that Back from an
// account's page — and a reload — return to the same list instead of Primary.
export const navFromUrl = (): NavId => {
  if (typeof window === "undefined") return "primary";
  const id = new URLSearchParams(window.location.search).get("tab");
  return NAV.some((n) => n.id === id) ? (id as NavId) : "primary";
};
