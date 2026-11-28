import * as ort from "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.min.mjs";

// Apache-2.0 SpeechBrain VoxLingua107 model, converted to ONNX by krut42.
const MODEL_ROOT = "https://huggingface.co/krut42/voice-lid-ecapa-voxlingua107/resolve/f050aac33e6908a2da7a74f6dde9790b79b69673/";
const MIN_LANGUAGE_PROBABILITY = 0.55;
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";

let model;
async function loadModel() {
  const [session, labels] = await Promise.all([
    ort.InferenceSession.create(MODEL_ROOT + "lid-ecapa-voxlingua107.int8.onnx", {
      executionProviders: ["wasm"]
    }),
    fetch(MODEL_ROOT + "lid-labels.txt").then(async response => {
      if (!response.ok) throw new Error("Could not load language labels.");
      return (await response.text()).trim().split(/\r?\n/);
    })
  ]);
  return { session, labels };
}

self.onmessage = async ({ data: { id, samples } }) => {
  let label = null;
  try {
    model ??= loadModel().catch(error => {
      model = undefined;
      throw error;
    });
    const { session, labels } = await model;
    const tensor = new ort.Tensor("float32", samples, [1, samples.length]);
    const { logp } = await session.run({ wav: tensor });
    const scores = logp.data;
    if (scores.length === labels.length) {
      let best = 0;
      for (let i = 1; i < scores.length; i++) {
        if (scores[i] > scores[best]) best = i;
      }
      if (Math.exp(scores[best]) >= MIN_LANGUAGE_PROBABILITY) {
        const code = labels[best].trim();
        const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
        label = names.of(code) ?? null;
      }
    }
  } catch (error) {
    self.postMessage({ id, label, error: String(error) });
    return;
  }
  self.postMessage({ id, label });
};
