// The question asked before the "Free" mark is ticked or unticked — one wording
// for the account list and the account's Profile settings.
export const freeQuestion = (name: string, next: boolean) =>
  next
    ? {
        title: `Make ${name}'s account free?`,
        body: "No monthly subscription will be asked: Renew is taken off this doctor's Payment screen. SMS are still bought. What the account can do stays decided by its tier, and moving it to another tier keeps it free.",
        confirm: "Make free",
      }
    : {
        title: `Stop ${name}'s free access?`,
        body: "Renew will be back on this doctor's Payment screen. Nothing else changes.",
        confirm: "Stop free access",
      };
