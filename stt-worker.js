/* stt-worker.js — v71 STT EAR, worker side (module worker; v70 + v71:
   500 ms partials, VAD run-now, progress_callback, cache pins, config).
   ------------------------------------------------------------------
   Runs the on-device speech recogniser OFF the main thread so her
   face, her voice and the VAD cut never wait on inference.

   MODELS (verified against the Hugging Face Hub API, Dec 6, 2026):
   - FIRST:  onnx-community/moonshine-tiny-ONNX — Moonshine tiny,
     27M params (NOT 5.8M — fulllive.md §2 Route 2 carried a wrong
     figure; corrected in BUILD-NOTE-stt-ear.md), MIT license,
     base UsefulSensors/moonshine-tiny. Streaming-first design,
     reads the raw 16 kHz waveform, needs no log-mel preprocessor.
     Quantized (q8) files fetched by transformers.js dtype 'q8':
     encoder_model_quantized.onnx 7,937,661 B + decoder_model_merged_
     quantized.onnx 20,243,286 B = ~27.2 MB + tokenizer/configs,
     ~30 MB all-in (TARGET — exact set depends on the transformers.js
     version's file choice; verify on the measurement page).
   - FALLBACK: onnx-community/whisper-tiny.en — OpenAI Whisper tiny.en,
     39M params, OpenAI weights MIT (the onnx-community Hub card tags
     the conversion repo apache-2.0; both permissive open licences).
     q8 files: encoder_model_quantized.onnx 10,124,993 B +
     decoder_model_merged_quantized.onnx 30,718,858 B = ~39 MB +
     tokenizer/vocab, ~40-42 MB all-in (TARGET).

   RUNTIME: @huggingface/transformers 4.3.2 (Apache-2.0, verified
   against the npm registry Dec 6, 2026; bundles onnxruntime-web
   1.31.0-dev). Loader pattern is v68's Silero pattern, reused
   exactly: vendored copy first (./stt/transformers.web.js), jsDelivr
   CDN fallback. Models: vendored path first (env.localModelPath
   './stt/models/'), Hugging Face Hub remote fallback. Lazy-fetched
   on first live use, cached by transformers.js in the Cache API.
   NEVER inlined — 30-40 MB of weights against the 3 MB app bar.

   PLATFORM FACTS (not choices):
   - GitHub Pages cannot set COOP/COEP headers, so there is NO
     SharedArrayBuffer, so onnxruntime-web WASM is SINGLE-THREADED.
     env.backends.onnx.wasm.numThreads = 1 is set explicitly; do not
     raise it — it cannot work without SAB and will only fail.
   - WebGPU (iOS 26+, default) is the fast path and does not need
     SAB. It is tried first when navigator.gpu exists, WASM second.
     Both are tried per model before the next model is tried.
   - iOS Safari tab memory is ~1-1.5 GB. Tiny models are far under
     it. Do not attempt Whisper small (244M) without measuring.
   - NO network call in this file goes to any STT service. The only
     hosts are the same-origin vendored files, jsDelivr (runtime
     fallback) and huggingface.co (model weights). No keys, no
     accounts, no vendor. Audio never leaves the device.

   STREAMING SHAPE: the main thread forwards 50 ms frames; this
   worker keeps a rolling 12 s ring. While speech is active it
   re-runs the pipeline on the ring about once a second and emits
   PARTIAL text (diffed against the last emission so the UI only
   ever sees new words). On flush (speech end) it emits the FINAL
   text and resets. The VAD cut is NOT this worker's job — the
   energy tripwire on the main thread cuts her voice in ~150 ms;
   this worker only confirms WHAT he said. Cut fast on VAD,
   confirm on STT — the two decisions stay separate.
   ------------------------------------------------------------------ */

const MOONSHINE_ID = 'onnx-community/moonshine-tiny-ONNX';
const WHISPER_ID = 'onnx-community/whisper-tiny.en';
const TRANSFORMERS_VERSION = '4.3.2';
const RUNTIME_ATTEMPTS = [
  './stt/transformers.web.js', // vendored first (v68 Silero pattern)
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@' + TRANSFORMERS_VERSION + '/dist/transformers.web.js',
];
let MODEL_ORDER = [MOONSHINE_ID, WHISPER_ID]; // Moonshine first, Whisper fallback (config can reorder)
const RING_SECONDS = 12;
const RING_MAX = 16000 * RING_SECONDS;
let PARTIAL_EVERY_MS = 500; // v71 G1: 500 ms cadence (was 1000) — TARGET, unmeasured until his iPhone 14 runs it
let MIN_PARTIAL_SAMPLES = 8000; // v71 G1: 0.5 s minimum (was 1 s)
let FORCE_WASM = false; // v71 config: backend 'wasm' forces WASM-only devices

