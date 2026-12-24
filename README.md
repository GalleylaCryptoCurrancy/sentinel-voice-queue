# Sentinel Voice Queue 🛡️🎙️

**Say the bug. Watch the fix queue reorder.**

Press record and report a vulnerability out loud → AssemblyAI transcribes it →
a deterministic Sentinel engine scores it **0–100** (12 vulnerability classes,
exposure signals, SLA) → the report lands in a **Convex live queue** ordered by
risk, with duplicates flagged automatically. Every visitor sees the queue move
in real time. No signup, no LLM vibes: judgment in code, reasons on the card.

**Live:** https://galleylacryptocurrancy.github.io/sentinel-voice-queue/

## Try it in 10 seconds (no mic needed)
1. Click **▶ Listen** on an example (browser text-to-speech reads the report),
   then **Queue it →** — watch it slot into the live queue by score.
2. Queue the *invoice IDOR* example: it gets flagged
   **“possible duplicate of #2”** by token-similarity dedup.
3. Open the page in a second tab and file from the first — both reorder live.
4. With a mic: **● RECORD REPORT**, say the bug, stop. Status shows
   *transcribing…* live in the queue until AssemblyAI returns the transcript.

## The scoring engine (`src/triage.js`, 7 unit tests)
Fixed weights, same transcript in → same score out:

| Signal | Points |
|---|---|
| Vulnerability class (top of 12: RCE 34, auth bypass 32, SQLi 30, priv-esc/payment 28, SSRF/data-exposure 26, upload 24, XSS 20, crypto 18, CSRF/DoS 16) | +16…34 |
| Multiple classes | +5 each, cap +10 |
| Actively exploited / unauthenticated / mass impact / production / admin surface / PoC | +16 / +14 / +10 / +8 / +8 / +8 |
| Reporter urgency (“critical”, “urgent”) | +5 (capped on purpose — a calm critical outranks a shouted low) |
| Detailed report | +3…5 |

Bands: **Critical ≥75 · High ≥55 · Medium ≥35 · Low <35**, each class carries
an SLA (RCE/auth/SQLi/payment 24h … CSRF/DoS/crypto 5d) printed on the card.
Dedup: Jaccard similarity over content tokens, flagged at ≥0.40 with the
matched report number and similarity %.

## Stack (BUILD BREAK partners)
| Partner | Role | Evidence in source |
|---|---|---|
| **Convex** | Realtime queue subscription, file storage for audio, actions/mutations, schema | `convex/voiceApi.ts` (`queue` query, `generateUploadUrl`, `transcribe`/`submitText` actions), `convex/schema.ts`, `src/main.js` (`ConvexClient` + `onUpdate`, `MediaRecorder` upload) |
| **AssemblyAI** | Pre-recorded speech-to-text REST inside the Convex action | `convex/voiceApi.ts` `transcribe` (`api.assemblyai.com/v2/transcript`, submit + poll, key via Convex env `ASSEMBLYAI_API_KEY`) |

Honest label: if `ASSEMBLYAI_API_KEY` isn't set in Convex env, a voice report
is parked in the queue as **“awaiting AssemblyAI key”** — the app never invents
a transcript. Examples (with browser-TTS listen) and the text box run the exact
same scoring path, so the queue is fully playable without a mic or a key.

One Convex deployment also serves the Week 2 entry (Bounty Gate Live) —
`convex/gateApi.ts` + `entries` table are carried over unchanged so both
boards stay live.

## Run it
```bash
npm install
npx convex dev        # backend (anonymous local or your account)
# set ASSEMBLYAI_API_KEY in Convex env for the voice path
npm run dev           # frontend
npm test              # scoring + dedup tests (7)
```

## Honest limits
Keyword-class scoring can miss novel phrasing and can't verify a PoC actually
works — it's a triage accelerator that orders the queue and explains itself,
not a replacement for human review. Transcription quality depends on audio.
