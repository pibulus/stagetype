// StageType On-Device Speech Worker (Browser-Only ESM, $0/hr, zero audio leaves the device).
// Routes English talks to UsefulSensors Moonshine Base ONNX (dynamic length, no 30s zero-padding)
// and Spanish / multilingual talks to Whisper Base ONNX via WebGPU with automatic WASM fallback.

import { env, pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

const HALLUCINATION_RE =
  /^(?:\[.*?\]|\(.*?\)|\*.*?\*|thank you(?: for watching| very much)?\.?|thanks for watching\.?|subtitles by .*|amara\.org.*|you|\.+|\s*)$/i;

let transcriber = null;
let loadedModelId = null;
let queue = Promise.resolve();

function modelForLang(lang) {
  const short = String(lang || "en").toLowerCase().split("-")[0];
  return short === "en" ? "onnx-community/moonshine-base-ONNX" : "onnx-community/whisper-base";
}

function whisperLangCode(lang) {
  const short = String(lang || "en").toLowerCase().split("-")[0];
  if (!short || short === "multi") return undefined;
  return short === "yue" ? "chinese" : short;
}

async function hasWebGPU() {
  try {
    if (typeof navigator === "undefined" || !("gpu" in navigator)) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function ensurePipeline(modelId, id) {
  if (transcriber && loadedModelId === modelId) return transcriber;
  if (transcriber) {
    try {
      await transcriber.dispose?.();
    } catch { /* ignore */ }
    transcriber = null;
    loadedModelId = null;
  }
  const makeProgress = () => {
    const onnxFiles = new Map();
    let lastKey = "";
    const emit = (phase, progress) => {
      const key = `${phase}:${progress}`;
      if (key === lastKey) return;
      lastKey = key;
      self.postMessage({ id, type: "progress", phase, progress, modelId });
    };
    return (info) => {
      if (!info || typeof info !== "object") return;
      const file = typeof info.file === "string" ? info.file : "";
      const isWeight = /\.onnx(?:_data)?$/i.test(file) || (typeof info.total === "number" && info.total >= 1_000_000);
      if (isWeight && file) {
        const prev = onnxFiles.get(file) || { loaded: 0, total: 0, done: false };
        if (info.status === "initiate" || info.status === "download") {
          onnxFiles.set(file, prev);
        } else if (info.status === "progress") {
          const total = typeof info.total === "number" && info.total > 0 ? info.total : prev.total;
          const loaded = typeof info.loaded === "number" && info.loaded >= 0
            ? info.loaded
            : (total > 0 && typeof info.progress === "number" ? (total * info.progress) / 100 : prev.loaded);
          onnxFiles.set(file, { loaded, total, done: false });
        } else if (info.status === "done") {
          onnxFiles.set(file, {
            loaded: prev.total || prev.loaded || 1,
            total: prev.total || prev.loaded || 1,
            done: true,
          });
        }
      }
      if (!onnxFiles.size) return;
      let sumLoaded = 0;
      let sumTotal = 0;
      let anyPending = false;
      for (const f of onnxFiles.values()) {
        if (!f.done) anyPending = true;
        if (f.total > 0) {
          sumLoaded += Math.min(f.loaded, f.total);
          sumTotal += f.total;
        }
      }
      if (!anyPending) {
        emit("warmup", 100);
      } else if (sumTotal > 0) {
        emit("download", Math.min(99, Math.round((sumLoaded / sumTotal) * 100)));
      } else if (isWeight && typeof info.progress === "number") {
        emit("download", Math.min(99, Math.round(info.progress)));
      }
    };
  };
  const dtype = { encoder_model: "fp32", decoder_model_merged: "q4" };
  if (await hasWebGPU()) {
    try {
      transcriber = await pipeline("automatic-speech-recognition", modelId, {
        device: "webgpu",
        dtype,
        progress_callback: makeProgress(),
      });
      loadedModelId = modelId;
      return transcriber;
    } catch {
      // Fall back cleanly to single-thread WASM (weights already cached; compiling session)
      self.postMessage({ id, type: "progress", phase: "warmup", progress: 100, modelId });
    }
  }
  transcriber = await pipeline("automatic-speech-recognition", modelId, {
    device: "wasm",
    dtype,
    progress_callback: makeProgress(),
  });
  loadedModelId = modelId;
  return transcriber;
}

self.onmessage = (event) => {
  queue = queue.then(async () => {
    const { id, type, audio, lang } = event.data || {};
    const modelId = modelForLang(lang);
    try {
      const asr = await ensurePipeline(modelId, id);
      if (type === "load") {
        self.postMessage({ id, type: "ready", modelId });
        return;
      }
      if (type === "transcribe" && audio instanceof Float32Array) {
        const isWhisper = modelId.includes("whisper");
        const opts = isWhisper ? { language: whisperLangCode(lang), task: "transcribe" } : {};
        const out = await asr(audio, opts);
        const raw = (typeof out?.text === "string" ? out.text : "").trim();
        const text = HALLUCINATION_RE.test(raw) ? "" : raw;
        self.postMessage({ id, type: "result", text });
      }
    } catch (err) {
      self.postMessage({ id, type: "error", error: err?.message || String(err) });
    }
  });
};
