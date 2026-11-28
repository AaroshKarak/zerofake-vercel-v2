import test from "node:test";
import assert from "node:assert/strict";
import { createDetectHandler } from "../api/detect.js";

const KEY = "test-detectif-key";
const WAV_BYTES = Buffer.from("UklGRiQAAABXQVZFZm10IBAAAAABAAEA", "base64");
const AUDIO = {
  audioBase64: WAV_BYTES.toString("base64"),
  mimeType: "audio/wav; codecs=pcm"
};

async function call(handler, method, body) {
  const res = {
    statusCode: 200,
    headers: new Headers(),
    body: null,
    setHeader(name, value) {
      this.headers.set(name, value);
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  await handler({ method, body }, res);
  return res;
}

function configuredHandler(fetchImpl) {
  return createDetectHandler({ fetchImpl, env: { DETECTIF_API_KEY: KEY } });
}

test("GET reports the Aletheia configuration without returning the key", async () => {
  const response = await call(configuredHandler(), "GET");
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.status, "ok");
  assert.equal(response.body.model, "aletheia");
  assert.equal(response.body.apiKeyConfigured, true);
  assert.doesNotMatch(JSON.stringify(response.body), /test-detectif-key/);
});

test("GET and POST report missing Detectif.ai configuration with an old Gemini key present", async () => {
  const handler = createDetectHandler({ env: { GEMINI_API_KEY: "legacy-key" } });
  const health = await call(handler, "GET");
  const detection = await call(handler, "POST", AUDIO);
  assert.equal(health.statusCode, 200);
  assert.equal(health.body.apiKeyConfigured, false);
  assert.equal(detection.statusCode, 503);
  assert.match(detection.body.error, /DETECTIF_API_KEY/);
});

test("unsupported methods return 405 with the Allow header", async () => {
  const response = await call(configuredHandler(), "DELETE");
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.get("allow"), "GET, POST");
});

test("POST rejects invalid JSON, missing audio, and malformed base64 before contacting Detectif.ai", async () => {
  const fetchImpl = test.mock.fn();
  const handler = configuredHandler(fetchImpl);
  for (const body of ["{", null, {}, { audioBase64: 123 }, { audioBase64: "AA=A" }, { audioBase64: "AAAA@" }]) {
    const response = await call(handler, "POST", body);
    assert.equal(response.statusCode, 400);
    assert.equal(typeof response.body.error, "string");
  }
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test("POST rejects base64 payloads larger than the Vercel request budget", async () => {
  const fetchImpl = test.mock.fn();
  const response = await call(configuredHandler(fetchImpl), "POST", { audioBase64: "A".repeat(4_400_004) });
  assert.equal(response.statusCode, 413);
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test("POST uploads decoded audio as multipart with bearer authorization and a fresh idempotency key", async () => {
  const keys = [];
  const handler = configuredHandler(async (url, request) => {
    assert.equal(String(url), "https://platform.detectif.ai/v1/deepfake/detect");
    assert.equal(request.method, "POST");
    const headers = new Headers(request.headers);
    assert.equal(headers.get("authorization"), `Bearer ${KEY}`);
    assert.equal(headers.has("content-type"), false);
    const idempotencyKey = headers.get("idempotency-key");
    assert.ok(idempotencyKey);
    keys.push(idempotencyKey);
    assert.ok(request.body instanceof FormData);
    const file = request.body.get("file");
    assert.ok(file instanceof Blob);
    assert.equal(file.type, "audio/wav");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), WAV_BYTES);

    return Response.json({ result: { verdict: "real", score: 0.074, segments: [] } });
  });

  for (const body of [AUDIO, JSON.stringify(AUDIO)]) {
    const response = await call(handler, "POST", body);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.verdict, "HUMAN");
    assert.equal(response.body.ai_percentage, 7);
    assert.equal(response.body.human_percentage, 93);
    assert.equal(response.body.engine, "Detectif.ai Aletheia");
    assert.ok(response.body.reasons.length);
    assert.equal("confidence" in response.body, false);
    assert.equal("scam_alert" in response.body, false);
  }
  assert.notEqual(keys[0], keys[1]);
});

test("POST uses the provider verdict instead of recomputing it from a score", async () => {
  const handler = configuredHandler(async () => Response.json({
    result: {
      verdict: "fake",
      score: 0.426,
      segments: [{ start: 2, end: 6, score: 0.91, verdict: "fake" }]
    }
  }));
  const response = await call(handler, "POST", AUDIO);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.verdict, "AI");
  assert.equal(response.body.ai_percentage, 43);
  assert.equal(response.body.human_percentage, 57);
  assert.ok(response.body.reasons.length);
});

test("POST preserves provider credit, invalid-clip, and rate-limit statuses", async () => {
  const errors = [
    { status: 402, code: "insufficient_credits", message: "Not enough credits." },
    { status: 422, code: "insufficient_speech", message: "Send a clip with more speech." },
    { status: 429, code: "rate_limited", message: "Retry later." }
  ];
  for (const { status, code, message } of errors) {
    const headers = status === 429 ? { "Retry-After": "12" } : {};
    const handler = configuredHandler(async () => Response.json(
      { error: { code, message } },
      { status, headers }
    ));
    const response = await call(handler, "POST", AUDIO);
    assert.equal(response.statusCode, status);
    assert.ok(response.body.error);
    assert.equal(response.headers.get("retry-after"), headers["Retry-After"] ?? null);
  }
});

test("invalid Detectif.ai responses return a gateway error without a verdict", async () => {
  for (const upstream of [
    Response.json({}),
    Response.json({ result: { verdict: "unknown", score: 0.5 } }),
    Response.json({ result: { verdict: "real", score: null } }),
    Response.json({ result: { verdict: "fake", score: 1.1 } }),
    new Response("unparseable", { status: 200 })
  ]) {
    const response = await call(configuredHandler(async () => upstream), "POST", AUDIO);
    assert.equal(response.statusCode, 502);
    assert.equal(response.body.verdict, undefined);
  }
});
