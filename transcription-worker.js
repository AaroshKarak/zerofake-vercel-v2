const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js";

let model;
let queue = Promise.resolve();

async function loadModel() {
  const { env, pipeline } = await import(TRANSFORMERS_URL);
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.backends.onnx.wasm.numThreads = 1;
  return pipeline("automatic-speech-recognition", "onnx-community/whisper-small", {
    device: "wasm",
    dtype: "q8"
  }).catch(() => pipeline("automatic-speech-recognition", "Xenova/whisper-base", {
    device: "wasm",
    dtype: "q8"
  }));
}

function getModel() {
  model ??= loadModel().catch(error => {
    model = undefined;
    throw error;
  });
  return model;
}

async function transcribe(samples, language) {
  const recognize = await getModel();
  const options = { task: language === "English" ? "transcribe" : "translate", max_new_tokens: 256 };
  let result;
  if (language) {
    try {
      result = await recognize(samples, { ...options, language: language.toLowerCase() });
    } catch (error) {
      if (!/language/i.test(error.message)) throw error;
    }
  }
  result ??= await recognize(samples, options);
  const { text } = result;
  return typeof text === "string" ? text.trim() || null : null;
}

self.onmessage = ({ data: { id, samples, language, preload } }) => {
  if (preload) {
    getModel().catch(() => {});
    return;
  }
  queue = queue.then(async () => {
    try {
      self.postMessage({ id, text: await transcribe(samples, language) });
    } catch (error) {
      self.postMessage({ id, text: null, error: String(error) });
    }
  });
};
