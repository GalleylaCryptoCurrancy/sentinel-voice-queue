import { action, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";
// @ts-ignore plain JS engine, synced from src/triage.js
import { scoreReport, findDuplicate } from "./triage";

// Partner: Convex — realtime queue. Every visitor subscribes to `queue`;
// a report filed in one browser re-orders the fix queue in all of them.
// Partner: AssemblyAI — pre-recorded speech-to-text REST inside the
// `transcribe` action (key via Convex env ASSEMBLYAI_API_KEY). If no key
// is configured the voice report is parked honestly as "needs-key" —
// the queue never invents a transcript.

const SEEDS = [
  "Unauthenticated remote code execution in production. Anyone can send a crafted request to the public endpoint and get arbitrary code running as the server. I can reproduce it with a proof of concept, curl payload attached. This is urgent, attackers are exploiting it in the wild.",
  "IDOR in the invoice download. I changed the invoice id in the URL and accessed another user account invoice with personal data exposed. Steps to reproduce are simple, any logged in user can read other users records in production.",
  "Stored cross site scripting in profile comments. A stored script payload runs in every visitor browser when they open the profile page. Proof of concept attached, needs a logged in account to post.",
  "CSRF on the email change form. There is no anti csrf token, so a malicious site can change a victim email while they are logged in. Low impact because password confirmation is still required for sensitive changes.",
  "Invoice IDOR again: changing the invoice number in the download URL lets me access another user account invoice and personal data. Any logged in user can read other users records in production, steps to reproduce included.",
];

async function nextSeq(ctx: any) {
  const all = await ctx.db.query("reports").collect();
  return all.reduce((m: number, r: any) => Math.max(m, r.seq), 0) + 1;
}

async function insertScored(ctx: any, text: string, source: string, transcriptSource: string) {
  const r = scoreReport(text);
  const existing = (await ctx.db.query("reports").collect())
    .filter((e: any) => e.status === "queued");
  const dup = findDuplicate(text, existing);
  const now = Date.now();
  const seq = await nextSeq(ctx);
  const id = await ctx.db.insert("reports", {
    seq, title: r.title, transcript: text, score: r.score, band: r.band,
    slaHours: r.slaHours, classes: r.classes, signals: r.signals,
    status: "queued", source, transcriptSource,
    ...(dup ? { duplicateOfSeq: dup.seq, duplicateSimilarity: dup.similarity } : {}),
    createdAt: now, updatedAt: now,
  });
  return { id, seq, score: r.score, band: r.band, duplicateOfSeq: dup?.seq ?? null };
}

// Live fix queue: pending voice reports pinned on top (watch them land),
// then queued reports ordered by Sentinel score, highest risk first.
export const queue = query({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("reports").collect();
    const rank = (r: any) => (r.status === "queued" ? 1 : 0);
    return all
      .sort((a, b) => rank(a) - rank(b) || b.score - a.score || a.seq - b.seq)
      .slice(0, 50)
      .map(({ audioStorageId, ...r }: any) => r);
  },
});

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => ctx.storage.generateUploadUrl(),
});

export const createPending = mutation({
  args: { source: v.string(), audioStorageId: v.optional(v.id("_storage")) },
  handler: async (ctx, { source, audioStorageId }) => {
    const now = Date.now();
    const seq = await nextSeq(ctx);
    const id = await ctx.db.insert("reports", {
      seq, title: "Voice report — transcribing…", transcript: "",
      score: 0, band: "Pending", slaHours: 0, classes: [], signals: [],
      status: "transcribing", source, transcriptSource: "pending",
      ...(audioStorageId ? { audioStorageId } : {}),
      createdAt: now, updatedAt: now,
    });
    return { id, seq };
  },
});

