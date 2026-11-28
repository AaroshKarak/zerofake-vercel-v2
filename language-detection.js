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
    worker.onmessage = ({ data: { id, label } }) => {
      const request = pending.get(id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(id);
      request.resolve(label);
    };
    worker.onerror = resetWorker;
    worker.onmessageerror = resetWorker;
  }
  return worker;
}

export async function detectSpokenLanguage(blob) {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
  const samples = new Float32Array(Math.min(audio.length, MAX_SAMPLES));
  if (samples.length < SAMPLE_RATE) return null;

  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      samples[i] += data[i] / audio.numberOfChannels;
    }
  }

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
