import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// One deployment serves both BUILD BREAK entries (Week 2 gate board stays
// live untouched) and the Week 3 voice queue.
export default defineSchema({
  // Week 2 — Bounty Gate Live (unchanged)
  entries: defineTable({
    url: v.string(),
    title: v.string(),
    score: v.number(),
    verdict: v.string(),
    signals: v.array(v.object({
      id: v.string(), label: v.string(), hit: v.boolean(),
      points: v.number(), reason: v.string(),
    })),
    source: v.string(), // "firecrawl" | "direct"
    votes: v.number(),
    createdAt: v.number(),
  }).index("by_url", ["url"]),

  // Week 3 — Sentinel Voice Queue
  reports: defineTable({
    seq: v.number(), // human number shown as #n
    title: v.string(),
    transcript: v.string(),
    score: v.number(), // 0-100 deterministic Sentinel score
    band: v.string(), // Critical | High | Medium | Low | Pending
    slaHours: v.number(),
    classes: v.array(v.object({ id: v.string(), label: v.string() })),
    signals: v.array(v.object({ signal: v.string(), points: v.number() })),
    status: v.string(), // "transcribing" | "queued" | "needs-key" | "failed"
    source: v.string(), // "voice" | "text" | "example" | "seed"
    transcriptSource: v.string(), // "assemblyai" | "text" | "example" | "seed" | "pending" | "unavailable-no-key"
    duplicateOfSeq: v.optional(v.number()),
    duplicateSimilarity: v.optional(v.number()),
    audioStorageId: v.optional(v.id("_storage")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_seq", ["seq"]),
});
