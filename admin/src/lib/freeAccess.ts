// The question asked before an account is made Free — one wording for the account
// list and the account's Profile settings. (Leaving Free is choosing a monthly fee:
// `feeQuestion` in ./subscription.ts.)
export const freeQuestion = (name: string) => ({
  title: `Make ${name}'s account free?`,
  body: "No monthly subscription will be asked: Renew is taken off this doctor's Payment screen, and the account is never warned or turned off for a subscription. SMS are still bought. What the account can do stays decided by its tier, and moving it to another tier keeps it free.",
  confirm: "Make free",
});
