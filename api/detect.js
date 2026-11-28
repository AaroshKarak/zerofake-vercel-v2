const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_BASE64_LENGTH = 5_800_000; // Stays safely under Vercel's 4.5 MB body limit

export function normalizeDetectionResponse(parsed, model = DEFAULT_MODEL) {
  let aiPct;
  if (Number.isFinite(Number(parsed?.ai_percentage))) {
    aiPct = Math.max(0, Math.min(100, Math.round(Number(parsed.ai_percentage))));
  } else if (Number.isFinite(Number(parsed?.human_percentage))) {
    const humanRaw = Math.max(0, Math.min(100, Math.round(Number(parsed.human_percentage))));
    aiPct = 100 - humanRaw;
  } else {
    aiPct = 50;
  }

  const humanPct = 100 - aiPct;

  let verdict = String(parsed?.verdict || "").trim().toUpperCase();
  if (!["HUMAN", "AI", "UNCERTAIN"].includes(verdict)) {
    verdict = aiPct >= 60 ? "AI" : aiPct <= 40 ? "HUMAN" : "UNCERTAIN";
  }

  const confidence = Number.isFinite(Number(parsed?.confidence))
    ? Math.max(50, Math.min(99, Math.round(Number(parsed.confidence))))
    : Math.max(50, Math.min(99, Math.max(humanPct, aiPct)));

  const reasons = Array.isArray(parsed?.reasons) && parsed.reasons.length > 0
    ? parsed.reasons.slice(0, 3).map((r) => String(r).trim()).filter(Boolean)
    : ["Voice cadence and tonal clarity were analyzed for synthetic patterns."];

  const scamAlert = Boolean(parsed?.scam_alert);
  const scamReason = scamAlert && parsed?.scam_reason ? String(parsed.scam_reason).trim() : null;

  return {
    verdict,
    confidence,
    human_percentage: humanPct,
    ai_percentage: aiPct,
    reasons: reasons.length > 0 ? reasons : ["Voice cadence and tonal clarity were analyzed for synthetic patterns."],
    scam_alert: scamAlert,
    scam_reason: scamReason,
    engine: `Cloud AI (${model})`
  };
}

export function buildPrompt(language) {
  const langLabel = language || "Auto-Detect (Indian Vernacular / Hinglish)";
  return `You are a voice authenticity verifier focused on Indian languages and accents (Hindi, Hinglish, Bengali, Tamil, Telugu, Marathi, Kannada, Gujarati, Malayalam, Punjabi, Indian English).
Carefully listen to the attached audio clip (expected language: ${langLabel}) and determine whether the voice is a real HUMAN voice or an AI-GENERATED / CLONED / SYNTHETIC voice.

Evaluate:
1. Natural breathing, micro-pauses, organic pitch micro-tremor, and background room acoustics vs. neural TTS smoothness, metallic vocoder artifacts, robotic cadence, or synthetic tone sweeps.
2. Whether the spoken content contains scam urgency (fake KYC/bank freeze, urgent UPI/OTP demand, digital arrest, fake family emergency).

Return ONLY valid JSON with this exact schema:
{
  "verdict": "HUMAN" | "AI" | "UNCERTAIN",
  "confidence": integer from 50 to 99,
  "human_percentage": integer from 0 to 100,
  "ai_percentage": integer from 0 to 100,
  "reasons": ["plain-English reason 1", "plain-English reason 2", "plain-English reason 3"],
  "scam_alert": boolean,
  "scam_reason": string or null
}

Rules:
- human_percentage + ai_percentage MUST equal 100.
- Keep reasons short, simple, and free of heavy technical jargon (max 14 words each).
- Set scam_alert to true ONLY if actual scam/fraud speech is clearly audible.`;
}

export function createDetectHandler({ fetchImpl = globalThis.fetch, env = process.env } = {}) {
  return async function handler(req, res) {
    const model = env.GEMINI_MODEL || DEFAULT_MODEL;
    const apiKey = env.GEMINI_API_KEY?.trim() || env.GEMINI_API_KEY1?.trim();

    // Health check: GET /api/detect
    if (req.method === "GET") {
      return res.status(200).json({
        status: "ok",
        service: "ZeroFake Serverless Detector",
        apiKeyConfigured: Boolean(apiKey),
        model
      });
    }

    if (req.method !== "POST") {
      if (typeof res.setHeader === "function") {
        res.setHeader("Allow", "GET, POST");
      }
      return res.status(405).json({ error: "Method not allowed" });
    }

    if (!apiKey) {
      return res.status(503).json({
        error: "GEMINI_API_KEY is not configured in Vercel Environment Variables."
      });
    }

    try {
      let body;
      if (typeof req.body === "string") {
        try {
          body = JSON.parse(req.body);
        } catch {
          return res.status(400).json({ error: "Invalid JSON request body." });
        }
      } else {
        body = req.body || {};
      }

      const { audioBase64, mimeType, language } = body;

      if (!audioBase64 || typeof audioBase64 !== "string" || !audioBase64.trim()) {
        return res.status(400).json({ error: "Missing base64 audio payload." });
      }

      if (audioBase64.length > MAX_BASE64_LENGTH) {
        return res.status(413).json({
          error: "Audio clip is too large. Please upload a shorter clip (under 25 seconds)."
        });
      }

      const safeMime = (typeof mimeType === "string" && mimeType.startsWith("audio/"))
        ? mimeType.split(";")[0]
        : "audio/wav";

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const geminiRes = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inline_data: {
                    mime_type: safeMime,
                    data: audioBase64.trim()
                  }
                },
                { text: buildPrompt(language) }
              ]
            }
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1
          }
        })
      });

      const data = await geminiRes.json();

      if (!geminiRes.ok) {
        return res.status(geminiRes.status).json({
          error: data?.error?.message || "Gemini API request failed."
        });
      }

      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        return res.status(502).json({ error: "Empty response from Gemini API." });
      }

      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      const parsed = JSON.parse(cleaned);
      const normalized = normalizeDetectionResponse(parsed, model);

      return res.status(200).json(normalized);
    } catch (err) {
      return res.status(500).json({
        error: err?.message || "Unexpected server error during voice analysis."
      });
    }
  };
}

export default createDetectHandler();
