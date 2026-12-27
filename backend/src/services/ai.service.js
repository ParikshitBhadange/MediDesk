const { env } = require("../config/env");
const { ApiError } = require("../utils/ApiError");

// Talks to any OpenAI-compatible chat-completions endpoint (OpenAI, Groq,
// OpenRouter, a local vLLM server, etc.) — configure via AI_BASE_URL / AI_MODEL.
async function analysePrescription({ symptoms, disease, cause, condition, patientDescription }) {
  if (!env.aiApiKey) {
    throw new ApiError(503, "AI suggestions are not configured (missing AI_API_KEY)");
  }

  const prompt = `You are a clinical decision-support assistant helping a licensed physician draft a prescription.
Patient information:
- Symptoms: ${symptoms || "(none provided)"}
- Suspected disease: ${disease || "(unspecified)"}
- Cause / condition: ${cause || "(unspecified)"} ${condition ? `/ ${condition}` : ""}
- Additional description: ${patientDescription || "(none)"}

Suggest 3-6 medications the doctor should CONSIDER. For each, output on its own line:
"<medicine> — <dosage> — <frequency> — <duration>"
Then a short "Notes:" line with 1-2 non-pharmacological recommendations.
Do NOT include disclaimers, refusals, or long preambles. Doctor will review and approve.`;

  const res = await fetch(`${env.aiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.aiApiKey}`,
    },
    body: JSON.stringify({
      model: env.aiModel,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ApiError(502, `AI provider error (${res.status}): ${text.slice(0, 300)}`);
  }

  const json = await res.json();
  const suggestion = json?.choices?.[0]?.message?.content?.trim();
  if (!suggestion) throw new ApiError(502, "AI provider returned an empty response");

  return suggestion;
}

// Low-level call to the configured OpenAI-compatible chat endpoint (Grok by default).
async function chatComplete(prompt, { temperature = 0.4 } = {}) {
  if (!env.aiApiKey) {
    throw new ApiError(503, "AI suggestions are not configured (missing AI_API_KEY)");
  }

  const res = await fetch(`${env.aiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.aiApiKey}`,
    },
    signal: AbortSignal.timeout(8000), // never leave the doctor waiting
    body: JSON.stringify({
      model: env.aiModel,
      messages: [{ role: "user", content: prompt }],
      temperature,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ApiError(502, `AI provider error (${res.status}): ${text.slice(0, 300)}`);
  }

  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content?.trim();
  if (!content) throw new ApiError(502, "AI provider returned an empty response");
  return content;
}

// Formats a patient's past consultations into a compact, date-wise block of
// text for the prompt — most recent visit first.
function formatHistoryForPrompt(consultations) {
  return consultations
    .map((c) => {
      const items = (c.prescriptions ?? []).flatMap((p) => p.items ?? []);
      const meds = items.map((i) => [i.medicine, i.dosage, i.frequency, i.duration].filter(Boolean).join(" ")).join(", ");
      return [
        `Date: ${new Date(c.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`,
        `Diagnosis and symptoms: ${[...new Set([c.disease, c.cause, c.symptoms].filter(Boolean))].join("; ") || "not recorded"}`,
        `Condition: ${c.condition || "not recorded"}`,
        `Prescription: ${meds || "none"}`,
        `Notes: ${c.additionalNote || "none"}`,
      ].join("\n");
    })
    .join("\n\n");
}

// Side-panel AI summary shown as soon as a patient's name comes up in the
// doctor's queue.
//  - New patient (no consultation history): a quick "first impression" —
//    a probable/normal disease name, how the patient is likely feeling, and
//    what a normal report might look like, based only on the intake
//    description recorded by reception.
//  - Returning patient: a date-wise, ChatGPT-style recap of every past visit
//    (disease, prescription, brief note), plus a one-line "last treatment"
//    summary — kept short so it's genuinely quick to read between patients.
// Cached by the exact prompt, so any change in the records produces a fresh summary.
const cache = new Map();

async function cachedSummary(prompt, patientName, temperature) {
  // Remove the name and phone-like numbers before anything leaves the server.
  let safe = prompt.replace(/\+?\d[\d\s-]{8,}\d/g, "[number]");
  for (const part of String(patientName || "").split(/\s+/).filter((p) => p.length > 2)) {
    safe = safe.replace(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[patient]");
  }
  if (!cache.has(safe)) {
    const summary = await chatComplete(safe, { temperature });
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    cache.set(safe, summary);
  }
  return cache.get(safe);
}

async function generatePatientSummary({ patient, consultations: all }) {
  // Skip blank records (one is created as soon as today's visit is opened).
  const consultations = (all || []).filter(
    (c) => c.disease || c.symptoms || c.cause || c.condition || c.additionalNote || c.patientDescription || c.prescriptions?.some((p) => p.items?.length),
  );
  const isNew = !consultations || consultations.length === 0;

  if (isNew) {
    const prompt = `You prepare a doctor for a NEW patient. Never name or guess a disease or diagnosis, and suggest no medicines.
Intake description: ${patient.description || "not provided"}
Condition level at intake: ${patient.conditionLevel || "LOW"}
Reply in plain text under 70 words with exactly three lines:
Symptoms reported: <only what the description states>
Questions to ask: <3 short questions>
Red flags to check: <warning signs to rule out>`;
    return { isNew: true, summary: await cachedSummary(prompt, patient.name, 0.3) };
  }

  const history = formatHistoryForPrompt(consultations);
  const prompt = `You are a clinical assistant preparing a quick recap for a doctor about to see a RETURNING patient.

Visit history, most recent first:

${history}

Write a short, date-wise recap in plain text (no markdown symbols like ** or ##, use simple "-" bullets), most recent visit first. For each visit show the date, disease/diagnosis, and prescription given, in minimal words. After the visit list, add exactly these two closing lines:
Last treatment: <one short line summarising the most recent treatment>
Overview: <one short line on the overall pattern across visits, e.g. recurring issue, improving, new complaint>
Mention recurring symptoms and any follow-up notes. Keep the ENTIRE response under 150 words. No disclaimers, no preamble — just the recap.`;
  const summary = await cachedSummary(prompt, patient.name, 0.3);
  return { isNew: false, summary };
}

// If the AI is slow or down, show the facts from the records instead of an error.
async function summaryWithFallback(input) {
  try {
    return await generatePatientSummary(input);
  } catch (err) {
    console.error("AI summary failed:", err.message);
    const past = input.consultations || [];
    const text = past.length ? formatHistoryForPrompt(past) : `Intake: ${input.patient.description || "not provided"}`;
    return { isNew: !past.length, fallback: true, summary: `AI is unavailable. From the records:\n\n${text}` };
  }
}

module.exports = { analysePrescription, generatePatientSummary: summaryWithFallback };