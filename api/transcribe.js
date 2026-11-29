import { parseAudioUpload } from "../lib/audio-upload.js";

const MODEL = "whisper-large-v3";
const ENDPOINT = "https://api.groq.com/openai/v1/audio/translations";

export function createTranscribeHandler({ fetchImpl = globalThis.fetch, env = process.env } = {}) {
  return async function handler(req, res) {
    const apiKey = env.GROQ_API_KEY?.trim();
    if (req.method === "GET") {
      return res.status(200).json({ apiKeyConfigured: Boolean(apiKey), model: MODEL });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Method not allowed." });
    }
    if (!apiKey) {
      return res.status(503).json({ error: "Hosted transcription is unavailable." });
    }

    const upload = parseAudioUpload(req.body);
    if (upload.error) return res.status(upload.status).json({ error: upload.error });

    const form = new FormData();
    form.append("file", upload.file, upload.filename);
    form.append("model", MODEL);
    form.append("response_format", "json");
    form.append("temperature", "0");

    try {
      const upstream = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        redirect: "error",
        signal: AbortSignal.timeout(12_000)
      });
      if (upstream.status === 429) {
        const retryAfter = upstream.headers?.get("Retry-After");
        if (retryAfter) res.setHeader("Retry-After", retryAfter);
        return res.status(429).json({ error: "Hosted transcription is busy." });
      }
      if (!upstream.ok) return res.status(502).json({ error: "Hosted transcription failed." });
      const data = await upstream.json();
      const text = typeof data?.text === "string" ? data.text.trim() : "";
      if (!text) return res.status(422).json({ error: "No speech was transcribed." });
      return res.status(200).json({ text });
    } catch (error) {
      if (error?.name === "TimeoutError") {
        return res.status(504).json({ error: "Hosted transcription timed out." });
      }
      return res.status(502).json({ error: "Hosted transcription failed." });
    }
  };
}

export default createTranscribeHandler();
