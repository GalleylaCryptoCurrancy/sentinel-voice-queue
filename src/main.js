import { ConvexClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const client = new ConvexClient(import.meta.env.VITE_CONVEX_URL);
const queueEl = document.getElementById("queue");
const statsEl = document.getElementById("stats");
const errEl = document.getElementById("err");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sla = h => h >= 24 ? `${Math.round(h / 24)}d SLA` : `${h}h SLA`;

// ---------- live queue (Convex subscription) ----------
client.onUpdate(api.voiceApi.queue, {}, reports => {
  document.getElementById("conn").textContent = "● live";
  const queued = reports.filter(r => r.status === "queued");
  const crit = queued.filter(r => r.band === "Critical").length;
  const dups = queued.filter(r => r.duplicateOfSeq).length;
  const avg = queued.length ? Math.round(queued.reduce((s, r) => s + r.score, 0) / queued.length) : 0;
  statsEl.innerHTML = `
    <div><b>${queued.length}</b><span>in queue</span></div>
    <div><b>${crit}</b><span>critical</span></div>
    <div><b>${avg}</b><span>avg score</span></div>
    <div><b>${dups}</b><span>possible dupes</span></div>`;
  if (!reports.length) {
    queueEl.innerHTML = `<p class="empty">Queue is empty — record the first report.</p>`;
    return;
  }
  let rank = 0;
  queueEl.innerHTML = reports.map(r => {
    if (r.status !== "queued") {
      const label = r.status === "transcribing" ? "🎙 transcribing…"
        : r.status === "needs-key" ? "⏳ awaiting AssemblyAI key"
        : "⚠ transcription failed";
      return `<article class="card pending">
        <div class="rank">#${r.seq}</div>
        <div class="pending-label">${label}</div>
        <h3>${esc(r.title)}</h3>
        <div class="meta">via ${esc(r.source)} · ${new Date(r.createdAt).toLocaleTimeString()}</div>
      </article>`;
    }
    rank++;
    return `<article class="card ${r.band.toLowerCase()}">
      <div class="rank">fix #${rank} · report #${r.seq}</div>
      <div class="score">${r.score}<small>/100</small></div>
      <div class="stamp">${esc(r.band)}</div>
      <h3>${esc(r.title)}</h3>
      <div class="chips">
        <span class="chip sla">⏱ ${sla(r.slaHours)}</span>
        ${r.classes.map(c => `<span class="chip">${esc(c.label)}</span>`).join("")}
        ${r.duplicateOfSeq ? `<span class="chip dup">⧉ possible duplicate of #${r.duplicateOfSeq} (${Math.round(r.duplicateSimilarity * 100)}% similar)</span>` : ""}
      </div>
      <p class="transcript">“${esc(r.transcript)}”</p>
      <ul>${r.signals.map(s => `<li><b>+${s.points}</b> ${esc(s.signal)}</li>`).join("")}</ul>
      <div class="meta">transcript via ${esc(r.transcriptSource)} · filed via ${esc(r.source)} · ${new Date(r.createdAt).toLocaleString()}</div>
    </article>`;
  }).join("");
});

// ---------- examples: listen (browser TTS) + queue ----------
const EXAMPLES = [
  { tag: "🔴 Critical — auth bypass",
    text: "Authentication bypass on the admin panel. Without logging in, anyone can open the admin endpoint in production and get full admin access to all users. Proof of concept attached, this is critical and urgent." },
  { tag: "⧉ Try the dedup — invoice IDOR",
    text: "Changing the invoice id in the download URL lets me access another user account invoice with personal data exposed. Any logged in user can read other users records in production, steps to reproduce included." },
  { tag: "🟠 Medium — stored XSS",
    text: "Stored cross site scripting in profile comments. A stored script payload runs in every visitor browser when they open the profile page, proof of concept attached. Needs a logged in account to post, production site." },
];
document.getElementById("exampleList").innerHTML = EXAMPLES.map((e, i) => `
  <div class="example">
    <div><b>${e.tag}</b><p>${esc(e.text)}</p></div>
    <div class="example-btns">
      <button data-listen="${i}">▶ Listen</button>
      <button data-queue="${i}" class="primary">Queue it →</button>
    </div>
  </div>`).join("");
document.querySelectorAll("[data-listen]").forEach(b => b.onclick = () => {
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(EXAMPLES[b.dataset.listen].text));
});
document.querySelectorAll("[data-queue]").forEach(b => b.onclick = async () => {
  b.disabled = true; b.textContent = "Queueing…";
  try {
    const r = await client.action(api.voiceApi.submitText,
      { text: EXAMPLES[b.dataset.queue].text, source: "example" });
    flash(`Report #${r.seq} queued — score ${r.score} (${r.band})${r.duplicateOfSeq ? `, flagged possible duplicate of #${r.duplicateOfSeq}` : ""}. Watch the queue →`);
  } catch (e) { flash("Failed: " + (e.message || e), true); }
  b.disabled = false; b.textContent = "Queue it →";
});

// ---------- text fallback ----------
document.getElementById("textForm").onsubmit = async ev => {
  ev.preventDefault();
  const text = document.getElementById("textInput").value.trim();
  if (text.length < 12) { flash("Say a bit more — what bug, where, and who can reach it?", true); return; }
  const go = document.getElementById("textGo");
  go.disabled = true; go.textContent = "SCORING…";
  try {
    const r = await client.action(api.voiceApi.submitText, { text, source: "text" });
    document.getElementById("textInput").value = "";
    flash(`Report #${r.seq} queued — score ${r.score} (${r.band})${r.duplicateOfSeq ? `, flagged possible duplicate of #${r.duplicateOfSeq}` : ""}.`);
  } catch (e) { flash("Failed: " + (e.message || e), true); }
  go.disabled = false; go.textContent = "QUEUE THIS REPORT →";
};

function flash(msg, isErr = false) {
  errEl.textContent = msg;
  errEl.className = isErr ? "err" : "ok";
}

// ---------- voice: MediaRecorder -> Convex storage -> AssemblyAI action ----------
const recordBtn = document.getElementById("record");
const recordLabel = document.getElementById("recordLabel");
const recStatus = document.getElementById("recStatus");
const wave = document.getElementById("wave");
let recorder = null, chunks = [], timer = null, startedAt = 0;

recordBtn.onclick = async () => {
  if (recorder && recorder.state === "recording") { recorder.stop(); return; }
  errEl.textContent = "";
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    flash("Microphone blocked or unavailable — use an example or the text box below, same engine.", true);
    return;
  }
  chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
  recorder.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    clearInterval(timer);
    wave.classList.remove("on");
    recordBtn.classList.remove("recording");
    recordLabel.textContent = "● RECORD REPORT";
    const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
    if (blob.size < 2000) { flash("Recording too short — hold a sentence or two.", true); return; }
    recordBtn.disabled = true;
    recStatus.textContent = "Uploading audio to Convex storage…";
    try {
      const uploadUrl = await client.mutation(api.voiceApi.generateUploadUrl, {});
      const up = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": blob.type },
        body: blob,
      });
      if (!up.ok) throw new Error(`upload failed (${up.status})`);
      const { storageId } = await up.json();
      recStatus.textContent = "Transcribing with AssemblyAI — watch it land in the queue →";
      const r = await client.action(api.voiceApi.transcribe, { storageId });
      if (r.needsKey) {
        recStatus.textContent = `Report #${r.seq} parked in the queue — demo AssemblyAI key not configured yet (see honest label below).`;
      } else {
        recStatus.textContent = `Report #${r.seq} queued — score ${r.score} (${r.band})${r.duplicateOfSeq ? `, possible duplicate of #${r.duplicateOfSeq}` : ""}.`;
      }
    } catch (e) {
      recStatus.textContent = "Voice path failed — text fallback below uses the same engine.";
      flash("Voice failed: " + (e.message || e), true);
    }
    recordBtn.disabled = false;
  };
  recorder.start();
  startedAt = Date.now();
  wave.classList.add("on");
  recordBtn.classList.add("recording");
  recordLabel.textContent = "■ STOP & QUEUE";
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    recStatus.textContent = `Recording… 0:${String(s).padStart(2, "0")} — say the bug, where it is, and who can reach it.`;
    if (s >= 60) recorder.stop();
  }, 250);
};
