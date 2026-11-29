const MAX_BASE64_LENGTH = 4_400_000; // Leaves room for JSON within Vercel's request limit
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

export function parseAudioUpload(requestBody) {
  let body = requestBody;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return { status: 400, error: "Invalid JSON request body." };
    }
  }

  const { audioBase64, mimeType } = body ?? {};
  if (typeof audioBase64 !== "string" || !audioBase64.trim()) {
    return { status: 400, error: "Missing base64 audio payload." };
  }
  if (audioBase64.length > MAX_BASE64_LENGTH) {
    return { status: 413, error: "Audio clip is too large for this upload." };
  }

  const encoded = audioBase64.trim();
  const audio = Buffer.from(encoded, "base64");
  const canonical = audio.toString("base64");
  if (!audio.length || (encoded !== canonical && encoded !== canonical.replace(/=+$/, ""))) {
    return { status: 400, error: "Invalid base64 audio payload." };
  }

  const type = typeof mimeType === "string" ? mimeType.split(";")[0].trim().toLowerCase() : "";
  const extension = AUDIO_EXTENSIONS.get(type);
  const file = new Blob([audio], { type: extension ? type : "application/octet-stream" });
  return { file, filename: extension ? `recording.${extension}` : "recording" };
}
