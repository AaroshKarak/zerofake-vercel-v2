const SAMPLE_RATE = 16_000;
const MAX_SAMPLES = SAMPLE_RATE * 25;
let worker;
let nextRequestId = 0;
const pending = new Map();

function resetWorker() {
  worker?.terminate();
  worker = undefined;
  for (const { resolve, timer } of pending.values()) {
    clearTimeout(timer);
    resolve(null);
  }
  pending.clear();
}

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./language-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: { id, label, error } }) => {
      const request = pending.get(id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(id);
      if (error) console.warn("ZeroFake language model:", error);
      request.resolve(label);
    };
    worker.onerror = event => {
      console.warn("ZeroFake language worker:", event.message);
      resetWorker();
    };
    worker.onmessageerror = resetWorker;
  }
  return worker;
}

async function decodeSamples(blob) {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
  const samples = new Float32Array(Math.min(audio.length, MAX_SAMPLES));

  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      samples[i] += data[i] / audio.numberOfChannels;
    }
  }
  return samples;
}

export async function detectSpokenLanguage(blob, preparedSamples) {
  const samples = preparedSamples ?? await decodeSamples(blob);
  if (samples.length < SAMPLE_RATE) return null;
  const meanSquare = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
  if (meanSquare < 0.000001) return null;

  const languageWorker = getWorker();
  return new Promise(resolve => {
    const id = ++nextRequestId;
    pending.set(id, { resolve, timer: setTimeout(resetWorker, 90_000) });
    try {
      languageWorker.postMessage({ id, samples }, [samples.buffer]);
    } catch {
      resetWorker();
    }
  });
}
