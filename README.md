# ZeroFake — Final Vercel Package (with TDD Test Suite)

A clean, production-ready web app that detects whether an audio clip is a **HUMAN VOICE** or an **AI VOICE** across 10+ Indian vernacular languages, backed by a hidden Vercel Serverless Function (`api/detect.js`) and a zero-dependency Node.js TDD test suite.

## Files Included
- `index.html` — Single-column frontend with audio upload, live mic recording, automatic 16 kHz WAV compression, and one-click Human/AI test samples.
- `api/detect.js` — Hidden Vercel Serverless Function (`GET` health check + `POST` voice detection via Gemini API; keeps `GEMINI_API_KEY` server-side).
- `tests/detect.test.js` — 10 automated unit/integration tests using Node's built-in `node:test` runner (no `npm install` needed).
- `package.json` & `vercel.json` — Zero-dependency ESM config (`Node >= 20`, 30s function timeout).
- `.env.example` & `.gitignore` — Environment template and Git ignore rules.

## 1. Run TDD Tests Locally (Zero Dependencies)
Make sure Node.js 20+ is installed, then run:
```bash
npm test
```
All 10 tests validate health checks, HTTP method guards, missing API keys, payload size limits, mocked Human/AI Gemini responses, scam alert parsing, and error forwarding without making live API calls.

## 2. Test Locally with Vercel Dev (Optional)
1. Copy `.env.example` to `.env.local` and add your `GEMINI_API_KEY`.
2. Run:
```bash
npx vercel dev
```
3. Open `http://localhost:3000`.

## 3. Deploy to Vercel (2 Minutes)

### Option A: GitHub + Vercel Dashboard
1. Push the unzipped folder contents to a GitHub repository.
2. Open https://vercel.com/new and import your repository.
3. Keep **Framework Preset** as **Other**.
4. Under **Environment Variables**, add:
   - **Key:** `GEMINI_API_KEY`
   - **Value:** Your API key from https://aistudio.google.com/apikey
   - *(Optional)* **Key:** `GEMINI_MODEL` → `gemini-3.5-flash-lite` (default) or `gemini-4-hydrogen`
5. Click **Deploy**.

### Option B: Vercel CLI
```bash
npx vercel --prod
```
Then add `GEMINI_API_KEY` in **Vercel Dashboard → Settings → Environment Variables** and redeploy (`npx vercel --prod`).

## 4. Verify Live Deployment
Visit `https://<your-domain>.vercel.app/api/detect` in your browser:
```json
{
  "status": "ok",
  "service": "ZeroFake Serverless Detector",
  "apiKeyConfigured": true,
  "model": "gemini-3.5-flash-lite"
}
```
