import { randomUUID } from "node:crypto";
import { parseAudioUpload } from "../lib/audio-upload.js";

const ENDPOINT = "https://platform.detectif.ai/v1/deepfake/detect";
const MODEL = "aletheia";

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

    const upload = parseAudioUpload(req.body);
    if (upload.error) return res.status(upload.status).json({ error: upload.error });

    const form = new FormData();
    form.append("file", upload.file, upload.filename);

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
