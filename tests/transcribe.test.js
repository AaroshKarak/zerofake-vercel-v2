import test from "node:test";
import assert from "node:assert/strict";
import { createTranscribeHandler } from "../api/transcribe.js";

const audio = { audioBase64: "YXVkaW8=", mimeType: "audio/ogg;codecs=opus" };

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; }
  };
}

test("uploads audio securely to Groq's English translation endpoint", async () => {
  const handler = createTranscribeHandler({
    env: { GROQ_API_KEY: "test-secret" },
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.groq.com/openai/v1/audio/translations");
      assert.equal(options.headers.Authorization, "Bearer test-secret");
      assert.equal(options.redirect, "error");
      assert.equal(options.body.get("model"), "whisper-large-v3");
      assert.equal(options.body.get("response_format"), "json");
      const file = options.body.get("file");
      assert.equal(file.name, "recording.ogg");
      assert.equal(await file.text(), "audio");
      return Response.json({ text: "  The market opens tomorrow.  " });
    }
  });
  const res = response();
  await handler({ method: "POST", body: JSON.stringify(audio) }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { text: "The market opens tomorrow." });
});

test("returns configuration without exposing the key and rejects unconfigured uploads", async () => {
  const configured = createTranscribeHandler({ env: { GROQ_API_KEY: "test-secret" } });
  const get = response();
  await configured({ method: "GET" }, get);
  assert.deepEqual(get.body, { apiKeyConfigured: true, model: "whisper-large-v3" });

  const handler = createTranscribeHandler({ env: {} });
  const post = response();
  await handler({ method: "POST", body: audio }, post);
  assert.equal(post.code, 503);
});

test("keeps upstream error details private and forwards the retry hint", async () => {
  const handler = createTranscribeHandler({
    env: { GROQ_API_KEY: "test-secret" },
    fetchImpl: async () => Response.json({ error: "private details" }, {
      status: 429,
      headers: { "Retry-After": "4" }
    })
  });
  const res = response();
  await handler({ method: "POST", body: audio }, res);
  assert.equal(res.code, 429);
  assert.equal(res.headers["Retry-After"], "4");
  assert.doesNotMatch(res.body.error, /private/);
});
