/* stt-ear.js — v73 STT EAR, main-thread ear module (v70 + v71 fixes:
   server /listen rung, loud mic-denied, frames-stop watchdog, progress,
   v64 no-auto-cut, one-mic-stream reuse, VAD-triggered early run;
   v72: session flip, mic-failure classification, gesture retry;
   v73: EAR-WORKER WATCHDOG — a silently hung worker is caught by a
   silence timeout, terminated, and downgraded LOUDLY, with a
   generation guard so a late-waking dead worker can never deliver
   stale results. See WATCHDOG-v73.md.)
   ==================================================================
   THE WAY AROUND WebKit #321436. The Web Speech API ear is dead
   while she speaks (0 interim results during TTS, measured in the
   bug thread) and goes deaf after the first session. So we built
   the ear ourselves: always-open mic -> AudioWorklet PCM tap ->
   16 kHz mono -> energy VAD cut (instant) + on-device streaming
   STT in a Web Worker (the words). $0, no vendor, no keys, no
   account, no audio ever leaving the device.

   WHAT THIS MODULE IS / IS NOT
   - IS the ear: mic capture, resample hand-off, echo gating, the
     instant VAD cut decision, the STT worker bridge, and the
     fallback chain. It feeds the 7-state talk machine v68 already
     built (26 ms cut, resume-from-kept-chunk, false-alarm resume)
     through onCut / onPartial / onFinal callbacks and window events.
   - IS NOT a rebuild of anything v68 owns: the energy + Silero VAD
     stays in v68's talk layer (this module mirrors its exact
     tripwire constants so behaviour is identical, and exposes
     noteSileroSpeechStart() so v68's Silero confirmer can still
     fire a cut through the same guard). The state machine, the
     resume path, the gapless TTS and herInterrupt() (STILL DISABLED
     until Jacob says yes to the rule) are untouched.

   FALLBACK ORDER — explicit, never silence:
     1. ondevice   — Moonshine tiny (streaming partials) in a Worker,
                      Whisper tiny.en fallback inside the same worker.
     2. webspeech  — hardened Web Speech API (abort + fresh instance
                      + TTS primer, fulllive.md §1.3). Turn-taking
                      only — deaf while she speaks, by platform fact.
     3. server     — VAD-gated utterance to the live /listen endpoint
                      (Whisper Large v3 Turbo, server-side). Words
                      ~1.7 s after he stops. Never streamed chunks.
     4. energy     — energy VAD alone: cut without words.
     5. v64        — no automatic ear at all; the ✋ Cut in button
                      is the only door (v68's existing button).
   Every failure steps DOWN one rung, never to a dead ear.

   ECHO HANDLING — her PCM output envelope is known:
   - The VAD tripwire is v68's exact rule: a frame counts as HIM
     only when mic RMS beats max(0.09, herLevel * 2.2) for 3 x 50 ms
     frames. Bias: miss a soft interruption, never false-cut her.
   - The STT ring is gated the same way: a frame whose mic RMS is
     at or below the echo floor while she is speaking is replaced
     with SILENCE before it reaches the model, so her voice never
     gets transcribed as his words. A frame above the floor passes
     through untouched. Windows that are >80% gated are never sent
     for inference at all.
   - Residual risk, stated plainly: loud her + quiet him + speaker
     = some false trips. The false-alarm resume path (v68, already
     built) absorbs them — that is what it is for.

   PLATFORM FACTS (not choices):
   - getUserMedia is held open for the whole live session with
     echoCancellation: true (never false — WebKit #333225: false
     makes her ~20 dB quieter). audioSession stays 'play-and-record'
     for the whole session; the integrator sets it once and stops
     flipping per turn (v68 already manages this).
   - GitHub Pages cannot set COOP/COEP -> no SharedArrayBuffer ->
     onnxruntime-web WASM is single-threaded (numThreads = 1, set
     in stt-worker.js). WebGPU (iOS 26+) is the fast path and does
     not need SAB.
   - Models are lazy-fetched on FIRST LIVE USE (prime() is called
     by start(), and can be called earlier on a user gesture),
     cached by transformers.js in the Cache API, NEVER inlined
     (30-40 MB of weights vs the 3 MB app bar).
   - The VAD cut NEVER waits for the model: the tripwire lives in
     the worklet frames on the main thread. Until the model is
     ready the ear cuts on energy alone and the words arrive when
     the model loads.

   LATENCY FIGURES IN THIS FILE ARE TARGETS, NOT MEASUREMENTS.
   Nothing is measured until Jacob's iPhone 14 runs it. Every
   target is marked TARGET. See BUILD-NOTE-stt-ear.md for the
   measurement page checklist.
   ================================================================== */
