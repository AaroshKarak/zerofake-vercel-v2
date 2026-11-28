# ZeroFake

ZeroFake analyzes voice notes, call recordings, and microphone clips for synthetic speech. Its Vercel function sends audio to the Detectif.ai Aletheia API and returns a verdict and synthetic voice score.

The page also estimates the spoken language locally in the browser with [SpeechBrain VoxLingua107](https://huggingface.co/speechbrain/lang-id-voxlingua107-ecapa) and an [ONNX conversion](https://huggingface.co/krut42/voice-lid-ecapa-voxlingua107). The first language check downloads the model and runtime. Low-confidence clips show **Unavailable**. This step uses no Detectif.ai credits.

## Configure the API

Create an API key with the `deepfake:detect` scope in the [Detectif.ai dashboard](https://platform.detectif.ai/). Save it as `DETECTIF_API_KEY` in the Vercel project's **Environment Variables** settings. Add it to **Production** for the public site and to **Preview** if you want audio checks on preview deployments. Redeploy after updating the variable.

To deploy a new project, import the GitHub repository in [Vercel](https://vercel.com/new), use the **Other** framework preset, add the environment variable, and click **Deploy**.

## Run locally

Use Node.js 20 or later. Run the automated tests with `npm test`. To test the site locally with a live key, copy `.env.example` to `.env.local`, set `DETECTIF_API_KEY`, and run `npx vercel dev`. Open `http://localhost:3000`.

## Verify a deployment

1. Open `/api/detect` to check the `apiKeyConfigured` field. It indicates that a key is present.
2. Upload a speech recording longer than four seconds and select **Check Voice Now**. For audio the browser can convert, ZeroFake sends up to the first 25 seconds as a mono 16 kHz WAV.
3. Confirm that the result identifies the Aletheia engine. A provider response with HTTP 402 means the Detectif.ai account lacks available credits.

The demo buttons preview fixed scores without submitting audio. Detectif.ai stores uploaded audio for 30 days. See the [Aletheia API documentation](https://platform.detectif.ai/docs/aletheia/).