export const finalize = mutation({
  args: { id: v.id("reports"), transcript: v.string(), transcriptSource: v.string() },
  handler: async (ctx, { id, transcript, transcriptSource }) => {
    const self = await ctx.db.get(id);
    if (!self) throw new Error("report not found");
    const r = scoreReport(transcript);
    const existing = (await ctx.db.query("reports").collect())
      .filter((e: any) => e.status === "queued" && e._id !== id);
    const dup = findDuplicate(transcript, existing);
    await ctx.db.patch(id, {
      title: r.title, transcript, score: r.score, band: r.band,
      slaHours: r.slaHours, classes: r.classes, signals: r.signals,
      status: "queued", transcriptSource,
      duplicateOfSeq: dup?.seq, duplicateSimilarity: dup?.similarity,
      updatedAt: Date.now(),
    });
    return { seq: self.seq, score: r.score, band: r.band, duplicateOfSeq: dup?.seq ?? null };
  },
});

export const park = mutation({
  args: { id: v.id("reports"), status: v.string(), title: v.string(), transcriptSource: v.string() },
  handler: async (ctx, { id, status, title, transcriptSource }) => {
    await ctx.db.patch(id, { status, title, transcriptSource, updatedAt: Date.now() });
  },
});

// Text fallback + one-click examples (judges without a mic still play).
export const submitText = action({
  args: { text: v.string(), source: v.string() },
  handler: async (ctx, { text, source }): Promise<any> => {
    const clean = text.trim().slice(0, 4000);
    if (clean.length < 12) throw new Error("Report too short — describe the bug in a sentence or two.");
    const pending: any = await ctx.runMutation(api.voiceApi.createPending, { source });
    return ctx.runMutation(api.voiceApi.finalize, {
      id: pending.id, transcript: clean,
      transcriptSource: source === "example" ? "example" : "text",
    });
  },
});

// Voice path: audio already uploaded to Convex storage by the browser.
// AssemblyAI pre-recorded REST: submit audio_url, poll until completed.
export const transcribe = action({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }): Promise<any> => {
    const pending: any = await ctx.runMutation(api.voiceApi.createPending, {
      source: "voice", audioStorageId: storageId,
    });
    const key = process.env.ASSEMBLYAI_API_KEY;
    if (!key) {
      await ctx.runMutation(api.voiceApi.park, {
        id: pending.id, status: "needs-key",
        title: "Voice report received — awaiting AssemblyAI key",
        transcriptSource: "unavailable-no-key",
      });
      return { seq: pending.seq, needsKey: true };
    }
    try {
      const audioUrl = await ctx.storage.getUrl(storageId);
      if (!audioUrl) throw new Error("uploaded audio not found in storage");
      const submit = await fetch("https://api.assemblyai.com/v2/transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json", authorization: key },
        body: JSON.stringify({ audio_url: audioUrl, language_detection: true }),
      });
      const job: any = await submit.json().catch(() => ({}));
      if (!submit.ok || !job.id) throw new Error(`AssemblyAI submit failed (${submit.status})`);
      const deadline = Date.now() + 150_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const res = await fetch(`https://api.assemblyai.com/v2/transcript/${job.id}`, {
          headers: { authorization: key },
        });
        const data: any = await res.json().catch(() => ({}));
        if (data.status === "completed") {
          const text = String(data.text || "").trim();
          if (!text) throw new Error("AssemblyAI returned an empty transcript");
          const done: any = await ctx.runMutation(api.voiceApi.finalize, {
            id: pending.id, transcript: text.slice(0, 4000), transcriptSource: "assemblyai",
          });
          return { ...done, needsKey: false };
        }
        if (data.status === "error") throw new Error(`AssemblyAI error: ${data.error || "unknown"}`);
      }
      throw new Error("AssemblyAI transcription timed out");
    } catch (e: any) {
      await ctx.runMutation(api.voiceApi.park, {
        id: pending.id, status: "failed",
        title: "Voice report — transcription failed, try again or use text",
        transcriptSource: "assemblyai",
      });
      throw e;
    }
  },
});

// Idempotent demo seed: 5 reports, diverse scores, one deliberate duplicate.
export const seed = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("reports").collect();
    if (existing.length) return { seeded: 0, existing: existing.length };
    for (const text of SEEDS) await insertScored(ctx, text, "seed", "seed");
    return { seeded: SEEDS.length, existing: 0 };
  },
});