(function (root, factory) {
  var SttEar = factory();
  if (typeof root !== 'undefined') {
    try { root.SttEar = SttEar; } catch (e) {}
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = SttEar;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* The factory is defined OUTSIDE the UMD wrapper's scope, so it
     cannot see the wrapper's `root` parameter — resolve the global
     object here instead. (In the browser this is window/self; in
     the harness vm it is the sandbox.) */
  var root = (typeof self !== 'undefined') ? self
    : ((typeof window !== 'undefined') ? window
    : ((typeof globalThis !== 'undefined') ? globalThis : null));

  /* ---- constants -------------------------------------------------- */
  var SAMPLE_RATE = 16000;
  var FRAME_SAMPLES = 800; // 50 ms @ 16 kHz — matches v68's VAD tick
  var FALLBACK_ORDER = ['ondevice', 'webspeech', 'server', 'energy', 'v64'];
  var WORKLET_URL = './stt-ear-worklet.js';
  var WORKER_URL = './stt-worker.js';
  // v68's exact echo rule (push-v68/index.html vadTick): a spike
  // counts as HIM only when it beats her level by ~+6 dB (x2.2) and
  // sustains 150 ms (3 ticks). Same numbers here, same behaviour.
  var ECHO_FLOOR = 0.09;      // absolute mic-RMS floor, v68
  var ECHO_RATIO = 2.2;       // herLevel * 2.2, v68 (~+6 dB)
  var SUSTAIN_FRAMES = 3;     // 3 x 50 ms = 150 ms, v68
  var RECUT_GUARD_MS = 1500;  // v68's refire guard
  var HER_SPEAKING_LEVEL = 0.15; // herLevel above this = she is speaking (gating)
  var GATED_SKIP = 0.8;       // window >80% gated -> skip inference
  var WS_DEAD_SESSIONS = 2;   // consecutive result-less Web Speech sessions -> downgrade
  var WS_SESSION_WATCHDOG_MS = 15000;
  // v73: ear-worker watchdog timeouts (overridable via opts for the
  // harness only — watchdogLoadMs / watchdogInferMs / watchdogSilenceMs).
  // LOAD 90 s of SILENCE: Moonshine ~30 MB / Whisper ~40 MB of weights;
  // transformers.js progress_callback fires per fetch chunk, so a LIVE
  // download talks every few seconds at most. 90 s of total silence
  // cannot be a live download — the fetch hung, the runtime import
  // stalled, or the thread is wedged. A slow-but-alive download never
  // fires: any progress message resets the timer.
  // INFER 20 s of SILENCE after a run was requested (run-now / flush):
  // one inference on a <=4 s window with a tiny model is seconds on
  // single-threaded WASM (this file's own TARGET is ~1 s partial
  // cadence). 20 s is ~5x the plausible worst case and bounds
  // "Listening… forever" to 20 s.
  // No total-load cap, by choice: a trickling download is alive by
  // definition, and a cap would false-fire on Jacob's real first load
  // on slow cellular. The failure being closed is the SILENT hang.
  var WATCHDOG_LOAD_MS = 90000;
  var WATCHDOG_INFER_MS = 20000;
  var WATCHDOG_SILENCE_MS = 2000; // speech ended this long ago = no run outstanding (transcription arm only)

  function now() { return Date.now(); }
  function clamp01(v) { v = Number(v) || 0; return v < 0 ? 0 : (v > 1 ? 1 : v); }

  function create(opts) {
    opts = opts || {};
    var log = (typeof opts.log === 'function') ? opts.log : function () {};
    var onCut = (typeof opts.onCut === 'function') ? opts.onCut : null;
    var onPartial = (typeof opts.onPartial === 'function') ? opts.onPartial : null;
    var onFinal = (typeof opts.onFinal === 'function') ? opts.onFinal : null;
    var onState = (typeof opts.onState === 'function') ? opts.onState : null;
    var onError = (typeof opts.onError === 'function') ? opts.onError : null;
    // v71 config — one object, switchable without a rebuild.
    var cfg = {};
    try { cfg = (typeof root !== 'undefined' && root.__claudiaEarConfig) || {}; } catch (e) {}
    var listenUrl = (typeof opts.listenUrl === 'string' && opts.listenUrl)
      || (typeof cfg.listenUrl === 'string' && cfg.listenUrl)
      || 'https://claudia.jacobhernandez20188.workers.dev/listen';

    var S = {
      ear: 'ondevice',          // current rung of FALLBACK_ORDER
      sttState: 'idle',         // idle | loading | ready | failed
      model: null,
      device: null,
      started: false,
      speaking: false,          // she is speaking
      herLevel: 0,              // window.__claudiaVoiceLevel, 0..1
      stream: null,
      audioCtx: null,
      streamOwned: false,   // v72: true only when the ear opened this stream itself
      ctxOwned: false,      // v72: true when attachStream created the context (safe to close on retry)
      workletNode: null,
      worker: null,
      wsRecog: null,
      wsSessions: 0,            // consecutive result-less Web Speech sessions
      wsWatchdog: 0,
      above: 0,                 // consecutive frames above the echo floor
      lastCutAt: 0,
      cuts: 0,
      partials: 0,
      finals: 0,
      downgrades: [],
      gatedFrames: 0,
      totalFrames: 0,
      windowGated: 0,
      windowTotal: 0,
      primed: false,
      // Mic-health (Jacob, Dec 6 12:13 AM: v69 "not catching my
      // voice" at all). The #321436 silent-death symptom is a LIVE
      // track delivering RMS 0.0000 forever — no error, no event.
      // The ear watches for it and says so, instead of staying
      // silently deaf.
      zeroRmsFrames: 0,       // consecutive frames at exactly 0 RMS
      micMuted: false,         // true once the silent-death pattern trips
      micTrackState: 'unknown', // live | muted | ended | unknown
      // v73 MIC-RESURRECT: the iOS PWA kill (app-switch / lock) ends
      // the mic with no error — micLost / micLostAt name it, wasLive
      // remembers the tap went live, explicitOff remembers the user
      // stopped it on purpose (never auto re-acquire then).
      micLost: null,          // loss reason while the mic is lost, else null
      micLostAt: 0,           // when the loss was detected
      wasLive: false,         // the tap went live at least once
      explicitOff: false,     // stop() was called deliberately
      tearingDown: false,     // stop/retry/fail is stopping its own tracks — those 'ended' events are not a loss
      // v71: config + server rung + watchdogs.
      engine: 'moonshine',    // from __claudiaEarConfig
      vadFloor: 0.09,          // from __claudiaEarConfig (default 0.09)
      listenUrl: '',           // from __claudiaEarConfig
      loadProgress: null,      // {percent, loaded, total, file} while downloading
      serverListens: 0,        // /listen utterances sent this session
      primeAt: 0,              // when the current load started (retry clock)
      lastFrameAt: 0,          // last worklet frame arrival (frames-stop watchdog)
      micWatchdog: 0,          // 1 s interval id, samples the track directly
      serverPcm: [],           // buffered utterance PCM for the server rung
      serverSpeaking: false,   // utterance in progress
      serverSpeechEndAt: 0,    // when his voice last crossed the floor
      // v73: ear-worker watchdog — a worker that hangs silently
      // (posts nothing, throws nothing) must never leave the app in
      // "Listening…" forever. epoch: bumped on every spawn /
      // terminate; a message from a dead epoch is ignored, so a
      // wedged worker that wakes up late can never deliver stale
      // results into the live conversation.
      epoch: 0,                // live ear-worker generation
      watchdog: null,          // {phase, what, armedAt, timer} while armed
      lastWorkerAt: 0,         // last message from ANY worker epoch
      lastHimAt: 0,            // last above-floor frame (speech recency)
      watchdogTimeouts: 0,     // watchdog fires this session
      lastWatchdog: null,      // {at, phase, what, quietMs, fellBackTo}
    };
    // Apply the v71 config object (defaults above; opts win).
    try {
      if (typeof cfg.engine === 'string' && cfg.engine) S.engine = cfg.engine;
      if (typeof opts.engine === 'string' && opts.engine) S.engine = opts.engine;
      if (typeof cfg.vadFloor === 'number') S.vadFloor = cfg.vadFloor;
      if (typeof opts.vadFloor === 'number') S.vadFloor = opts.vadFloor;
      S.listenUrl = listenUrl;
    } catch (e) {}
    // v73: harness-only timeout overrides (opts.watchdogLoadMs /
    // watchdogInferMs / watchdogSilenceMs). The shipped defaults
    // above (90 s / 20 s / 2 s) are never changed live.
    var wdLoadMs = (typeof opts.watchdogLoadMs === 'number' && opts.watchdogLoadMs > 0) ? opts.watchdogLoadMs : WATCHDOG_LOAD_MS;
    var wdInferMs = (typeof opts.watchdogInferMs === 'number' && opts.watchdogInferMs > 0) ? opts.watchdogInferMs : WATCHDOG_INFER_MS;
    var wdSilenceMs = (typeof opts.watchdogSilenceMs === 'number' && opts.watchdogSilenceMs > 0) ? opts.watchdogSilenceMs : WATCHDOG_SILENCE_MS;

    function emit(name, detail) {
      try {
        if (typeof root !== 'undefined' && root.dispatchEvent && typeof root.CustomEvent === 'function') {
          root.dispatchEvent(new root.CustomEvent('stt-ear:' + name, { detail: detail || {} }));
        }
      } catch (e) {}
    }
    function setState(patch) {
      for (var k in patch) { if (Object.prototype.hasOwnProperty.call(patch, k)) S[k] = patch[k]; }
      try { if (onState) onState(getState()); } catch (e) {}
      emit('state', getState());
    }
    function getState() {
      return {
        ear: S.ear, sttState: S.sttState, model: S.model, device: S.device,
        started: S.started, speaking: S.speaking, herLevel: S.herLevel,
        cuts: S.cuts, partials: S.partials, finals: S.finals,
        downgrades: S.downgrades.slice(), primed: S.primed,
        micMuted: S.micMuted, micTrackState: S.micTrackState,
        micLost: S.micLost, wasLive: S.wasLive, explicitOff: S.explicitOff,
        zeroRmsFrames: S.zeroRmsFrames,
        engine: S.engine, vadFloor: S.vadFloor,
        loadProgress: S.loadProgress, serverListens: S.serverListens,
        // v73: watchdog state, for the mic diagnostics screen.
        watchdog: S.watchdog ? { phase: S.watchdog.phase, what: S.watchdog.what, armedAt: S.watchdog.armedAt, state: 'armed' } : null,
        lastWatchdog: S.lastWatchdog,
        workerEpoch: S.epoch,
        watchdogTimeouts: S.watchdogTimeouts,
      };
    }
    function echoFloor() {
      // v68's rule, verbatim: max(0.09, her * 2.2) — floor now from
      // the v71 config object (default 0.09, switchable live).
      return Math.max(S.vadFloor || ECHO_FLOOR, S.herLevel * ECHO_RATIO);
    }

    /* ---- the cut -------------------------------------------------- */
    function fireCut(kind) {
      // v71 F7: on the v64 rung there is NO automatic ear — the
      // ✋ Cut in button is the only door. Never auto-cut from here.
      if (S.ear === 'v64') return false;
      // The instant decision. Same 1500 ms refire guard as v68's vadFire.
      if (now() - S.lastCutAt < RECUT_GUARD_MS) return false;
      S.lastCutAt = now();
      S.cuts++;
      var detail = { kind: kind || 'energy', at: S.lastCutAt, ear: S.ear };
      log('stt-ear: cut (' + detail.kind + ', rung ' + S.ear + ')');
      try { if (onCut) onCut(detail); } catch (e) {}
      emit('cut', detail);
      return true;
    }
    // v68's Silero confirmer keeps owning its own decision; the
    // integrator wires its onSpeechStart here so a neural confirm
    // fires through the SAME guard as the energy tripwire.
    function noteSileroSpeechStart() {
      try { fireCut('silero'); } catch (e) {}
    }

    /* ---- frame path: VAD tripwire + STT gating -------------------- */
    function feed(frame) {
      // frame: { pcm: Float32Array(800) @ 16 kHz, rms: number, at: number }
      if (!frame || !frame.pcm) return;
      S.totalFrames++;
      S.lastFrameAt = now();
      S.windowTotal++;
      var rms = (typeof frame.rms === 'number') ? frame.rms : frameRms(frame.pcm);
      var floor = echoFloor();
      var isHim = rms > floor;

      // Mic-health: the #321436 silent death is a live track
      // delivering exactly 0.0000 RMS forever. Twenty consecutive
      // zero frames (1 s) trips micMuted and says so out loud
      // (onError + event) — a deaf ear must never look healthy.
      // One nonzero frame clears it (a real mic that was just quiet).
      if (rms === 0) {
        S.zeroRmsFrames++;
        if (S.zeroRmsFrames >= 20 && !S.micMuted) {
          S.micMuted = true;
          log('stt-ear: MIC MUTED — live track, 1 s of exactly 0 RMS (WebKit #321436 silent-death pattern)');
          try { if (onError) onError({ type: 'mic-muted', at: now() }); } catch (e) {}
          emit('mic-muted', { at: now() });
          setState({ micMuted: true });
        }
      } else {
        var wasMuted = S.micMuted;
        S.zeroRmsFrames = 0;
        S.micMuted = false;
        if (wasMuted) {
          log('stt-ear: mic live again (nonzero RMS after mute)');
          emit('mic-live', { at: now() });
          setState({ micMuted: false });
        }
      }
      // Track state, sampled once a second from the MediaStreamTrack
      // itself (muted / ended are the other two silent-death shapes).
      if (S.totalFrames % 20 === 0) {
        try {
          var tr = S.stream && S.stream.getAudioTracks && S.stream.getAudioTracks()[0];
          if (tr) {
            var st = tr.readyState === 'ended' ? 'ended' : (tr.muted ? 'muted' : 'live');
            if (st !== S.micTrackState) { S.micTrackState = st; setState({ micTrackState: st }); }
          }
        } catch (e) {}
      }

      // 1) VAD tripwire — the instant decision, never waits for STT.
      if (isHim) { S.above++; S.lastHimAt = now(); } else { S.above = 0; }
      if (isHim && S.above === 1 && S.worker) {
        // G1: first above-floor frame — ask the worker for an early
        // partial run now, don't wait for the 500 ms cadence.
        try { S.worker.postMessage({ type: 'run-now' }); } catch (e) {}
        // v73: a run was requested — the worker owes an answer.
        // (Arms only once ready; while loading, the load timer owns
        // the watchdog.) A partial slides it; speech ending ends it.
        wdArm('infer', 'transcription');
      } else if (!isHim && S.watchdog && S.watchdog.phase === 'infer' && S.watchdog.what !== 'final confirmation' && S.lastHimAt && now() - S.lastHimAt > wdSilenceMs) {
        // v73: speech ended 2 s ago and no flush re-armed the
        // timer — nothing is outstanding, so the transcription arm
        // stands down instead of firing on a healthy idle worker.
        wdDisarm();
      }
      if (S.above >= SUSTAIN_FRAMES) {
        S.above = 0;
        fireCut('energy');
        // Speech is active: ask the worker for a final once it ends.
        // (The worker flushes on 'flush'; the end is detected below
        // by the speaking tail — see the silence counter.)
      }

      // 2) STT gating — her voice never reaches the model.
      var pcm = frame.pcm;
      if (!isHim && S.herLevel > HER_SPEAKING_LEVEL) {
        // Below the echo floor while she speaks: this frame is her
        // voice leaking through the speaker. Zero it.
        for (var i = 0; i < pcm.length; i++) pcm[i] = 0;
        S.gatedFrames++;
        S.windowGated++;
      }
      // 2b) Server rung — VAD-gated utterance capture. His speech
      // starts an utterance; 300 ms of below-floor silence ends it
      // and sends the buffered PCM to /listen as one WAV.
      if (S.ear === 'server') {
        if (isHim) {
          if (!S.serverSpeaking) { S.serverSpeaking = true; S.serverPcm = []; }
          S.serverSpeechEndAt = 0;
          try { S.serverPcm.push(new Float32Array(pcm)); } catch (e) {}
        } else if (S.serverSpeaking) {
          if (!S.serverSpeechEndAt) S.serverSpeechEndAt = now();
          else if (now() - S.serverSpeechEndAt >= 300) { S.serverSpeaking = false; S.serverSpeechEndAt = 0; sendServerUtterance(); }
        }
      }
      // 3) Forward to the worker (it buffers, runs partials ~1/s
      // TARGET, and confirms finals on flush). The worker drops
      // frames until the model is ready; the cut never waits.
      if (S.worker) {
        try {
          var copy = new Float32Array(pcm);
          S.worker.postMessage({ type: 'audio', pcm: copy }, [copy.buffer]);
        } catch (e) {}
      }
      // Window bookkeeping: a window that is mostly her gets skipped
      // by the worker via 'reset' (see flushSilence below).
      if (S.windowTotal >= 20) { // 20 x 50 ms = 1 s windows
        if (S.windowTotal > 0 && S.windowGated / S.windowTotal >= GATED_SKIP && S.worker) {
          try { S.worker.postMessage({ type: 'reset' }); } catch (e) {}
        }
        S.windowGated = 0;
        S.windowTotal = 0;
      }
    }
    function frameRms(pcm) {
      var sum = 0;
      for (var i = 0; i < pcm.length; i++) { var d = pcm[i]; sum += d * d; }
      return Math.sqrt(sum / (pcm.length || 1));
    }
    function flushSilence() {
      // Called by the integrator when his speech has ended (or by the
      // Web Speech rung on a final result): ask the worker to confirm
      // the final words for the ring it has buffered.
      if (S.worker && S.sttState === 'ready') {
        try { S.worker.postMessage({ type: 'flush' }); } catch (e) {}
        // v73: the final was requested — the worker owes an answer
        // (final, or infer-error). This arm is NOT stood down by
        // silence: Jacob is silent by definition after a flush.
        wdArm('infer', 'final confirmation');
      }
    }

    /* ---- v73: ear-worker watchdog --------------------------------- */
    // The v71 residual: a worker that hangs silently — posts
    // nothing, throws nothing — had no timeout-driven downgrade,
    // so the app sat in "Listening…" forever with no error
    // anywhere. The watchdog is a SILENCE detector, not a wall
    // clock: any worker message resets it. It only fires when the
    // worker is truly quiet past the limit.
    //
    // TWO PHASES, two different limits (the values are honest):
    // - 'load': armed by prime() when work is sent. Any progress /
    //   runtime-loaded message slides the deadline 90 s out, so a
    //   slow-but-alive download on bad cellular never fires.
    // - 'infer': armed only when a run is actually requested
    //   (run-now on the first above-floor frame, flush on speech
    //   end) and only once the model is ready. Idle silence never
    //   arms it — a quiet worker with nothing to do is healthy.
    //   A partial slides it while speech is live; a final or an
    //   infer-error ends the run; 2 s of below-floor frames after
    //   speech ends stands the transcription arm down (nothing is
    //   outstanding — the flush re-arms if one is owed). The flush
    //   arm ('final confirmation') is never stood down by silence:
    //   Jacob is silent by definition after a flush, and the worker
    //   owes an answer.
    function wdArm(phase, what) {
      // Only the on-device rung owns a worker. Never arm an infer
      // timer while the model is still loading — the load timer
      // owns the watchdog until 'ready'.
      if (S.ear !== 'ondevice' || !S.worker) return false;
      if (phase === 'infer' && S.sttState !== 'ready') return false;
      wdDisarm();
      var wd = { phase: phase, what: what, armedAt: now(), timer: 0 };
      var limit = (phase === 'load') ? wdLoadMs : wdInferMs;
      wd.timer = setTimeout(function () {
        // The closure holds THIS watchdog object: if a newer arm
        // replaced it, this fire is stale and does nothing.
        if (S.watchdog !== wd) return;
        wdFire(wd);
      }, limit);
      S.watchdog = wd;
      return true;
    }
    function wdDisarm() {
      if (S.watchdog && S.watchdog.timer) { try { clearTimeout(S.watchdog.timer); } catch (e) {} }
      S.watchdog = null;
    }
    function wdNoteActivity(msgType) {
      // Any worker message proves liveness — slide the deadline
      // (or end the run, for terminal answers).
      S.lastWorkerAt = now();
      if (!S.watchdog) return;
      if (msgType === 'ready' || msgType === 'stt-unavailable' || msgType === 'runtime-unavailable' || msgType === 'final' || msgType === 'infer-error' || msgType === 'worker-error') { wdDisarm(); return; }
      if (msgType === 'partial') {
        // A partial while a FLUSH is outstanding is the worker still
        // working on the final — keep sliding. A partial on a
        // transcription arm only slides while speech is recent;
        // after speech ends the run is over (the flush re-arms).
        if (S.watchdog.phase === 'infer' && S.watchdog.what !== 'final confirmation' && now() - S.lastHimAt > wdSilenceMs) { wdDisarm(); return; }
      }
      // progress / runtime-loaded / partial (speech live): slide.
      wdArm(S.watchdog.phase, S.watchdog.what);
    }
    function terminateWorker() {
      // Terminate the wedged worker AND bump the epoch before any
      // retry: a worker that wakes up late must never deliver stale
      // results — its messages carry the dead epoch and are dropped.
      var w = S.worker;
      S.worker = null;
      S.epoch++;
      if (w) { try { w.terminate(); } catch (e) {} }
      wdDisarm();
    }
    function wdFire(wd) {
      if (!wd || S.watchdog !== wd || S.ear !== 'ondevice') return;
      var quietMs = now() - wd.armedAt;
      var quietLabel = (quietMs < 10000) ? ((Math.round(quietMs / 100) / 10) + ' s') : (Math.round(quietMs / 1000) + ' s');
      var next = FALLBACK_ORDER[FALLBACK_ORDER.indexOf(S.ear) + 1] || 'v64';
      S.watchdogTimeouts++;
      S.lastWatchdog = { at: now(), phase: wd.phase, what: wd.what, quietMs: quietMs, fellBackTo: next };
      // LOUD, three channels: diary (log -> logSpeech), onError
      // (the ear line), and the downgrade record (the mic screen).
      log('stt-ear: WATCHDOG — the on-phone ear stopped answering during ' + wd.what + ' (no worker message for ' + quietLabel + ') — worker terminated, switching to the backup listener (' + next + ')');
      try { if (onError) onError({ type: 'ear-timeout', code: 'ear-timeout', phase: wd.phase, what: wd.what, quietMs: quietMs, fellBackTo: next, at: now() }); } catch (e) {}
      emit('watchdog', { phase: wd.phase, what: wd.what, quietMs: quietMs, fellBackTo: next });
      setState({ sttState: 'failed' });
      terminateWorker();
      downgrade('ear-timeout: ' + wd.what + ' — no worker message for ' + quietLabel);
    }

    /* ---- on-device STT worker ------------------------------------- */
    function spawnWorker() {
      if (S.worker) return S.worker;
      try {
        var WorkerCtor = (typeof root !== 'undefined' && root.Worker) ? root.Worker : null;
        if (!WorkerCtor) throw new Error('Worker unavailable');
        var w = new WorkerCtor(opts.workerUrl || WORKER_URL, { type: 'module' });
        // v73: generation guard — this worker's messages are only
        // honoured while its epoch is the live one. A terminated
        // worker that wakes up late (its terminate raced its post)
        // is ignored, never downgraded, never transcribed.
        S.epoch++;
        var myEpoch = S.epoch;
        w.onmessage = function (ev) {
          if (myEpoch !== S.epoch) {
            log('stt-ear: ignoring message from dead ear-worker epoch ' + myEpoch + ' (live epoch ' + S.epoch + ')');
            return;
          }
          onWorkerMessage(ev);
        };
        w.onerror = function (e) {
          if (myEpoch !== S.epoch) return;
          log('stt-ear: worker error — ' + ((e && e.message) || 'unknown'));
          downgrade('STT worker error');
        };
        S.worker = w;
        return w;
      } catch (e) {
        log('stt-ear: cannot spawn STT worker — ' + (e && e.message));
        downgrade('STT worker unavailable');
        return null;
      }
    }
    function onWorkerMessage(ev) {
      var msg = (ev && ev.data) || {};
      try {
        // v73: ANY worker message proves liveness — slide (or end)
        // the watchdog deadline. The epoch guard already ran in the
        // spawnWorker wrapper, so every message here is live.
        wdNoteActivity(msg.type);
        if (msg.type === 'ready') {
          S.model = msg.model || null;
          S.device = msg.device || null;
          setState({ sttState: 'ready' });
          log('stt-ear: on-device STT ready — ' + S.model + ' on ' + S.device);
          emit('ready', { model: S.model, device: S.device });
        } else if (msg.type === 'runtime-loaded') {
          log('stt-ear: transformers.js runtime loaded (' + msg.src + ')');
        } else if (msg.type === 'partial') {
          S.partials++;
          var p = { text: msg.text || '', fresh: msg.fresh || '', model: msg.model || S.model, at: msg.at || now() };
          try { if (onPartial) onPartial(p); } catch (e) {}
          emit('partial', p);
        } else if (msg.type === 'final') {
          S.finals++;
          var f = { text: msg.text || '', model: msg.model || S.model, at: msg.at || now() };
          try { if (onFinal) onFinal(f); } catch (e) {}
          emit('final', f);
        } else if (msg.type === 'progress') {
          // M2: real download progress for the "warming up the ear…" line.
          var pct = (typeof msg.percent === 'number') ? msg.percent
            : (msg.total ? Math.round((msg.loaded || 0) / msg.total * 100) : null);
          S.loadProgress = { percent: pct, loaded: msg.loaded || 0, total: msg.total || 0, file: msg.file || '' };
          setState({ loadProgress: S.loadProgress });
          emit('progress', S.loadProgress);
        } else if (msg.type === 'runtime-unavailable') {
          // F1: the runtime load failed and the worker SAID SO (the
          // v70 inner catch swallowed it). Step down, loudly — but
          // only from the on-device rung: the worker posts this AND
          // 'stt-unavailable' for one failure, so an unguarded
          // handler would step down TWICE and skip the Web Speech rung.
          setState({ sttState: 'failed' });
          if (S.ear === 'ondevice') {
            log('stt-ear: ear brain file failed to load (vendored + CDN both failed) — downgrading to Web Speech');
            downgrade('ear brain file failed to load (vendored + CDN both failed)');
          } else {
            log('stt-ear: ear brain file failed to load (already on ' + S.ear + ' — no step down)');
          }
        } else if (msg.type === 'stt-unavailable') {
          setState({ sttState: 'failed' });
          if (S.ear === 'ondevice') {
            log('stt-ear: on-device STT failed (both models) — downgrading to Web Speech');
            downgrade('on-device STT unavailable (Moonshine + Whisper both failed)');
          } else {
            log('stt-ear: on-device STT failed (already on ' + S.ear + ' — no step down)');
          }
        } else if (msg.type === 'infer-error' || msg.type === 'worker-error') {
          log('stt-ear: ' + msg.type + ' — ' + (msg.error || ''));
          try { if (onError) onError(msg); } catch (e) {}
          // F1: a worker error while LOADING is a load failure — the
          // ear must step down, not sit on 'loading' forever. A
          // worker error while ready is transient: log it only.
          if (msg.type === 'worker-error' && S.sttState === 'loading') downgrade('STT worker error while loading');
        }
      } catch (e) {}
    }
    // Lazy model load on FIRST LIVE USE. Called by start(); the
    // integrator may call it earlier (e.g. on the first user tap)
    // so the download starts before she first speaks. The VAD cut
    // works from the first frame regardless — the model is never
    // on the cut path.
    function prime() {
      // A failed load may be re-primed on demand (measurement page,
      // manual setEar). A load already in flight or ready is not
      // re-fired.
      // F1: a load stuck in 'loading' past 60 s is a dead load — allow
      // a re-prime (the guard only cleared on 'failed' before, so a
      // silent load failure could never retry).
      if (S.primed && S.sttState !== 'failed' && !(S.sttState === 'loading' && S.primeAt && now() - S.primeAt > 60000)) return;
      S.primed = true;
      S.primeAt = now();
      var w = spawnWorker();
      if (!w) return; // spawnWorker already downgraded
      setState({ sttState: 'loading' });
      try { w.postMessage({ type: 'config', prefer: S.engine || 'moonshine', backend: (cfg.backend || opts.backend || 'auto'), partialMs: (cfg.chunkMs || opts.chunkMs || 500) }); } catch (e) {}
      try { w.postMessage({ type: 'load' }); } catch (e) {}
      // v73: the load watchdog starts the moment work is sent — a
      // worker that never answers (not even progress) is caught
      // after 90 s of silence, never "loading" forever.
      wdArm('load', 'model load');
      log('stt-ear: priming on-device STT (lazy fetch, Cache API — first use only)');
    }

    /* ---- rung 2: hardened Web Speech API -------------------------- */
    // fulllive.md §1.3, measured workarounds: abort() before TTS +
    // a NEW webkitSpeechRecognition instance after TTS onend; or a
    // short speechSynthesis primer + continuous=false + never cut a
    // session (let it end by itself). This rung is TURN-TAKING ONLY:
    // the recognizer hears nothing while she speaks (WebKit #321436),
    // so it only runs while she is NOT speaking. Two consecutive
    // result-less sessions = the iOS deaf regression -> downgrade.
    function webSpeechCtor() {
      try {
        if (typeof root === 'undefined') return null;
        return root.webkitSpeechRecognition || root.SpeechRecognition || null;
      } catch (e) { return null; }
    }
    function startWebSpeech() {
      stopWebSpeech(true);
      var Ctor = webSpeechCtor();
      if (!Ctor) { downgrade('Web Speech API unavailable'); return; }
      if (S.speaking) return; // deaf while she speaks — wait for her to stop
      try {
        var rec = new Ctor();
        rec.lang = 'en-US';
        rec.interimResults = true;
        rec.continuous = false; // never cut a session; let it end by itself
        rec.maxAlternatives = 1;
        var gotResult = false;
        rec.onresult = function (ev) {
          gotResult = true;
          try { var __rd = root.__claudiaRecDiag; if (__rd && __rd.noteResult) __rd.noteResult(); } catch (e) {}
          try {
            var res = ev.results[ev.results.length - 1];
            var alt = res && res[0];
            if (!alt) return;
            if (res.isFinal) {
              S.wsSessions = 0;
              var f = { text: String(alt.transcript || '').trim(), model: 'webspeech', at: now() };
              if (f.text) { S.finals++; try { if (onFinal) onFinal(f); } catch (e) {} emit('final', f); }
            } else {
              var p = { text: String(alt.transcript || '').trim(), fresh: '', model: 'webspeech', at: now() };
              if (p.text) { S.partials++; try { if (onPartial) onPartial(p); } catch (e) {} emit('partial', p); }
            }
          } catch (e) {}
        };
        rec.onerror = function () { try { var __rd = root.__claudiaRecDiag; if (__rd && __rd.noteError) __rd.noteError(); } catch (e) {} /* errors are silent; onend decides */ };
        rec.onend = function () {
          try { var __rd = root.__claudiaRecDiag; if (__rd && __rd.noteEnd) __rd.noteEnd(); } catch (e) {}
          if (S.ear !== 'webspeech' || !S.started) return;
          if (!gotResult) {
            S.wsSessions++;
            if (S.wsSessions >= WS_DEAD_SESSIONS) {
              log('stt-ear: Web Speech deaf (' + S.wsSessions + ' result-less sessions) — downgrading to energy VAD');
              downgrade('Web Speech API deaf (WebKit #321436 regression)');
              return;
            }
          } else { S.wsSessions = 0; }
          // Fresh instance per session (never reuse — §1.3).
          if (!S.speaking) startWebSpeech();
        };
        S.wsRecog = rec;
        try { var __rd = root.__claudiaRecDiag; if (__rd && __rd.noteStart) __rd.noteStart(); } catch (e) {}
        rec.start();
        if (S.wsWatchdog) { try { clearTimeout(S.wsWatchdog); } catch (e) {} }
        S.wsWatchdog = setTimeout(function () {
          // F2: a session that never yields anything and never ends is
          // the silent hang from #321436. Abort it — then WATCH for
          // the onend that should follow: if no onend arrives within
          // 5 s, the abort itself was swallowed, so count the session
          // dead here and step down after 2 dead sessions.
          var abortedRec = S.wsRecog;
          try { if (abortedRec) abortedRec.abort(); } catch (e) {}
          S.wsWatchdog = setTimeout(function () {
            if (S.ear !== 'webspeech' || !S.started) return;
            if (S.wsRecog !== abortedRec) return; // a new session started — the old one did end
            S.wsSessions++;
            log('stt-ear: Web Speech abort swallowed (no onend after abort) — dead session ' + S.wsSessions);
            if (S.wsSessions >= WS_DEAD_SESSIONS) { downgrade('Web Speech API deaf (abort swallowed, no onend)'); return; }
            if (!S.speaking) startWebSpeech();
          }, 5000);
        }, WS_SESSION_WATCHDOG_MS);
        log('stt-ear: Web Speech session started (fresh instance, rung webspeech)');
      } catch (e) {
        downgrade('Web Speech start failed');
      }
    }
    function stopWebSpeech(silent) {
      try { if (S.wsWatchdog) { clearTimeout(S.wsWatchdog); S.wsWatchdog = 0; } } catch (e) {}
      if (!S.wsRecog) return;
      try { S.wsRecog.onend = null; S.wsRecog.onerror = null; S.wsRecog.onresult = null; } catch (e) {}
      try { S.wsRecog.abort(); } catch (e) {}
      S.wsRecog = null;
      if (!silent) log('stt-ear: Web Speech stopped');
    }

    /* ---- fallback chain ------------------------------------------- */
    function downgrade(reason) {
      var idx = FALLBACK_ORDER.indexOf(S.ear);
      if (idx < 0) idx = 0;
      if (idx >= FALLBACK_ORDER.length - 1) {
        // Already on the last rung (v64). There is nowhere lower —
        // and that is by design: v64 behaviour (the button) is the
        // floor. Never silence.
        log('stt-ear: already on v64 rung — no lower rung (' + (reason || '') + ')');
        return;
      }
      var next = FALLBACK_ORDER[idx + 1];
      S.downgrades.push({ from: S.ear, to: next, reason: reason || '', at: now() });
      log('stt-ear: downgrade ' + S.ear + ' -> ' + next + ' — ' + (reason || ''));
      if (S.ear === 'ondevice' && S.worker) {
        try { S.worker.postMessage({ type: 'stop' }); } catch (e) {}
      }
      if (S.ear === 'ondevice') wdDisarm(); // v73: the worker is no longer the ear — its watchdog stands down
      if (S.ear === 'webspeech') stopWebSpeech(true);
      if (S.ear === 'server') stopServerRec();
      S.ear = next;
      setState({ ear: next });
      emit('downgrade', { to: next, reason: reason || '' });
      if (next === 'webspeech') startWebSpeech();
      if (next === 'server') log('stt-ear: server rung — VAD-gated utterances to /listen (Whisper Large v3 Turbo)');
      // 'energy': nothing to start — the worklet tripwire IS the ear.
      // 'v64': nothing to start — the ✋ Cut in button is the ear.
    }
    function setEar(rung) {
      // Manual override, for the measurement page and for Jacob.
      if (FALLBACK_ORDER.indexOf(rung) < 0) return false;
      if (S.ear === 'ondevice' && S.worker) { try { S.worker.postMessage({ type: 'stop' }); } catch (e) {} }
      if (S.ear === 'ondevice') wdDisarm(); // v73: leaving the on-device rung — its watchdog stands down
      if (S.ear === 'webspeech') stopWebSpeech(true);
      if (S.ear === 'server') stopServerRec();
      S.ear = rung;
      setState({ ear: rung });
      if (rung === 'ondevice') prime();
      if (rung === 'webspeech') startWebSpeech();
      if (rung === 'server') log('stt-ear: server rung armed (VAD-gated /listen)');
      return true;
    }

    /* ---- mic capture + worklet tap -------------------------------- */
    /* v72: mic-failure classification + capture session.
       WebKit rejects getUserMedia with InvalidStateError while
       navigator.audioSession is 'playback' ("AudioSession category
       is not compatible with audio capture", MediaDevices.cpp) — and
       the speak paths flip to 'playback' on EVERY utterance, so the
       app poisons its own next mic open on every single open. The
       InvalidStateError Jacob saw is that flip, not the permission.
       Every failure point below gets its OWN code + line — a denied
       mic, a playback session, an ended track, a closed context and
       a suspended context are five different facts and must never
       collapse into one vague failure line. */
    function audioSessionType() {
      try { if (root.navigator && root.navigator.audioSession && typeof root.navigator.audioSession.type === 'string') return root.navigator.audioSession.type; } catch (e) {}
      return '';
    }
    function flipCaptureSession() {
      // Flip to play-and-record FIRST, inside the gesture, and
      // confirm the flip landed — capture needs play-and-record
      // (or auto); 'playback' refuses it outright.
      var before = audioSessionType();
      try { if (typeof root.setSession === 'function') root.setSession('play-and-record'); } catch (e) {}
      try { if (root.navigator && root.navigator.audioSession) root.navigator.audioSession.type = 'play-and-record'; } catch (e) {}
      var after = audioSessionType();
      log('stt-ear: audio session ' + (before || '?') + ' -> ' + (after || '?') + ' before mic open');
      return after;
    }
    function errNamed(name, message) { var e = new Error(message); try { e.name = name; } catch (e2) {} return e; }
    function classifyMicError(e, where) {
      var name = (e && e.name) || '';
      var msg = (e && e.message) || String(e || '');
      var code = 'mic-error', type = 'mic-error';
      // v74.2: the daemon speaks through the MESSAGE, not the name —
      // read it before the generic name rules, or a dead audiomxd
      // shows as a permission denial (wrong) or a speaker-setting
      // line (wrong). Case-insensitive: WebKit capitalises freely.
      var low = String(msg || '').toLowerCase();
      if (name === 'NotAllowedError' && (low.indexOf('avaudiosessioncapturedevice') !== -1 || low.indexOf('audiomxd') !== -1)) { code = 'mic-audiodaemon'; type = 'mic-audiodaemon'; }
      else if (name === 'InvalidStateError' && low.indexOf('failed to start the audio device') !== -1) { code = 'mic-device-start'; type = 'mic-device-start'; }
      else if (name === 'NotAllowedError') { code = 'mic-denied'; type = 'mic-denied'; }
      else if (name === 'NotFoundError') { code = 'mic-not-found'; type = 'mic-not-found'; }
      else if (name === 'NotReadableError') { code = 'mic-busy'; type = 'mic-busy'; }
      else if (name === 'OverconstrainedError') { code = 'mic-constraints'; type = 'mic-constraints'; }
      else if (name === 'InvalidStateError' && where === 'gum') { code = 'mic-session'; type = 'mic-session'; }
      else if (name === 'InvalidStateError' && where === 'source') { code = 'mic-track-ended'; type = 'mic-track-ended'; }
      else if (name === 'InvalidStateError' && where === 'worklet') { code = 'mic-worklet-closed'; type = 'mic-worklet-closed'; }
      else if (where === 'worklet') { code = 'mic-worklet-failed'; type = 'mic-worklet-failed'; }
      else if (name === 'InvalidStateError') { code = 'mic-invalid-state'; type = 'mic-invalid-state'; }
      else if (where === 'ctx-suspended') { code = 'mic-ctx-suspended'; type = 'mic-ctx-suspended'; }
      else if (where === 'no-ctx') { code = 'mic-no-ctx'; type = 'mic-no-ctx'; }
      else if (where === 'no-gum') { code = 'mic-no-gum'; type = 'mic-no-gum'; }
      return { code: code, type: type, name: name, message: msg, where: where || '' };
    }
    function micFailReason(c) {
      // One DISTINCT line per failure point — this is what the ear
      // line on Jacob's phone shows (via onEarState's downgrade).
      if (c.code === 'mic-denied') return 'mic denied — tap Allow: NotAllowedError';
      if (c.code === 'mic-audiodaemon') return 'audio service is down (audiomxd) — the phone would not give up a capture device: NotAllowedError';
      if (c.code === 'mic-device-start') return 'audio service is down (audiomxd) — it would not start the audio device: InvalidStateError';
      if (c.code === 'mic-session') return 'mic blocked by the speaker setting (audio session is playback — capture needs play-and-record): InvalidStateError';
      if (c.code === 'mic-track-ended') return 'shared mic track already ended: InvalidStateError';
      if (c.code === 'mic-worklet-closed') return 'worklet failed — AudioContext closed: InvalidStateError';
      if (c.code === 'mic-worklet-failed') return 'worklet node could not be built: ' + (c.name || 'error');
      if (c.code === 'mic-ctx-suspended') return 'AudioContext stayed suspended — no mic tap';
      if (c.code === 'mic-not-found') return 'no microphone found: NotFoundError';
      if (c.code === 'mic-busy') return 'microphone busy in another app: NotReadableError';
      if (c.code === 'mic-constraints') return 'mic constraints impossible: OverconstrainedError';
      if (c.code === 'mic-no-gum') return 'no getUserMedia';
      if (c.code === 'mic-no-ctx') return 'no AudioContext';
      return 'mic/worklet failed: ' + ((c && c.name) || c.message || 'error');
    }
    function failStart(e, where) {
      S.tearingDown = true; // v73: the owned tracks stop below — their 'ended' events are not a loss
      // F4: a mic/worklet failure lands LOUD — onError + a
      // downgrade record + an event — never a silent v64. v72: the
      // error is classified FIRST, so the line names the real cause.
      var c = classifyMicError(e, where);
      var reason = micFailReason(c);
      log('stt-ear: mic open failed [' + c.code + '] (' + (c.name || c.message) + ') — v64 rung');
      try { if (onError) onError({ type: c.type, code: c.code, error: c.name || c.message, message: c.message, where: c.where }); } catch (e2) {}
      try { S.downgrades.push({ from: S.ear, to: 'v64', reason: reason, at: now() }); } catch (e2) {}
      emit('downgrade', { to: 'v64', reason: reason, code: c.code });
      try { if (S.stream && S.streamOwned) S.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e2) {} }); } catch (e2) {}
      if (S.streamOwned) S.stream = null;
      S.ear = 'v64';
      setState({ ear: 'v64', started: false });
      return getState();
    }
    function micLost(reason) {
      // v73 MIC-RESURRECT: the ONE loss path for the ear. The iOS PWA
      // kill (app-switch / lock) arrives as a track 'ended', a ctx
      // 'interrupted' / 'suspended', or the watchdog's frames-stop —
      // never an error. Record it, say it (onError + event), and mark
      // the ear not-live so nothing downstream claims "Listening".
      // Deliberately NOT a setState() call: setState would run the
      // integrator's onState and repaint the ear line with the rung's
      // "Listening…" line. The coordinator (index.html,
      // #v73-mic-resurrect) owns the loud lines + the re-acquire.
      reason = String(reason || 'background');
      if (S.micLost) return false; // first reason wins; dedupe
      if (S.tearingDown) return false; // v73: stop/retry/fail stops its own tracks — stopping a track fires 'ended' synchronously, and that event is NOT a loss
      try { var __mr = (typeof root !== 'undefined') ? root.__claudiaMicResurrect : null; if (__mr && typeof __mr.state === 'function' && __mr.state().explicitOff) return false; } catch (e) {} // v73: a deliberate stop anywhere (duplex stop() stops the shared stream too) is not a loss
      if (!S.started && !S.wasLive) return false; // never live — nothing lost
      S.micLost = reason; S.micLostAt = now(); S.wasLive = S.wasLive || !!S.started;
      S.started = false;
      log('stt-ear: MIC LOST (' + reason + ') — v73 resurrect will re-acquire');
      try { if (onError) onError({ type: 'mic-lost', code: reason, error: reason, where: 'v73-resurrect' }); } catch (e) {}
      emit('mic-lost', { reason: reason, wasLive: S.wasLive });
      try { if (typeof root !== 'undefined' && root.__claudiaMicResurrect && typeof root.__claudiaMicResurrect.micLost === 'function') root.__claudiaMicResurrect.micLost(reason, true); } catch (e) {}
      return true;
    }
    function attachStream(stream, owned) {
      // The worklet tap on a stream the caller owns. Used by start()
      // for both the duplex-shared stream and a fresh getUserMedia one.
      // `owned` = the ear opened this stream itself (so it may stop
      // it on failure); the duplex-shared stream is NEVER stopped here.
      S.stream = stream;
      S.streamOwned = !!owned;
      // v72: an ENDED shared track throws InvalidStateError out of
      // createMediaStreamSource — name it BEFORE the call, never let
      // it surface as a vague worklet failure.
      try {
        var tr0 = stream && stream.getAudioTracks && stream.getAudioTracks()[0];
        if (tr0 && tr0.readyState === 'ended') return Promise.resolve(failStart(errNamed('InvalidStateError', 'MediaStreamTrack ended'), 'source'));
      } catch (e) {}
      var AC = (typeof root !== 'undefined') ? (root.AudioContext || root.webkitAudioContext) : null;
      var ctx = opts.audioCtx || (AC ? new AC() : null);
      S.ctxOwned = !opts.audioCtx;
      if (!ctx) return Promise.resolve(failStart(new Error('no AudioContext'), 'no-ctx'));
      if (ctx.state === 'closed') return Promise.resolve(failStart(errNamed('InvalidStateError', 'AudioContext closed'), 'worklet'));
      S.audioCtx = ctx;
      // v72: a context born outside a gesture starts suspended — and
      // a suspended context never delivers a frame. Resume it here
      // (the retry path runs inside a tap) and fail LOUD with its
      // own line if it never runs.
      var resumed = Promise.resolve(null);
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        resumed = Promise.race([
          Promise.resolve().then(function () { return ctx.resume(); }),
          new Promise(function (res) { setTimeout(function () { res('timeout'); }, 500); })
        ]);
      }
      return resumed.then(function () {
        if (ctx.state === 'suspended') return failStart(new Error('AudioContext suspended'), 'ctx-suspended');
        if (ctx.state === 'closed') return failStart(errNamed('InvalidStateError', 'AudioContext closed'), 'worklet');
        var addModule = ctx.audioWorklet && ctx.audioWorklet.addModule
          ? ctx.audioWorklet.addModule(opts.workletUrl || WORKLET_URL)
          : Promise.reject(new Error('AudioWorklet unavailable'));
        return addModule.then(function () {
          var src, node;
          try { src = ctx.createMediaStreamSource(stream); }
          catch (e) { return failStart(e, 'source'); }
          try {
            /* v72: AudioWorkletNode is a GLOBAL constructor —
               new AudioWorkletNode(ctx, name, opts). ctx.AudioWorkletNode
               is undefined in real browsers (v71 used the ctx form,
               which would have thrown TypeError the moment the mic
               opened — it never surfaced because the session error
               hit first). Resolve the global, fall back to the ctx
               property only if a host provides it. */
            var AWN = (typeof root !== 'undefined' && root.AudioWorkletNode) || ctx.AudioWorkletNode || null;
            if (!AWN) throw new Error('AudioWorkletNode unavailable');
            node = new AWN(ctx, 'stt-ear-tap', {
              processorOptions: { inputRate: ctx.sampleRate || 48000 },
              numberOfInputs: 1, numberOfOutputs: 0,
            });
          } catch (e) { return failStart(e, 'worklet'); }
          node.port.onmessage = function (ev) {
            if (ev && ev.data && ev.data.type === 'frame') feed(ev.data);
          };
          src.connect(node);
          S.workletNode = node;
          S.started = true;
          setState({ started: true });
          S.wasLive = true; S.micLost = null; // v73: a live tap clears any earlier loss
          S.tearingDown = false; // v73: the tap is live — later 'ended' events are real again
          try {
            // v73: the track ends SILENTLY on iOS PWA app-switch/lock
            // — addEventListener, never onended (micdiag overwrites
            // the onended property with its own stamp).
            var __tr = stream && stream.getAudioTracks && stream.getAudioTracks()[0];
            if (__tr && typeof __tr.addEventListener === 'function') __tr.addEventListener('ended', function () { micLost('track-ended'); });
          } catch (e) {}
          try {
            // v73: the context is interrupted/suspended by the same
            // kill. Only while the tap is live — a suspended context
            // at open is failStart's mic-ctx-suspended, not a loss.
            if (ctx && typeof ctx.addEventListener === 'function') ctx.addEventListener('statechange', function () {
              try { if (S.started && (ctx.state === 'interrupted' || ctx.state === 'suspended')) micLost(ctx.state === 'interrupted' ? 'ctx-interrupted' : 'ctx-suspended'); } catch (e2) {}
            });
          } catch (e) {}
          log('stt-ear: mic tap live (worklet 16 kHz, echoCancellation on)');
          startMicWatchdog(); // F5: timer samples the track directly
          prime(); // lazy model load on first live use
          return getState();
        }).catch(function (e) { return failStart(e, 'worklet'); });
      });
    }
    function waitDuplexSettled() {
      // v72: NEVER open a second capture while the duplex engine is
      // mid-open. iOS allows one capture at a time; a second gUM
      // while the first is arming mutes/kills the first track
      // (WebKit #179363). Poll until duplex is live, degraded or
      // off — max 3 s — then proceed.
      return new Promise(function (resolve) {
        var t0 = Date.now();
        (function poll() {
          var settled = true;
          try {
            var d = root.__claudiaFullDuplex;
            if (d) {
              if (typeof d.isLive === 'function' && d.isLive()) return resolve();
              if (typeof d.micStream === 'function' && d.micStream()) return resolve();
              if (typeof d.state === 'function') {
                var st = d.state();
                if (st === 'listening' && !(d.isLive && d.isLive())) settled = false; // arming
              }
            }
          } catch (e) {}
          if (settled || Date.now() - t0 >= 3000) return resolve();
          setTimeout(poll, 100);
        })();
      });
    }
    function openOwnMic(nav, attempt) {
      // v72: flip the session FIRST (speak paths leave it on
      // 'playback'), then open. An InvalidStateError here IS the
      // session — flip it back and try once more, in-gesture.
      flipCaptureSession();
      return nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        .then(function (s) { return attachStream(s, true); })
        .catch(function (e) {
          if (e && e.name === 'InvalidStateError' && attempt === 0) {
            log('stt-ear: gUM InvalidStateError — session flip retry');
            return openOwnMic(nav, 1);
          }
          return failStart(e, 'gum');
        });
    }
    function start() {
      S.explicitOff = false; // v73: a start is a deliberate on
      S.tearingDown = false; // v73: a fresh open — 'ended' events are real again
      if (S.started) return Promise.resolve(getState());
      var nav = (typeof root !== 'undefined' && root.navigator) ? root.navigator : null;
      if (!nav || !nav.mediaDevices || !nav.mediaDevices.getUserMedia) {
        // No mic at all: skip straight to the floor. Never silence —
        // the button still works, and the state says so plainly.
        try { if (onError) onError({ type: 'mic-denied', code: 'mic-no-gum', error: 'no getUserMedia' }); } catch (e) {}
        try { S.downgrades.push({ from: S.ear, to: 'v64', reason: 'no getUserMedia', at: now() }); } catch (e) {}
        emit('downgrade', { to: 'v64', reason: 'no getUserMedia', code: 'mic-no-gum' });
        S.ear = 'v64';
        setState({ ear: 'v64', started: false });
        log('stt-ear: no getUserMedia — v64 rung (button only)');
        return Promise.resolve(getState());
      }
      // v72: wait for duplex to settle, then reuse its ONE mic
      // stream (the normal case); open our own ONLY when duplex
      // has none — never a second getUserMedia while duplex arms.
      return waitDuplexSettled().then(function () {
        var duplexStream = null;
        try {
          var d = root.__claudiaFullDuplex;
          if (d && typeof d.micStream === 'function') duplexStream = d.micStream();
        } catch (e) {}
        if (duplexStream) {
          try { return attachStream(duplexStream, false); }
          catch (e) { return Promise.resolve(failStart(e, 'source')); }
        }
        return openOwnMic(nav, 0);
      });
    }
    function teardownMic() {
      S.tearingDown = true; // v73: the owned tracks stop below — their 'ended' events are not a loss
      // v72: tear down ONLY what the ear owns, so a retry starts
      // from a clean slate. The duplex-shared stream is NEVER
      // stopped here — duplex owns it. The old AudioContext is
      // closed, never reused: a wedged context stays wedged.
      try { if (S.micWatchdog) { clearInterval(S.micWatchdog); S.micWatchdog = 0; } } catch (e) {}
      try { if (S.wsWatchdog) { clearTimeout(S.wsWatchdog); S.wsWatchdog = 0; } } catch (e) {}
      try { if (S.workletNode) { S.workletNode.disconnect(); } } catch (e) {} S.workletNode = null;
      try {
        if (S.audioCtx && S.ctxOwned && typeof S.audioCtx.close === 'function') {
          var p = S.audioCtx.close(); if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      } catch (e) {}
      S.audioCtx = null;
      try {
        if (S.stream && S.streamOwned) S.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      } catch (e) {}
      if (S.streamOwned) S.stream = null;
      S.streamOwned = false;
      S.started = false;
      S.micTrackState = 'unknown';
      S.lastFrameAt = 0;
    }
    function retryFromGesture() {
      S.micLost = null; S.explicitOff = false; // v73: a retry is a deliberate on — clear any earlier loss
      // v72: THE gesture retry path. A tap (Try again / the mic)
      // tears the wedged context down, climbs back to the ondevice
      // rung, and re-runs start() with a FRESH AudioContext — never
      // reuse a wedged one, never silently stay on v64.
      teardownMic();
      if (S.ear === 'v64') S.ear = 'ondevice';
      S.sttState = 'idle';
      setState({ ear: S.ear, started: false });
      log('stt-ear: gesture retry — fresh context, back to ondevice');
      return start();
    }
    function stop() {
      // v73: a deliberate stop is an explicit off — never auto
      // re-acquire after it. Tell the coordinator, and clear the
      // loss memory (there is no loss — the user stopped it).
      S.explicitOff = true; S.wasLive = false; S.micLost = null;
      S.tearingDown = true; // v73: the tracks stop below — their 'ended' events are not a loss
      try { if (typeof root !== 'undefined' && root.__claudiaMicResurrect && typeof root.__claudiaMicResurrect.noteExplicitOff === 'function') root.__claudiaMicResurrect.noteExplicitOff(); } catch (e) {}
      emit('stopped', {});
      try { if (S.wsWatchdog) { clearTimeout(S.wsWatchdog); S.wsWatchdog = 0; } } catch (e) {}
      try { if (S.micWatchdog) { clearInterval(S.micWatchdog); S.micWatchdog = 0; } } catch (e) {}
      stopServerRec();
      S.serverPcm = []; S.serverSpeaking = false;
      stopWebSpeech(true);
      terminateWorker(); // v73: terminate + bump the epoch — late messages from the dead worker die
      if (S.workletNode) { try { S.workletNode.disconnect(); } catch (e) {} S.workletNode = null; }
      if (S.stream && S.streamOwned) {
        try { S.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
      }
      if (S.streamOwned) S.stream = null;
      S.streamOwned = false;
      S.started = false;
      S.above = 0;
      setState({ started: false });
      log('stt-ear: stopped');
    }

    /* ---- rung 3: server STT (/listen) + mic watchdog ------------- */
    function startMicWatchdog() {
      // F5: the track is sampled on a TIMER, not inside feed() — when
      // the source stops, feed() stops too and nothing would ever fire.
      try { if (S.micWatchdog) { clearInterval(S.micWatchdog); S.micWatchdog = 0; } } catch (e) {}
      try {
        S.micWatchdog = setInterval(function () {
          try {
            if (!S.started) return;
            var tr = S.stream && S.stream.getAudioTracks && S.stream.getAudioTracks()[0];
            if (tr) {
              var st = tr.readyState === 'ended' ? 'ended' : (tr.muted ? 'muted' : 'live');
              if (st !== S.micTrackState) { S.micTrackState = st; setState({ micTrackState: st }); }
              if (st !== 'live') {
                log('stt-ear: mic track ' + st + ' — the mic got stuck until the app is fully closed (WebKit #331737)');
                try { if (onError) onError({ type: 'mic-track-' + st }); } catch (e) {}
                emit('mic-track', { state: st });
                micLost(st === 'ended' ? 'track-ended' : 'track-muted'); // v73: the watchdog's verdict IS a loss
              }
            }
            if (S.lastFrameAt && now() - S.lastFrameAt > 2000) {
              log('stt-ear: MIC STOPPED — no worklet frames for 2 s while the mic is open (WebKit #331737) — close the app fully and reopen it');
              try { if (onError) onError({ type: 'mic-stopped' }); } catch (e) {}
              emit('mic-stopped', { at: now() });
              micLost('frames-stopped'); // v73: no frames for 2 s IS a loss
              S.lastFrameAt = 0; // say it once per stall, not every second
            }
          } catch (e) {}
        }, 1000);
        if (S.micWatchdog && S.micWatchdog.unref) { try { S.micWatchdog.unref(); } catch (e) {} }
      } catch (e) {}
    }
    function pcmToWav(chunks) {
      // 16 kHz mono 16-bit PCM WAV — what /listen accepts as base64.
      var total = 0;
      for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
      var bytes = new Uint8Array(44 + total * 2);
      var dv = new DataView(bytes.buffer);
      function wstr(off, s) { for (var k = 0; k < s.length; k++) bytes[off + k] = s.charCodeAt(k); }
      wstr(0, 'RIFF'); dv.setUint32(4, 36 + total * 2, true); wstr(8, 'WAVE');
      wstr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
      dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true);
      dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
      wstr(36, 'data'); dv.setUint32(40, total * 2, true);
      var o = 44;
      for (var c = 0; c < chunks.length; c++) {
        var ch = chunks[c];
        for (var j = 0; j < ch.length; j++) {
          var v = Math.max(-1, Math.min(1, ch[j]));
          dv.setInt16(o, v < 0 ? v * 32768 : v * 32767, true);
          o += 2;
        }
      }
      return bytes;
    }
    function base64Encode(bytes) {
      // No btoa dependency (worker/vm-safe).
      var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      var out = '', i = 0;
      while (i < bytes.length) {
        var b0 = bytes[i++], b1 = (i < bytes.length) ? bytes[i++] : NaN, b2 = (i < bytes.length) ? bytes[i++] : NaN;
        var n = (b0 << 16) | ((isNaN(b1) ? 0 : b1) << 8) | (isNaN(b2) ? 0 : b2);
        out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + (isNaN(b1) ? '=' : chars[(n >> 6) & 63]) + (isNaN(b2) ? '=' : chars[n & 63]);
      }
      return out;
    }
    function noteServerUtterance(bytes) {
      // Public seam (verifier D21): POST audio bytes to /listen and
      // route the words to onFinal. Returns a promise of the text.
      var b64 = '';
      try { b64 = base64Encode(bytes); } catch (e) {}
      if (!b64) return Promise.resolve('');
      var fetchFn = null;
      try { fetchFn = (typeof root !== 'undefined' && typeof root.fetch === 'function') ? root.fetch : (typeof fetch === 'function' ? fetch : null); } catch (e) {}
      if (!fetchFn) return Promise.resolve('');
      S.serverListens++;
      return fetchFn(S.listenUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64 }) })
        .then(function (res) {
          if (res && res.status === 429) {
            log('stt-ear: server /listen cap reached (10/day) — downgrading to energy VAD');
            downgrade('server ear daily cap reached');
            return null;
          }
          if (res && typeof res.json === 'function') return res.json();
          if (res && typeof res.text === 'string') return { text: res.text };
          return null;
        })
        .then(function (data) {
          var text = '';
          if (data) {
            if (typeof data.text === 'string') text = data.text.trim();
            else if (typeof data === 'string') text = data.trim();
          }
          if (text) {
            S.finals++;
            var f = { text: text, model: 'server-listen', at: now() };
            try { if (onFinal) onFinal(f); } catch (e) {}
            emit('final', f);
          }
          return text;
        })
        .catch(function (e) {
          log('stt-ear: server /listen failed (' + ((e && e.message) || e) + ') — downgrading to energy VAD');
          downgrade('server ear failed');
          return '';
        });
    }
    function sendServerUtterance() {
      // VAD-gated utterance complete: encode the buffered PCM as WAV
      // and send it to /listen. Too short (<400 ms) = a click, not a
      // word — drop it quietly (log only, no downgrade).
      var samples = 0;
      for (var i = 0; i < S.serverPcm.length; i++) samples += S.serverPcm[i].length;
      var pcm = S.serverPcm; S.serverPcm = [];
      if (samples < 6400) { log('stt-ear: server utterance too short (' + samples + ' samples) — dropped'); return; }
      var wav = null;
      try { wav = pcmToWav(pcm); } catch (e) {}
      if (!wav) return;
      noteServerUtterance(wav);
    }
    function stopServerRec() { S.serverPcm = []; S.serverSpeaking = false; S.serverSpeechEndAt = 0; }
    function applyConfig(c) {
      // v71: switch engine/backend/chunkMs/vadFloor/listenUrl without
      // a rebuild. An engine change re-primes the worker.
      try {
        c = c || {};
        var engineChanged = false;
        if (typeof c.vadFloor === 'number') S.vadFloor = c.vadFloor;
        if (typeof c.listenUrl === 'string' && c.listenUrl) S.listenUrl = c.listenUrl;
        if (typeof c.engine === 'string' && c.engine && c.engine !== S.engine) { S.engine = c.engine; engineChanged = true; }
        if (engineChanged && S.started) {
          S.primed = false; S.sttState = 'idle';
          if (S.worker) { try { S.worker.postMessage({ type: 'stop' }); } catch (e) {} }
          prime();
        } else if (S.worker) {
          try { S.worker.postMessage({ type: 'config', prefer: c.engine || S.engine || 'moonshine', backend: c.backend || 'auto', partialMs: c.chunkMs || 500 }); } catch (e) {}
        }
        setState({ vadFloor: S.vadFloor });
      } catch (e) {}
    }

    /* ---- integrator inputs ---------------------------------------- */
    function setHerLevel(v) { S.herLevel = clamp01(v); } // from window.__claudiaVoiceLevel
    function setSpeaking(b) {
      var was = S.speaking;
      S.speaking = !!b;
      if (S.ear !== 'webspeech') return;
      if (S.speaking && was !== S.speaking) {
        // She starts: abort the recognizer BEFORE her voice — the
        // §1.3 hardened pattern. She is deaf to it anyway.
        stopWebSpeech(true);
      } else if (!S.speaking && was !== S.speaking) {
        // She stops: a FRESH instance, per §1.3.
        startWebSpeech();
      }
    }
    // G6: her level comes from the duplex her-gain tap (per-rAF-frame,
    // the single source of truth). __claudiaVoiceLevel is per-PCM-chunk
    // face-level only — the fallback, never the source.
    function syncHerLevel() {
      try {
        var d = (typeof root !== 'undefined') ? root.__claudiaFullDuplex : null;
        if (d && typeof d.herLevel === 'function') { S.herLevel = clamp01(d.herLevel()); return S.herLevel; }
      } catch (e) {}
      try {
        if (typeof root !== 'undefined' && typeof root.__claudiaVoiceLevel === 'number') {
          S.herLevel = clamp01(root.__claudiaVoiceLevel);
        }
      } catch (e) {}
      return S.herLevel;
    }

    return {
      start: start,
      stop: stop,
      retryFromGesture: retryFromGesture, // v72: gesture retry — fresh context, back to ondevice
      micLost: micLost, // v73: the one loss path (track ended / ctx interrupted / watchdog)
      prime: prime,
      attachStream: attachStream,
      applyConfig: applyConfig,
      noteServerUtterance: noteServerUtterance,
      feed: feed,               // worklet frames land here (also the harness entry)
      flushSilence: flushSilence,
      setHerLevel: setHerLevel,
      syncHerLevel: syncHerLevel,
      setSpeaking: setSpeaking,
      noteSileroSpeechStart: noteSileroSpeechStart,
      downgrade: downgrade,
      setEar: setEar,
      getState: getState,
      FALLBACK_ORDER: FALLBACK_ORDER.slice(),
      SAMPLE_RATE: SAMPLE_RATE,
      FRAME_SAMPLES: FRAME_SAMPLES,
      WATCHDOG_LOAD_MS: wdLoadMs,   // v73: effective load silence limit (default 90,000 ms)
      WATCHDOG_INFER_MS: wdInferMs, // v73: effective infer silence limit (default 20,000 ms)
      // Test-only introspection (harness). Not part of the live API.
      _test: {
        echoFloor: echoFloor,
        fireCut: fireCut,
        onWorkerMessage: onWorkerMessage,
        sendServerUtterance: noteServerUtterance,
        get S() { return S; },
      },
    };
  }

  return { create: create };
});
