import { action, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";
// @ts-ignore plain JS engine, synced from src/gate.js
import { evaluateGate } from "./gate";

export const board = query({
  args: {},
  handler: async (ctx) =>
    ctx.db.query("entries").order("desc").take(30),
});

export const byUrl = query({
  args: { url: v.string() },
  handler: async (ctx, { url }) =>
    ctx.db.query("entries").withIndex("by_url", (q) => q.eq("url", url)).first(),
});

export const save = mutation({
  args: {
    url: v.string(), title: v.string(), score: v.number(), verdict: v.string(),
    signals: v.array(v.object({
      id: v.string(), label: v.string(), hit: v.boolean(),
      points: v.number(), reason: v.string(),
    })),
    source: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("entries")
      .withIndex("by_url", (q) => q.eq("url", args.url)).first();
    if (existing) return existing._id;
    return ctx.db.insert("entries", { ...args, votes: 0, createdAt: Date.now() });
  },
});

export const vote = mutation({
  args: { id: v.id("entries") },
  handler: async (ctx, { id }) => {
    const e = await ctx.db.get(id);
    if (e) await ctx.db.patch(id, { votes: e.votes + 1 });
  },
});

// Partner: Firecrawl scrapes the program page to clean markdown.
// Falls back to a direct fetch only if no FIRECRAWL_API_KEY is set,
// and says so in `source` — the board never lies about provenance.
export const analyze = action({
  args: { url: v.string() },
  handler: async (ctx, { url }): Promise<{ cached: boolean }> => {
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new Error("That is not a valid URL."); }
    if (!["http:", "https:"].includes(parsed.protocol) ||
        /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(parsed.hostname))
      throw new Error("Only public http(s) program pages can be gated.");
    const cached = await ctx.runQuery(api.gateApi.byUrl, { url });
    if (cached) return { cached: true };
    let text = "", source = "direct";
    const key = process.env.FIRECRAWL_API_KEY;
    if (key) {
      const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
      });
      const data: any = await res.json().catch(() => ({}));
      text = data?.data?.markdown ?? "";
      if (text) source = "firecrawl";
    }
    if (!text) {
      const res = await fetch(url, {
        headers: { "User-Agent": "BountyGateLive/0.1" },
        signal: AbortSignal.timeout(15000),
      }).catch(() => { throw new Error("Could not fetch that URL — check it is public."); });
      const html = await res.text();
      text = html.replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      source = "direct";
    }
    const r = evaluateGate(text.slice(0, 60000), url);
    await ctx.runMutation(api.gateApi.save, {
      url, title: r.title, score: r.score, verdict: r.verdict,
      signals: r.signals.map(({ weight, ...s }: any) => s), source,
    });
    return { cached: false };
  },
});
