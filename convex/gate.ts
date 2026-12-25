// Synced copy of src/gate.js (Convex bundles only convex/).
// Deterministic bounty gate engine. Judgment lives in code, not a model:
// every signal is a regex/keyword test over the scraped program page,
// each with a fixed weight and a human-readable reason.
const RULES = [
  { id: "reward", label: "Reward stated", weight: 18, good: true,
    test: t => /\$\s?[\d,]+|\b\d[\d,]*\s?(usd|usdc|eur|dollars?)\b|prize pool|total prizes?|rewards? (up to|of) \$?[\d,]+/i.test(t),
    yes: "A concrete reward amount or prize pool is on the page.",
    no: "No reward amount found — vague promises don't pay." },
  { id: "escrow", label: "Escrow / locked funds", weight: 18, good: true,
    test: t => /escrow|funds (are )?locked|prize (is )?funded|on-chain escrow|smart contract holds/i.test(t),
    yes: "Funds appear escrowed/locked before work starts.",
    no: "No escrow mentioned — payout depends on goodwill." },
  { id: "payer", label: "Payer track record", weight: 14, good: true,
    test: t => /paid out|winners announced|previous (winners|round)|hall of fame|payouts? (history|made)/i.test(t),
    yes: "Page shows past winners/payouts — payer has paid before.",
    no: "No payout history visible — payer unproven." },
  { id: "scope", label: "Scope is explicit", weight: 14, good: true,
    test: t => /in scope|out of scope|scope:|eligible (assets|targets)|rules|eligibility/i.test(t),
    yes: "Scope/eligibility is written down — valid work can be eligible.",
    no: "Scope unclear — valid work may still be rejected." },
  { id: "deadline", label: "Deadline stated", weight: 10, good: true,
    test: t => /deadline|closes|ends on|submit (by|before)|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}/i.test(t),
    yes: "A deadline is stated — you can plan the race.",
    no: "No deadline found — could close any time." },
  { id: "kyc", label: "KYC gate", weight: -12, good: false,
    test: t => /\bkyc\b|identity verification|passport|government id/i.test(t) && !/no kyc|without kyc|kyc[- ]free|no identity verification/i.test(t),
    yes: "KYC/identity check required — budget time, or walk away.",
    no: "No KYC gate mentioned." },
  { id: "stake", label: "Stake / deposit / pay-to-enter", weight: -22, good: false,
    test: t => (/\bstak(e|ing)\b|\bdeposit\b|entry fee|pay to (enter|submit|participate)|buy [^.]{0,40}token to/i.test(t)) && !/no (stake|staking|deposit|entry fee)|without (staking|a deposit)|deposit[- ]free|free to (enter|submit|participate)/i.test(t),
    yes: "You must stake/deposit/pay first — classic trap shape.",
    no: "No stake or pay-to-enter found. Free stays free." },
  { id: "card", label: "Credit card required", weight: -10, good: false,
    test: t => /credit card required|add a (credit )?card|billing information/i.test(t) && !/no (credit )?card (required|needed)|without a (credit )?card/i.test(t),
    yes: "A card is required up front.",
    no: "No card requirement mentioned." },
];
export function evaluateGate(text, url = "") {
  const t = String(text || "");
  const signals = RULES.map(r => {
    const hit = r.test(t);
    return { id: r.id, label: r.label, hit, weight: r.weight,
      points: hit ? r.weight : (r.good ? 0 : 6),
      reason: hit ? r.yes : r.no };
  });
  let score = signals.reduce((s, x) => s + x.points, 0);
  score = Math.max(0, Math.min(100, score));
  const verdict = score >= 62 ? "GAS" : score >= 42 ? "CHECK" : "SKIP";
  const title = (t.match(/^#\s+(.+)$/m) || [])[1]?.trim().slice(0, 90)
    || (() => { try { return new URL(url).hostname; } catch { return "Untitled program"; } })();
  return { score, verdict, signals, title };
}
