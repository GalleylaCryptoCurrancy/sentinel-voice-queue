# BUILD BREAK build log — Sentinel Voice Queue

Week 3 entry (closes Jan 4, 14:59 WIB). Solo. Built Dec 24, 2026.

## What it is
Report a vulnerability by voice → audio uploads to Convex storage → AssemblyAI
pre-recorded transcription inside a Convex action → deterministic Sentinel
scoring (12 vuln classes, exposure signals, per-class SLA, 0–100) → report
lands in a Convex realtime fix queue ordered by risk, duplicates flagged by
token similarity. One-click examples (browser-TTS listen + queue) and a text
fallback run the same engine, so judges without a mic can still play.

## Partner usage (proof in source)
| Partner | Role | Evidence |
|---|---|---|
| Convex | Realtime queue, storage, actions, mutations, schema | `convex/voiceApi.ts`, `convex/schema.ts`, `src/main.js` (`ConvexClient` + `onUpdate`) |
| AssemblyAI | Speech-to-text (pre-recorded REST, submit + poll) | `convex/voiceApi.ts` `transcribe` action (`api.assemblyai.com/v2/transcript`, env `ASSEMBLYAI_API_KEY`; honest `needs-key` parking if unset) |

## Build log
- Dec 24: ported the Sentinel triage engine (12 classes, SLA, signals) to a
  pure JS module + dedup similarity; 7 unit tests (critical RCE, IDOR > CSRF,
  determinism, clamp, signal-per-point, duplicate match/non-match, title).
  Convex schema + queue/transcribe/submitText/seed; frontend hero with big
  record orb, live queue beside it, stats strip, example reports.
  Backend deployed to the same Convex deployment as Week 2 (gate functions
  carried over so the Week 2 board stays live); seeded 5 reports
  (90 Critical RCE, 52 IDOR, 31 XSS, 19 CSRF, 47 duplicate-of-#2 IDOR).
  Frontend on GitHub Pages.

## Why this shape
Bug reports arrive as voice notes and hallway talk, then die in a spreadsheet
ordered by arrival, not risk. Sentinel Voice Queue makes the queue order
itself the product: speak, and the most dangerous bug floats to the top for
everyone watching, with the reasoning printed on the card. Deterministic on
purpose — a triage score you can unit-test and argue with.
- Dec 25: hardening pass — OG/meta tags, short-report guard + 2000-char cap on the text path, README/hackathon log refreshed. Queue/examples unchanged and re-verified.
