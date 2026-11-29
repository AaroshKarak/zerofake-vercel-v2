const SAMPLE_RATE = 16_000;
const MAX_SAMPLES = SAMPLE_RATE * 25;
let worker;
let nextId = 0;
const pending = new Map();

function stopWorker() {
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
    worker = new Worker(new URL("./transcription-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: { id, text, error } }) => {
      const request = pending.get(id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(id);
      if (error) console.warn("ZeroFake transcription:", error);
      request.resolve(text);
    };
    worker.onerror = event => {
      console.warn("ZeroFake transcription worker:", event.message);
      stopWorker();
    };
    worker.onmessageerror = stopWorker;
  }
  return worker;
}

export function preloadTranscription() {
  getWorker().postMessage({ preload: true });
}

export async function transcribeAudio(blob, preparedSamples, languageResult) {
  let samples = preparedSamples;
  if (!samples) {
    const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    samples = new Float32Array(Math.min(audio.length, MAX_SAMPLES));
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) samples[i] += data[i] / audio.numberOfChannels;
    }
  }
  if (samples.length < SAMPLE_RATE) return null;
  const meanSquare = samples.reduce((sum, value) => sum + value * value, 0) / samples.length;
  if (meanSquare < 0.000001) return null;

  const transcriptionWorker = getWorker();
  if (languageResult) preloadTranscription();
  const language = await languageResult;
  if (worker !== transcriptionWorker) return null;
  return new Promise(resolve => {
    const id = ++nextId;
    pending.set(id, { resolve, timer: setTimeout(stopWorker, 240_000) });
    try {
      transcriptionWorker.postMessage({ id, samples, language }, [samples.buffer]);
    } catch {
      stopWorker();
    }
  });
}