let TF = null;
let transcriber = null;
let activeModel = null;
let activeDevice = null;
let loadFailed = false;

let ring = new Float32Array(RING_MAX);
let ringLen = 0;
let lastEmitted = '';
let busy = false;
let lastRunAt = 0;
let framesSinceRun = 0;

function post(msg) {
  try { self.postMessage(msg); } catch (e) {}
}

function ringPush(pcm) {
  // Append, dropping the oldest audio when the 12 s ring is full.
  if (pcm.length >= RING_MAX) {
    ring.set(pcm.subarray(pcm.length - RING_MAX));
    ringLen = RING_MAX;
    return;
  }
  if (ringLen + pcm.length > RING_MAX) {
    var overflow = ringLen + pcm.length - RING_MAX;
    ring.copyWithin(0, overflow);
    ringLen -= overflow;
  }
  ring.set(pcm, ringLen);
  ringLen += pcm.length;
}

function ringSnapshot() {
  return ring.slice(0, ringLen);
}

function commonPrefixLen(a, b) {
  var n = Math.min(a.length, b.length);
  var i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

async function runOnce(isFinal) {
  if (!transcriber || busy) return;
  if (ringLen < (isFinal ? 4000 : MIN_PARTIAL_SAMPLES)) return;
  busy = true;
  var t0 = Date.now();
  try {
    // G11: partials run on the NEWEST 4 s only (the ring is 12 s);
    // the final flush uses the full ring.
    var audio = isFinal ? ringSnapshot() : ringSnapshot().slice(Math.max(0, ringLen - 64000));
    // Whisper works on chunked windows; Moonshine reads the raw
    // waveform. chunk_length_s / stride_length_s are the pipeline's
    // long-audio chunking knobs and are harmless for Moonshine.
    var out = await transcriber(audio, {
      chunk_length_s: 4,
      stride_length_s: 1,
      return_timestamps: false,
    });
    var text = String((out && out.text) || '').trim();
    if (!text) return;
    var inferMs = Date.now() - t0;
    var audioMs = Math.round(audio.length / 16);
    if (isFinal) {
      post({ type: 'final', text: text, model: activeModel, device: activeDevice, inferMs: inferMs, audioMs: audioMs, at: Date.now() });
      lastEmitted = '';
      ringLen = 0;
    } else {
      // Partial: only the NEW tail past what was already emitted.
      var cut = commonPrefixLen(text, lastEmitted);
      var fresh = text.slice(cut).trim();
      if (fresh) {
        post({ type: 'partial', text: text, fresh: fresh, model: activeModel, device: activeDevice, inferMs: inferMs, audioMs: audioMs, at: Date.now() });
        lastEmitted = text;
      }
    }
  } catch (e) {
    // One failed inference never kills the ear: the next window retries.
    post({ type: 'infer-error', error: String((e && e.message) || e) });
  } finally {
    busy = false;
    lastRunAt = Date.now();
    framesSinceRun = 0;
  }
}

async function loadRuntime() {
  if (TF) return TF;
  var lastErr = null;
  for (var i = 0; i < RUNTIME_ATTEMPTS.length; i++) {
    try {
      TF = await import(RUNTIME_ATTEMPTS[i]);
      post({ type: 'runtime-loaded', src: i === 0 ? 'vendored' : 'cdn' });
      return TF;
    } catch (e) { lastErr = e; }
  }
  var err = lastErr || new Error('transformers.js runtime unavailable (vendored + CDN both failed)');
  // F1: post the failure — the v70 inner catch swallowed it and the
  // ear sat on 'loading' forever with no downgrade. BOTH names post:
  // 'runtime-unavailable' names the failure distinctly, and
  // 'stt-unavailable' is the ear-level signal the downgrade listens
  // for. (The 'stt-unavailable' post used to live only at the end of
  // loadModels, after both models fail — unreachable when the runtime
  // itself fails first, because loadRuntime throws before loadModels
  // gets there. Post it here too, without the loadModels errors list.)
  post({ type: 'runtime-unavailable', error: String((err && err.message) || err) });
  post({ type: 'stt-unavailable', errors: [String((err && err.message) || err)] });
  throw err;
}

async function loadModels() {
  if (transcriber) return { model: activeModel, device: activeDevice };
  // A previous failure does NOT poison the session: an explicit new
  // 'load' (manual re-prime from the measurement page) retries both
  // models. 'load' is only ever sent on demand, never in a loop.
  loadFailed = false;
  await loadRuntime();
  // M3: cache pinned explicitly — never library-default only.
  try { TF.env.useBrowserCache = true; TF.env.cacheKey = 'transformers-cache'; TF.env.useWasmCache = true; } catch (e) {}
  // Single-threaded WASM: GitHub Pages has no COOP/COEP, so no
  // SharedArrayBuffer exists and multi-threaded WASM cannot run.
  // WebGPU does not need SAB and is the fast path when present.
  try {
    TF.env.backends.onnx.wasm.numThreads = 1;
    TF.env.backends.onnx.wasm.proxy = false;
  } catch (e) {}
  // Vendored models first, Hub fallback — the v68 Silero pattern.
  try {
    TF.env.allowLocalModels = true;
    TF.env.localModelPath = './stt/models/';
  } catch (e) {}
  var hasGpu = false;
  try { hasGpu = !!(self.navigator && self.navigator.gpu); } catch (e) {}
  var devices = (hasGpu && !FORCE_WASM) ? ['webgpu', 'wasm'] : ['wasm'];
  var errors = [];
  for (var m = 0; m < MODEL_ORDER.length; m++) {
    for (var d = 0; d < devices.length; d++) {
      try {
        transcriber = await TF.pipeline('automatic-speech-recognition', MODEL_ORDER[m], {
          device: devices[d],
          dtype: 'q8', // quantized weights: ~30 MB Moonshine, ~40 MB Whisper
          progress_callback: function (p) {
            // M2: real download progress for the "warming up" line.
            try { post({ type: 'progress', status: p && p.status, file: p && p.file, loaded: p && p.loaded, total: p && p.total, percent: (p && p.total) ? Math.round((p.loaded || 0) / p.total * 100) : null }); } catch (e) {}
          },
        });
        activeModel = MODEL_ORDER[m];
        activeDevice = devices[d];
        post({ type: 'ready', model: activeModel, device: activeDevice, dtype: 'q8' });
        return { model: activeModel, device: activeDevice };
      } catch (e) {
        errors.push(MODEL_ORDER[m] + '/' + devices[d] + ': ' + String((e && e.message) || e));
        transcriber = null;
      }
    }
  }
  loadFailed = true;
  post({ type: 'stt-unavailable', errors: errors });
  throw new Error('on-device STT unavailable: both models, all devices failed');
}

self.onmessage = async function (ev) {
  var msg = (ev && ev.data) || {};
  try {
    if (msg.type === 'load') {
      try { await loadModels(); } catch (e) { /* stt-unavailable already posted */ }
    } else if (msg.type === 'audio') {
      if (!msg.pcm) return;
      ringPush(msg.pcm);
      framesSinceRun++;
      // Streaming partials: about once a second while speech is active.
      if (transcriber && !busy && Date.now() - lastRunAt >= PARTIAL_EVERY_MS) {
        runOnce(false);
      }
    } else if (msg.type === 'config') {
      // v71: switch engine/backend/partial cadence without a rebuild.
      try {
        if (msg.prefer === 'whisper') MODEL_ORDER = [WHISPER_ID, MOONSHINE_ID];
        else if (msg.prefer === 'moonshine') MODEL_ORDER = [MOONSHINE_ID, WHISPER_ID];
        if (typeof msg.partialMs === 'number') PARTIAL_EVERY_MS = Math.max(250, Math.min(5000, msg.partialMs));
        if (msg.backend === 'wasm') FORCE_WASM = true;
        else if (msg.backend === 'auto' || msg.backend === 'webgpu') FORCE_WASM = false;
      } catch (e) {}
    } else if (msg.type === 'run-now') {
      // G1: VAD-triggered early partial — first above-floor frame.
      if (transcriber && !busy && ringLen >= 8000) runOnce(false);
    } else if (msg.type === 'flush') {
      // Speech ended: confirm the final words, then reset the ring.
      await runOnce(true);
    } else if (msg.type === 'reset') {
      ringLen = 0;
      lastEmitted = '';
    } else if (msg.type === 'stop') {
      ringLen = 0;
      lastEmitted = '';
      transcriber = null;
      activeModel = null;
      activeDevice = null;
    }
  } catch (e) {
    post({ type: 'worker-error', error: String((e && e.message) || e) });
  }
};
