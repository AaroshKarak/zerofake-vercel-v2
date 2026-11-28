import { randomUUID } from "node:crypto";

const ENDPOINT = "https://platform.detectif.ai/v1/deepfake/detect";
const MAX_BASE64_LENGTH = 4_400_000; // Leaves room for JSON within Vercel's request limit
const MODEL = "aletheia";
const AUDIO_EXTENSIONS = new Map([
  ["audio/wav", "wav"],
  ["audio/wave", "wav"],
  ["audio/x-wav", "wav"],
  ["audio/mpeg", "mp3"],
  ["audio/mp3", "mp3"],
  ["audio/mp4", "m4a"],
  ["audio/x-m4a", "m4a"],
  ["audio/aac", "aac"],
  ["audio/ogg", "ogg"],
  ["application/ogg", "ogg"],
  ["audio/opus", "opus"],
  ["audio/webm", "webm"],
  ["video/webm", "webm"],
  ["audio/flac", "flac"],
  ["audio/x-flac", "flac"],
  ["audio/aiff", "aiff"],
  ["audio/x-aiff", "aiff"]
]);

function normalizeResult(result) {
  const { verdict, score, segments } = result ?? {};
  if (!["real", "fake"].includes(verdict) || !Number.isFinite(score) || score < 0 || score > 1) {
    return null;
  }

  const aiPercentage = Math.round(score * 100);
  const flaggedSegments = Array.isArray(segments) ? segments.filter(segment =>
    segment?.verdict === "fake" &&
    Number.isFinite(segment.start) && Number.isFinite(segment.end) &&
    segment.start >= 0 && segment.end > segment.start
  ).slice(0, 3) : [];

  return {
    verdict: verdict === "fake" ? "AI" : "HUMAN",
    ai_percentage: aiPercentage,
    human_percentage: 100 - aiPercentage,
    reasons: flaggedSegments.length
      ? flaggedSegments.map(({ start, end }) =>
        `Aletheia flagged ${start.toFixed(1)}–${end.toFixed(1)} seconds as possibly synthetic.`)
      : [verdict === "fake" ? "Aletheia flagged the recording as likely synthetic."
        : "Aletheia found a low enough synthetic signal to classify the recording as likely human."],
    engine: "Detectif.ai Aletheia"
  };
}

export function createDetectHandler({ fetchImpl = globalThis.fetch, env = process.env } = {}) {
  return async function handler(req, res) {
    const apiKey = env.DETECTIF_API_KEY?.trim();

    if (req.method === "GET") {
      return res.status(200).json({
        status: "ok",
        service: "ZeroFake Serverless Detector",
        apiKeyConfigured: Boolean(apiKey),
        model: MODEL
      });
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Method not allowed" });
    }

    if (!apiKey) {
      return res.status(503).json({ error: "DETECTIF_API_KEY is not configured in Vercel." });
    }

    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({ error: "Invalid JSON request body." });
      }
    }

    const { audioBase64, mimeType } = body ?? {};
    if (typeof audioBase64 !== "string" || !audioBase64.trim()) {
      return res.status(400).json({ error: "Missing base64 audio payload." });
    }
    if (audioBase64.length > MAX_BASE64_LENGTH) {
      return res.status(413).json({ error: "Audio clip is too large for this upload." });
    }

    const encoded = audioBase64.trim();
    const audio = Buffer.from(encoded, "base64");
    const canonical = audio.toString("base64");
    if (!audio.length || (encoded !== canonical && encoded !== canonical.replace(/=+$/, ""))) {
      return res.status(400).json({ error: "Invalid base64 audio payload." });
    }

    const type = typeof mimeType === "string" ? mimeType.split(";")[0].trim().toLowerCase() : "";
    const extension = AUDIO_EXTENSIONS.get(type);
    const form = new FormData();
    form.append("file", new Blob([audio], { type: extension ? type : "application/octet-stream" }),
      extension ? `recording.${extension}` : "recording");

    let upstream;
    let data;
    try {
      upstream = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Idempotency-Key": randomUUID()
        },
        body: form,
        redirect: "error",
        signal: AbortSignal.timeout(25_000)
      });
      data = await upstream.json().catch(() => null);
    } catch (error) {
      if (error?.name === "TimeoutError") {
        return res.status(504).json({ error: "Aletheia took too long to respond. Try again later." });
      }
      return res.status(502).json({ error: "Could not reach the Aletheia API." });
    }

    if (!upstream.ok) {
      const retryAfter = upstream.headers?.get("Retry-After");
      if (retryAfter && (upstream.status === 429 || upstream.status === 503)) {
        res.setHeader("Retry-After", retryAfter);
      }
      const error = typeof data?.error?.message === "string" ? data.error.message : "Aletheia API request failed.";
      return res.status(upstream.status).json({ error });
    }

    const result = normalizeResult(data?.result);
    if (!result) {
      return res.status(502).json({ error: "Aletheia returned an invalid detection result." });
    }
    return res.status(200).json(result);
  };
}

export default createDetectHandler();
