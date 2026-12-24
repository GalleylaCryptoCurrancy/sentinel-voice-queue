import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreReport, similarity, findDuplicate, DUPLICATE_THRESHOLD } from "../src/triage.js";

const RCE = "Unauthenticated remote code execution in production. Anyone can send a crafted request to the public endpoint and get arbitrary code running as the server. I can reproduce it with a proof of concept, curl payload attached. This is urgent, attackers are exploiting it in the wild.";
const IDOR = "IDOR in the invoice download. I changed the invoice id in the URL and accessed another user account invoice with personal data exposed. Steps to reproduce are simple, any logged in user can read other users records in production.";
const IDOR_DUP = "Invoice IDOR again: changing the invoice number in the download URL lets me access another user account invoice and personal data. Any logged in user can read other users records in production, steps to reproduce included.";
const CSRF = "CSRF on the email change form. There is no anti csrf token, so a malicious site can change a victim email while they are logged in.";

test("unauthenticated RCE in production scores Critical with 24h SLA", () => {
  const r = scoreReport(RCE);
  assert.ok(r.score >= 75, `score ${r.score}`);
  assert.equal(r.band, "Critical");
  assert.equal(r.slaHours, 24);
  assert.ok(r.classes.some(c => c.id === "rce"));
});

test("IDOR outranks CSRF; bands and SLA follow the class", () => {
  const a = scoreReport(IDOR), b = scoreReport(CSRF);
  assert.ok(a.score > b.score, `${a.score} > ${b.score}`);
  assert.equal(b.band, "Low");
  assert.equal(b.slaHours, 120);
});

test("deterministic: same transcript, same score and signals", () => {
  assert.deepEqual(scoreReport(IDOR), scoreReport(IDOR));
});

test("score is clamped to 0..100 and empty text never scores high", () => {
  const everything = scoreReport(RCE + " " + IDOR + " sql injection ssrf xss payment bypass admin panel all users actively exploited");
  assert.ok(everything.score <= 100);
  const empty = scoreReport("");
  assert.ok(empty.score < 35);
  assert.equal(empty.band, "Low");
});

test("every point is explained by a signal", () => {
  const r = scoreReport(RCE);
  assert.ok(r.signals.length >= 3);
  assert.ok(r.signals.every(s => s.signal && s.points > 0));
});

test("duplicate detection: reworded IDOR matches, unrelated RCE does not", () => {
  assert.ok(similarity(IDOR, IDOR_DUP) >= DUPLICATE_THRESHOLD,
    `sim ${similarity(IDOR, IDOR_DUP)}`);
  assert.ok(similarity(IDOR, RCE) < DUPLICATE_THRESHOLD);
  const dup = findDuplicate(IDOR_DUP, [{ seq: 2, transcript: IDOR }, { seq: 1, transcript: RCE }]);
  assert.equal(dup.seq, 2);
  assert.equal(findDuplicate(RCE, [{ seq: 4, transcript: CSRF }]), null);
});

test("title is the first sentence, truncated", () => {
  assert.equal(scoreReport(IDOR).title, "IDOR in the invoice download.");
  assert.ok(scoreReport("x".repeat(300)).title.length <= 92);
});
