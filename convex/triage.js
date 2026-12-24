// Sentinel deterministic risk scoring — ported/adapted from the Sentinel
// triage engine (12 vulnerability classes, exposure signals, SLA per class).
// Pure functions, no imports: same transcript in -> same score out, always.
// Judgment lives in code, not a model. Synced copy lives in convex/triage.js
// (Convex bundles only convex/).

export const VULN_CLASSES = [
  { id: 'rce', label: 'Remote code execution', weight: 34, slaHours: 24,
    patterns: [/remote code execution/i, /\brce\b/i, /command injection/i, /code injection/i, /arbitrary code/i, /shell upload/i] },
  { id: 'auth-bypass', label: 'Authentication bypass', weight: 32, slaHours: 24,
    patterns: [/auth(entication)? bypass/i, /bypass(es|ing)? (login|auth)/i, /unauthenticated (access|admin|endpoint)/i, /without (logging in|authentication)/i, /session fixation/i, /token forgery/i, /jwt (none|alg|forg)/i] },
  { id: 'priv-esc', label: 'Privilege escalation / broken access control', weight: 28, slaHours: 48,
    patterns: [/privilege escalation/i, /\bidor\b/i, /insecure direct object/i, /broken access control/i, /horizontal(ly)? (access|escalation)/i, /other users?' (data|account|records)/i, /access (another|any) (user|account|tenant)/i, /tenant (isolation|escape|cross)/i, /change (the )?(user|account|invoice|order) (id|number)/i] },
  { id: 'sqli', label: 'SQL / NoSQL injection', weight: 30, slaHours: 24,
    patterns: [/sql injection/i, /\bsqli\b/i, /nosql injection/i, /union select/i, /injection in (the )?(search|query|filter)/i] },
  { id: 'ssrf', label: 'SSRF', weight: 26, slaHours: 48,
    patterns: [/\bssrf\b/i, /server[- ]side request forgery/i, /metadata (endpoint|service|169\.254)/i, /internal (service|endpoint) (access|reachable)/i] },
  { id: 'xss', label: 'Cross-site scripting (XSS)', weight: 20, slaHours: 72,
    patterns: [/\bxss\b/i, /cross[- ]site scripting/i, /stored (script|payload)/i, /script injection/i, /dom[- ]based/i, /script (runs|executes) in/i] },
  { id: 'data-exposure', label: 'Sensitive data exposure', weight: 26, slaHours: 48,
    patterns: [/data (leak|exposure|breach)/i, /\bpii\b/i, /personal data (exposed|leaked|visible)/i, /passwords? (in plain|plaintext|exposed|leaked)/i, /api keys? (exposed|leaked|in (the )?(repo|client|bundle))/i, /secret(s)? (exposed|leaked|committed)/i, /public(ly)? (accessible|exposed) (bucket|database|backup)/i] },
  { id: 'payment', label: 'Payment / financial integrity', weight: 28, slaHours: 24,
    patterns: [/payment (bypass|manipulation|tampering)/i, /price (manipulation|tampering)/i, /free (checkout|order|subscription)/i, /refund (abuse|fraud|loop)/i, /double[- ]spend/i, /balance (manipulation|inflation)/i, /coupon (abuse|stacking)/i, /checkout (for )?(zero|0|free)/i] },
  { id: 'csrf', label: 'CSRF', weight: 16, slaHours: 120,
    patterns: [/\bcsrf\b/i, /cross[- ]site request forgery/i] },
  { id: 'dos', label: 'Denial of service', weight: 16, slaHours: 120,
    patterns: [/denial of service/i, /\bdos\b/i, /resource exhaustion/i, /crash(es)? the (server|service|app)/i, /unbounded (upload|query|pagination)/i] },
  { id: 'crypto', label: 'Cryptography weakness', weight: 18, slaHours: 120,
    patterns: [/weak (hash|crypto|encryption)/i, /\bmd5\b/i, /\bsha1\b/i, /hardcoded (key|password|secret)/i, /predictable (token|random|session)/i, /insecure random/i] },
  { id: 'upload', label: 'Unsafe file upload', weight: 24, slaHours: 48,
    patterns: [/file upload/i, /upload(ing)? (a )?(shell|executable|php|jsp|aspx)/i, /path traversal/i, /\.\.\//, /directory traversal/i] },
];

const EXPOSURE = [
  { id: 'unauthenticated', label: 'Reachable without authentication', points: 14, patterns: [/unauthenticated/i, /without (an )?account/i, /no (login|auth) (required|needed)/i, /public(ly)? (accessible|endpoint|facing)/i, /anyone can/i] },
  { id: 'internet-facing', label: 'Internet-facing / production', points: 8, patterns: [/production/i, /live (site|environment|system)/i, /internet[- ]facing/i, /in the wild/i, /actively exploited/i] },
  { id: 'actively-exploited', label: 'Exploitation observed', points: 16, patterns: [/actively exploited/i, /exploitation (observed|detected|in progress)/i, /attackers? (are|is) (using|exploiting)/i, /seen in (the )?logs/i] },
  { id: 'poc', label: 'Working proof of concept attached', points: 8, patterns: [/proof of concept/i, /\bpoc\b/i, /steps to reproduce/i, /curl /i, /payload:/i, /reproduce[sd]?:/i, /i (can|was able to) reproduce/i] },
  { id: 'mass-impact', label: 'Mass / all-users impact', points: 10, patterns: [/all users/i, /every (user|account|customer)/i, /mass (assignment|extraction|account)/i, /entire (database|user base)/i, /bulk (export|download)/i] },
  { id: 'admin', label: 'Admin / privileged surface', points: 8, patterns: [/admin (panel|account|endpoint|access)/i, /as an admin/i, /superuser/i, /root access/i, /full admin/i] },
];

// Spoken urgency is a weak signal on purpose: a calm critical still outranks
// a shouted low. Capped at +5.
const URGENCY = [
  { label: 'Reporter flags it urgent/critical', points: 5, patterns: [/\burgent\b/i, /\bcritical\b/i, /fix (this )?(now|immediately|today)/i] },
];

export function scoreReport(text = '') {
  const t = String(text || '');
  const classes = VULN_CLASSES.filter(c => c.patterns.some(p => p.test(t)));
  const exposure = EXPOSURE.filter(e => e.patterns.some(p => p.test(t)));
  let score = 0;
  const signals = [];
  if (classes.length) {
    const top = Math.max(...classes.map(c => c.weight));
    score += top;
    signals.push({ signal: `Vulnerability class: ${classes.map(c => c.label).join(', ')}`, points: top });
    if (classes.length > 1) {
      const extra = Math.min(10, (classes.length - 1) * 5);
      score += extra;
      signals.push({ signal: 'Multiple vulnerability classes', points: extra });
    }
  } else {
    score += 8;
    signals.push({ signal: 'No known vulnerability class matched (needs human classification)', points: 8 });
  }
  for (const e of exposure) { score += e.points; signals.push({ signal: e.label, points: e.points }); }
  for (const u of URGENCY) {
    if (u.patterns.some(p => p.test(t))) { score += u.points; signals.push({ signal: u.label, points: u.points }); }
  }
  // Detail bonus: a report long enough to act on beats a one-liner.
  const words = t.trim().split(/\s+/).filter(Boolean).length;
  if (words >= 40) { score += 5; signals.push({ signal: 'Detailed report (40+ words)', points: 5 }); }
  else if (words >= 18) { score += 3; signals.push({ signal: 'Concrete report (18+ words)', points: 3 }); }

  score = Math.max(0, Math.min(100, score));
  const band = score >= 75 ? 'Critical' : score >= 55 ? 'High' : score >= 35 ? 'Medium' : 'Low';
  const slaHours = classes.length
    ? Math.min(...classes.map(c => c.slaHours))
    : (band === 'Critical' ? 24 : band === 'High' ? 72 : band === 'Medium' ? 168 : 720);
  const firstSentence = t.trim().split(/(?<=[.!?])\s/)[0] || 'Untitled report';
  const title = firstSentence.length > 92 ? firstSentence.slice(0, 89).trimEnd() + '…' : firstSentence;
  return {
    score, band, slaHours, title,
    classes: classes.map(c => ({ id: c.id, label: c.label })),
    signals,
  };
}

const STOP = new Set('the a an and or of to in on for with is are be can when this that from user users issue bug error page app i it my me we you'.split(' '));
export function tokens(s = '') {
  return new Set(String(s).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
}
// Jaccard similarity over content tokens, 0..1 (2dp). Deterministic.
export function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return Math.round((inter / (A.size + B.size - inter)) * 100) / 100;
}
export const DUPLICATE_THRESHOLD = 0.4;
// Best duplicate candidate among existing reports, or null.
export function findDuplicate(text, existing = []) {
  let best = null;
  for (const e of existing) {
    const s = similarity(text, e.transcript || e.title || '');
    if (s >= DUPLICATE_THRESHOLD && (!best || s > best.similarity)) {
      best = { seq: e.seq, similarity: s };
    }
  }
  return best;
}
