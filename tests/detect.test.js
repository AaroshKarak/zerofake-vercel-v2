import test from "node:test";
import assert from "node:assert/strict";
import { createDetectHandler, normalizeDetectionResponse } from "../api/detect.js";

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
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
  return res;
}

test("GET /api/detect reports healthy status and API key state", async () => {
  const handler = createDetectHandler({ env: { GEMINI_API_KEY: "test-key" } });
  const res = createMockRes();

  await handler({ method: "GET" }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "ok");
  assert.equal(res.body.apiKeyConfigured, true);
  assert.equal(res.body.model, "gemini-3.5-flash-lite");
});

test("GET /api/detect reports apiKeyConfigured=false when key is missing", async () => {
  const handler = createDetectHandler({ env: {} });
  const res = createMockRes();

  await handler({ method: "GET" }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.apiKeyConfigured, false);
});

test("Unsupported HTTP methods return 405 with Allow header", async () => {
  const handler = createDetectHandler({ env: { GEMINI_API_KEY: "test-key" } });
  const res = createMockRes();

  await handler({ method: "DELETE" }, res);

  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "GET, POST");
  assert.match(res.body.error, /Method not allowed/i);
});

test("POST /api/detect returns 503 when GEMINI_API_KEY is not configured", async () => {
  const handler = createDetectHandler({ env: {} });
  const res = createMockRes();

  await handler({ method: "POST", body: { audioBase64: "UklGRg==" } }, res);

  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /GEMINI_API_KEY/i);
});

test("POST /api/detect returns 400 when audioBase64 is missing", async () => {
  const handler = createDetectHandler({ env: { GEMINI_API_KEY: "test-key" } });
  const res = createMockRes();

  await handler({ method: "POST", body: { language: "Hindi" } }, res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /Missing base64 audio/i);
});

test("POST /api/detect returns 413 when audio payload exceeds Vercel limit", async () => {
  const handler = createDetectHandler({ env: { GEMINI_API_KEY: "test-key" } });
  const res = createMockRes();
  const oversized = "A".repeat(5_800_001);

  await handler({ method: "POST", body: { audioBase64: oversized } }, res);

  assert.equal(res.statusCode, 413);
  assert.match(res.body.error, /too large/i);
});

test("POST /api/detect classifies a real HUMAN voice from mocked Gemini response", async () => {
  let capturedUrl = "";
  let capturedBody = null;

  const mockFetch = async (url, options) => {
    capturedUrl = url;
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      verdict: "HUMAN",
                      confidence: 93,
                      human_percentage: 93,
                      ai_percentage: 7,
                      reasons: [
                        "Natural breathing pauses between Bengali phrases.",
                        "Organic pitch tremor consistent with a live speaker."
                      ],
                      scam_alert: false,
                      scam_reason: null
                    })
                  }
                ]
              }
            }
          ]
        };
      }
    };
  };

  const handler = createDetectHandler({
    fetchImpl: mockFetch,
    env: { GEMINI_API_KEY: "secret-key-123" }
  });
  const res = createMockRes();

  await handler(
    {
      method: "POST",
      body: {
        audioBase64: "UklGRiQAAABXQVZFZm10IBAAAAABAAEA",
        mimeType: "audio/wav; codecs=pcm",
        language: "Bengali"
      }
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.match(capturedUrl, /gemini-3\.5-flash-lite:generateContent\?key=secret-key-123/);
  assert.equal(capturedBody.contents[0].parts[0].inline_data.mime_type, "audio/wav");
  assert.equal(res.body.verdict, "HUMAN");
  assert.equal(res.body.confidence, 93);
  assert.equal(res.body.human_percentage, 93);
  assert.equal(res.body.ai_percentage, 7);
  assert.equal(res.body.scam_alert, false);
});

test("POST /api/detect handles fenced JSON, AI voice verdict, and scam alert", async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "```json\n{\"verdict\":\"AI\",\"confidence\":96,\"human_percentage\":4,\"ai_percentage\":96,\"reasons\":[\"Flat robotic cadence\",\"Metallic high-frequency artifacts\"],\"scam_alert\":true,\"scam_reason\":\"Urgent demand for UPI transfer claiming a fake accident.\"}\n```"
                }
              ]
            }
          }
        ]
      };
    }
  });

  const handler = createDetectHandler({
    fetchImpl: mockFetch,
    env: { GEMINI_API_KEY: "secret-key-123", GEMINI_MODEL: "gemini-4-hydrogen" }
  });
  const res = createMockRes();

  await handler(
    {
      method: "POST",
      body: { audioBase64: "UklGRg==", mimeType: "audio/mp3", language: "Hinglish" }
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verdict, "AI");
  assert.equal(res.body.ai_percentage, 96);
  assert.equal(res.body.human_percentage, 4);
  assert.equal(res.body.scam_alert, true);
  assert.match(res.body.scam_reason, /UPI transfer/i);
  assert.equal(res.body.engine, "Cloud AI (gemini-4-hydrogen)");
});

test("POST /api/detect forwards upstream Gemini API errors cleanly", async () => {
  const mockFetch = async () => ({
    ok: false,
    status: 429,
    async json() {
      return { error: { message: "Quota exceeded. Please retry shortly." } };
    }
  });

  const handler = createDetectHandler({
    fetchImpl: mockFetch,
    env: { GEMINI_API_KEY: "secret-key-123" }
  });
  const res = createMockRes();

  await handler({ method: "POST", body: { audioBase64: "UklGRg==" } }, res);

  assert.equal(res.statusCode, 429);
  assert.match(res.body.error, /Quota exceeded/i);
});

test("normalizeDetectionResponse clamps scores and derives verdict safely", () => {
  const out = normalizeDetectionResponse({
    verdict: "INVALID_LABEL",
    confidence: 140,
    ai_percentage: 82.6,
    reasons: []
  });

  assert.equal(out.verdict, "AI");
  assert.equal(out.confidence, 99);
  assert.equal(out.ai_percentage, 83);
  assert.equal(out.human_percentage, 17);
  assert.equal(out.human_percentage + out.ai_percentage, 100);
  assert.equal(out.reasons.length, 1);
});
