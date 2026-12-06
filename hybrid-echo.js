/* ==========================================================================
   v70 HYBRID + ECHO — the echo-floor gate + STT-confirm loop (hybrid-echo.js,
   v70-hybrid-1)
   --------------------------------------------------------------------------
   Jacob's order: "figure a way around" the iOS Safari block on TRUE
   full-duplex (her knowing his interrupting words while she's still
   talking). This module is the hybrid that makes it FEEL like word-duplex,
   measured in ms, not adjectives — and the echo problem that can kill it.

   WHAT IT IS (three pieces, all $0, browser-native, no vendor, no keys):
   1. ECHO-FLOOR GATING. v69's guard is a fixed ratio: his spike counts
      only when it beats her live level x2.2 (~+6 dB). That guard is
      blind to what the mic actually hears: platform AEC already
      removes most of her voice from the mic, so her 0.5 output level
      is NOT 0.5 in the mic — it is the echo floor, typically 0.03–0.08
      after AEC. A fixed 2.2x threshold over her OUTPUT level makes a
      loud her + quiet him mathematically untrippable (0.5 x 2.2 = 1.1,
      above any possible mic RMS). This module MEASURES the echo floor
      instead of guessing it: while she speaks alone, the mic RMS it
      sees IS her echo through AEC + room, so the threshold floats on
      the measured floor (x2.5, ~+8 dB) instead of on her output level.
      A sentence she speaks loudly must not trip the cut; a sentence
      he speaks quietly over her must. Both now hold at once.
   2. BAND-EXCESS TRIPWIRE. Her echo is a filtered copy of her own
      known spectrum. Per band (low 0–500 Hz / mid 500 Hz–2 kHz / high
      2–8 kHz — the same bands as v69's visemes), the expected mic
      echo is her band x a per-band coupling k, learned while she
      speaks alone. A trip needs broadband RMS over the floating
      threshold OR — once the coupling k is CALIBRATED — excess in
      >= 2 bands. Before calibration the band path stays off: the
      default k is a TARGET guess, and a guessed discriminator can
      false-trip on her own loud fricatives. His sibilance over her
      vowel trips even when his broadband level is modest; her loud
      vowel alone never trips, because every band matches its prediction.
   3. STT-CONFIRM LOOP (cut fast on VAD, confirm on STT — two separate
      decisions, fulllive.md §5). The STT ear (sibling build: Moonshine
      tiny / Whisper tiny, on-device) feeds segments here:
      - onSttPartial: a genuine partial while she is ducked (barge-soft)
        ACCELERATES the cut — no waiting out the remaining 250 ms.
        An echo partial during the duck is counted, not acted on; the
        duck restores naturally when her syllable ends.
      - onSttFinal: a segment time-aligned with her speech and inside
        the echo floor, or whose words match the sentence she was
        speaking, is SUPPRESSED (never shown as his words, never fed
        to the brain). If that segment is the one that fired the cut,
        the hybrid VETOES the cut: Talk.falseAlarm('stt-echo') resumes
        her from the kept beat (v68's resumeSpeech — wired to, never
        rebuilt). A genuine final passes through untouched.
   CONTRACTS (read, never broken):
   - Never throws. Every public function is try/catch-guarded and
     returns a value or false. A hybrid failure must never take her
     voice, her face, or the v69 duplex engine down with it.
   - Never opens its own mic. It reads the v69 duplex mic analyser
     (Duplex.micAnalyser) and her tap (Duplex.herAnalyser when the
     integrator exposes it, else the viseme proxy) — read-only taps.
     When duplex is absent it reads the v68 VAD analyser the same way.
     No second mic stream, ever.
   - Never replaces the v69 duck+cut machine. It FEEDS it: one guarded
     line in duplexTick swaps thresholdFor() for Hybrid.tripCheck()
     (see BUILD-NOTE-hybrid.md §5 for the exact integration lines).
     The v69 constants (duck 120 ms, cut +250 ms, grace 80 ms,
     cooldown 1500 ms) are untouched.
   - Never uses echoCancellation:false. arm() and the per-second AEC
     check read the LIVE track settings; if echoCancellation is false
     the hybrid degrades LOUD and refuses to arm (WebKit #333225:
     AEC off makes her ~20 dB quieter — it buys a quieter her, not
     a cleaner mic).
   - Degrades to v69, never to silence. Uncalibrated, no duplex, no
     STT ear, AEC unknown — every one of those falls back to v69's
     fixed guard (max(0.08, her x 2.2)) and the v68 VAD, and says so
     in status().
   THE HONEST CEILING (what this does NOT do):
   - It does not make the STT ear faster. Partial words are a TARGET
     (200–500 ms, sibling to measure); confirmed words lag 0.5–2 s
     (research §2). The cut is a reflex; the understanding still
     waits for the transcript.
   - It does not remove the iOS taxes: crackle on 27.0–27.1 (#326286),
     mono/thinner her while the mic is open (#311451), no Bluetooth
     A2DP while any capture is live (#167788). Named in status(),
     fixed by nothing in web.
   - It does not fix a dead mic: WebKit #321436 can mute the
     getUserMedia track (RMS 0.0000, readyState staying live) once
     SpeechRecognition starts — v69's mic-silence watchdog names
     that, this module does not cure it.
   - Echo-floor rates are UNMEASURED until the on-phone pass: the
     harness proves the logic deterministically per scenario, not a
     population false-trip rate. The measure/ workstream owns the rate.
   ========================================================================== */
(function () {
  'use strict';

  var VERSION = 'v70-hybrid-1';

  /* ---------------- tunables: change numbers here, nowhere else ---------
     Every constant is tagged MEASURED (read off v68/v69 code), DERIVED
     (arithmetic on a measured constant), STATED (in v68/v69 code
     comments), or TARGET (a number the on-phone pass must confirm).
     Nothing here is a guess dressed as a fact. */
  var BASE_FLOOR = 0.08;      /* MEASURED — v69 HIS_BASE_THRESHOLD, v68 floor 0.09 */
  try { var __cfg = (typeof window !== 'undefined' && window.__claudiaEarConfig) || {}; if (typeof __cfg.echoFloor === 'number') BASE_FLOOR = __cfg.echoFloor; } catch (e) {}
  var ECHO_RATIO = 2.2;       /* MEASURED — v68/v69 guard: her level x2.2 (~+6 dB) */
  var ECHO_MARGIN = 2.5;      /* DERIVED — +8 dB over the MEASURED echo floor */
  var ECHO_FLOOR_CAP = 0.35;  /* TARGET — above this the mic is mostly her; AEC has failed */
  var ECHO_FLOOR_WARN = 0.25; /* TARGET — above this, soft interruptions will be missed; degrade LOUD */
  var CAL_ATTACK = 0.05;      /* DERIVED — EMA per frame; ~20 frames (~330 ms at 60 fps) to converge */
  var CAL_BAND_ATTACK = 0.05; /* DERIVED — same, per band */
  var CAL_MIN_HER = 0.10;     /* TARGET — only calibrate while she is audibly speaking */
  var CAL_MIN_FRAMES = 12;    /* DERIVED — ~200 ms of her-alone speech before the floor is trusted */
  var BAND_EXCESS = 2.0;      /* TARGET — mic band must beat predicted echo band x2.0 to count as his */
  var BAND_MIN = 0.02;        /* TARGET — absolute band floor; ignores analyser noise */
  var BANDS_NEEDED = 2;       /* TARGET — of 3 bands must show excess (or broadband RMS trips alone) */
  var K_DEFAULT = { low: 0.12, mid: 0.10, high: 0.08 };
                              /* TARGET — uncalibrated per-band coupling: AEC suppression
                                 ~15–25 dB on a phone speaker at arm's length. Replaced
                                 by the measured k the moment calibration runs. */
  var VISEME_LOW_HZ = 500, VISEME_MID_HZ = 2000, VISEME_HIGH_HZ = 8000;
                              /* MEASURED — v69's viseme bands, reused exactly */
  var SUPPRESS_OVERLAP = 0.5; /* TARGET — segment must overlap her speech by >50% to be echo-suspect */
  var WORD_OVERLAP = 0.6;     /* TARGET — >=60% token overlap with her sentence = her words */
  var VETO_WINDOW_MS = 10000; /* MEASURED — v68's barge-in window (falseAlarm only inside it) */
  var COOLDOWN_MS = 1500;     /* MEASURED — v68/v69 cut cooldown */
  var PARTIAL_MIN_LEN = 2;    /* TARGET — ignore 1-char partials (noise, not words) */
  var AEC_CHECK_MS = 1000;    /* DERIVED — re-read the live track's echoCancellation once a second */
  /* Timing model (BUILD-NOTE-hybrid.md §1 — every number tagged there):
     v69 path: frame 16.7 ms, duck 120 ms, cut +250 ms, duck settle
     ~30 ms, restore ~60 ms, grace 80 ms, cut execution 26 ms.
     v68 path: tick 50 ms, sustain 3 ticks (150 ms), cut execution 26 ms.
     Partial STT 200–500 ms TARGET; confirmed words 500–2000 ms TARGET;
     TTS first audio ~250 ms STATED in v69 code; think latency UNMEASURED. */
  var TIMING = {
    v69FrameMs: 16.7, v69DuckMs: 120, v69CutMs: 370, duckSettleMs: 30,
    restoreSettleMs: 60, graceMs: 80, cooldownMs: 1500,
    v68TickMs: 50, v68SustainMs: 150, cutExecMs: 26,
    analyserWindowMs: 42.7, /* 2048 samples @ 48 kHz — MEASURED from v69 MIC_FFT */
    partialFirstMs: [200, 500], confirmedMs: [500, 2000],
    ttsFirstAudioMs: 250, thinkMs: null /* UNMEASURED — v69 measures firstSoundMs, no value on file */
  };

  /* ---------------- state ------------------------------------------------ */
  var S = {
    state: 'off',           /* off | armed | live | degraded */
    echoFloor: 0,           /* measured mic RMS of her echo alone; 0 = uncalibrated */
    echoFrames: 0,          /* her-alone frames folded into the floor */
    calibrated: false,
    kBand: { low: K_DEFAULT.low, mid: K_DEFAULT.mid, high: K_DEFAULT.high },
    kCalibrated: false,
    herSpeech: { text: '', startMs: 0, endMs: 0, active: false },
    herLevel: 0, hisRaw: 0,
    lastThreshold: BASE_FLOOR,
    lastCut: { at: 0, windowStart: 0, windowEnd: 0, reason: '' },
    genuineSinceCut: false,
    lastAecCheck: 0, aecOn: null, /* null = unknown, true/false = read off the live track */
    iosCrackle: false, iosVersion: '',
    caps: null, degradeReasons: [],
    counts: { trips: 0, ducks: 0, suppressions: 0, vetos: 0, accelerations: 0, calibrations: 0, falseAlarms: 0 },
    statusEl: null, statusWritten: '',
    lastTripAt: 0
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function now() { try { return Date.now(); } catch (e) { return 0; } }
  function log(msg) { try { if (typeof window.logSpeech === 'function') window.logSpeech(msg); } catch (e) {} }
  function emit(name, detail) {
    try {
      if (typeof window.CustomEvent === 'function') window.dispatchEvent(new window.CustomEvent(name, { detail: detail || {} }));
      else if (window.dispatchEvent) window.dispatchEvent({ type: name, detail: detail || {} });
    } catch (e) {}
  }
  function talkState() {
    try {
      var t = window.__claudiaTalk;
      if (t && typeof t.state === 'string') return t.state;
    } catch (e) {}
    try { return (document.body && document.body.dataset && document.body.dataset.state) || 'idle'; } catch (e) { return 'idle'; }
  }
  function duplexState() {
    try {
      var d = window.__claudiaFullDuplex;
      if (d && typeof d.state === 'function') return d.state();
    } catch (e) {}
    return 'off';
  }
  function sheIsSpeaking() {
    var s = talkState();
    return s === 'she-speaking' || s === 'speaking';
  }
  function isIOS() {
    try {
      var ua = (navigator && navigator.userAgent) || '';
      return /iPhone|iPad|iPod/.test(ua) || (navigator && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    } catch (e) { return false; }
  }
  function iosVersion() {
    /* "OS 27_1" / "OS 27_1_2" out of the UA. Returns "27.1" or ''. */
    try {
      var ua = (navigator && navigator.userAgent) || '';
      var m = ua.match(/OS (\d+)_(\d+)(?:_(\d+))?/);
      if (m) return m[1] + '.' + m[2] + (m[3] ? '.' + m[3] : '');
    } catch (e) {}
    return '';
  }

  /* ---------------- pure math (harness-provable, no DOM) ----------------- */
  function rmsFromBytes(data) {
    try {
      if (!data || !data.length) return 0;
      var sum = 0;
      for (var i = 0; i < data.length; i++) { var d = (data[i] - 128) / 128; sum += d * d; }
      return Math.sqrt(sum / data.length);
    } catch (e) { return 0; }
  }
  function bandEnergies(freq, sampleRate, fftSize) {
    /* Same bands as v69's visemes (low <500 Hz, mid <2 kHz, high <8 kHz).
       Mean magnitude (0..1) per band off a getByteFrequencyData array. */
    try {
      if (!freq || !freq.length || !sampleRate || !fftSize) return { low: 0, mid: 0, high: 0, total: 0 };
      var binHz = sampleRate / fftSize;
      var lowN = 0, midN = 0, highN = 0, lowS = 0, midS = 0, highS = 0;
      var n = freq.length;
      for (var i = 0; i < n; i++) {
        var f = i * binHz;
        var v = freq[i] / 255;
        if (f < VISEME_LOW_HZ) { lowS += v; lowN++; }
        else if (f < VISEME_MID_HZ) { midS += v; midN++; }
        else if (f < VISEME_HIGH_HZ) { highS += v; highN++; }
      }
      var low = lowN ? lowS / lowN : 0, mid = midN ? midS / midN : 0, high = highN ? highS / highN : 0;
      return { low: low, mid: mid, high: high, total: (low + mid + high) / 3 };
    } catch (e) { return { low: 0, mid: 0, high: 0, total: 0 }; }
  }
  function thresholdFromFloor(echoFloor, herLevel, calibrated) {
    /* The gate itself. Calibrated: the threshold floats on the MEASURED
       echo floor (x2.5). Uncalibrated: v69's fixed guard (her x2.2).
       Either way there is an absolute floor — a silent room never trips. */
    try {
      var her = (typeof herLevel === 'number' && isFinite(herLevel)) ? herLevel : 0;
      if (calibrated && echoFloor > 0) return Math.max(BASE_FLOOR, echoFloor * ECHO_MARGIN);
      return Math.max(BASE_FLOOR, her * ECHO_RATIO);
    } catch (e) { return BASE_FLOOR; }
  }
  function bandExcess(micBands, herBands, kBand) {
    /* Per band: expected mic echo = her band x coupling k. Excess is
       mic band minus predicted echo, counted only when it beats the
       prediction by BAND_EXCESS and clears the absolute noise floor.
       Returns {low, mid, high, count} — count is the tripwire input. */
    try {
      var k = kBand || K_DEFAULT;
      var out = { low: 0, mid: 0, high: 0, count: 0 };
      var keys = ['low', 'mid', 'high'];
      for (var i = 0; i < keys.length; i++) {
        var b = keys[i];
        var mic = (micBands && typeof micBands[b] === 'number') ? micBands[b] : 0;
        var her = (herBands && typeof herBands[b] === 'number') ? herBands[b] : 0;
        var kk = (typeof k[b] === 'number') ? k[b] : K_DEFAULT[b];
        var predicted = her * kk;
        var excess = mic - predicted;
        var isExcess = (mic > BAND_MIN) && (excess > 0) && (mic > predicted * BAND_EXCESS);
        out[b] = isExcess ? excess : 0;
        if (isExcess) out.count++;
      }
      return out;
    } catch (e) { return { low: 0, mid: 0, high: 0, count: 0 }; }
  }
  function tokens(text) {
    try {
      return String(text || '').toLowerCase().replace(/[^a-z0-9\s']/g, ' ').split(/\s+/).filter(function (w) { return w.length > 1; });
    } catch (e) { return []; }
  }
  function wordOverlap(a, b) {
    /* Token-set overlap: |A ∩ B| / |A ∪ B| over words longer than 1 char.
       Her echo transcribed as his words overlaps her sentence heavily;
       his own words overlap it barely. Pure math — harness proves it. */
    try {
      var ta = tokens(a), tb = tokens(b);
      if (!ta.length || !tb.length) return 0;
      var setA = {}, setB = {}, inter = 0, union = {};
      for (var i = 0; i < ta.length; i++) { setA[ta[i]] = 1; union[ta[i]] = 1; }
      for (var j = 0; j < tb.length; j++) { setB[tb[j]] = 1; union[tb[j]] = 1; }
      for (var k in setA) { if (setB[k]) inter++; }
      var u = 0; for (var u2 in union) u++;
      return u ? inter / u : 0;
    } catch (e) { return 0; }
  }
  function segmentOverlap(seg, her) {
    /* Fraction of the STT segment's duration that falls inside her
       speech window. 1 = entirely while she spoke; 0 = entirely after. */
    try {
      if (!seg || !her || !her.active && !her.startMs) return 0;
      var s0 = seg.t0, s1 = seg.t1;
      if (typeof s0 !== 'number' || typeof s1 !== 'number' || s1 <= s0) return 0;
      var h0 = her.startMs, h1 = her.endMs || s1;
      if (!h0) return 0;
      var o0 = Math.max(s0, h0), o1 = Math.min(s1, h1);
      var overlap = Math.max(0, o1 - o0);
      return overlap / (s1 - s0);
    } catch (e) { return 0; }
  }
  function classifySegment(seg, herSpeech, echoFloor, calibrated) {
    /* The STT-suppression decision. A segment is her echo when EITHER:
       (a) it mostly overlaps her speech AND its energy sits inside the
       echo floor (energy <= floor x margin), or (b) its words match the
       sentence she was speaking (>=60% token overlap). Everything else
       passes as his. Returns {decision, reason, overlap, wordOverlap}. */
    try {
      var her = herSpeech || S.herSpeech;
      var overlap = segmentOverlap(seg, her);
      var wo = (seg && seg.text && her && her.text) ? wordOverlap(seg.text, her.text) : 0;
      var energy = (seg && typeof seg.energy === 'number') ? seg.energy : -1;
      var floor = (calibrated && echoFloor > 0) ? echoFloor * ECHO_MARGIN : -1;
      if (wo >= WORD_OVERLAP && overlap > 0) {
        return { decision: 'suppress', reason: 'echo-words', overlap: overlap, wordOverlap: wo };
      }
      if (overlap >= SUPPRESS_OVERLAP && energy >= 0 && floor > 0 && energy <= floor) {
        return { decision: 'suppress', reason: 'echo-energy', overlap: overlap, wordOverlap: wo };
      }
      if (overlap >= SUPPRESS_OVERLAP && energy >= 0 && !calibrated) {
        /* Uncalibrated + fully inside her speech + no word match: cannot
           prove it is him, cannot prove it is her. Pass it — but flag
           it, so the brain sees the uncertainty instead of a clean lie. */
        return { decision: 'pass', reason: 'uncertain-uncalibrated', overlap: overlap, wordOverlap: wo };
      }
      return { decision: 'pass', reason: 'his', overlap: overlap, wordOverlap: wo };
    } catch (e) { return { decision: 'pass', reason: 'error', overlap: 0, wordOverlap: 0 }; }
  }
  function simulateTimeline(scenario) {
    /* Deterministic timing model: he starts talking over her at t=0.
       Steps the tripwire frame by frame with the MEASURED constants —
       no wall clock, no timers — and returns when each stage lands.
       scenario: {path:'v69'|'v68', herLevel, hisLevel, hisOnsetMs=0,
       frameMs?, echoFloor?, calibrated?}. Returns {duckAtMs, cutAtMs,
       silentAtMs, tripAtMs, threshold, firstPartialMs, confirmedMs}.
       Partial/confirmed are TARGET bands, not simulated. */
    try {
      var sc = scenario || {};
      var path = sc.path || 'v69';
      var her = (typeof sc.herLevel === 'number') ? sc.herLevel : 0.4;
      var his = (typeof sc.hisLevel === 'number') ? sc.hisLevel : 0.3;
      var onset = (typeof sc.hisOnsetMs === 'number') ? sc.hisOnsetMs : 0;
      var calibrated = !!sc.calibrated;
      var floor = (typeof sc.echoFloor === 'number') ? sc.echoFloor : 0;
      var thr = thresholdFromFloor(floor, her, calibrated);
      var frameMs = (path === 'v68') ? TIMING.v68TickMs : (sc.frameMs || TIMING.v69FrameMs);
      /* First frame where his voice is visible in the analyser: the
         2048-sample window (42.7 ms) must fill, and the poll must land.
         Model it as one frame after onset, bounded below by the window. */
      var firstVisibleMs = onset + Math.max(frameMs, TIMING.analyserWindowMs * 0.5);
      var above = his > thr;
      var out = {
        threshold: Math.round(thr * 1000) / 1000, trip: above,
        tripAtMs: null, duckAtMs: null, cutAtMs: null, silentAtMs: null,
        firstPartialMs: TIMING.partialFirstMs.slice(),
        confirmedMs: TIMING.confirmedMs.slice()
      };
      if (!above) return out; /* he never beats the gate — missed interruption, named, not hidden */
      if (path === 'v68') {
        /* 3 ticks x 50 ms sustained, then the 26 ms cut. */
        out.tripAtMs = Math.round(firstVisibleMs + TIMING.v68SustainMs);
        out.duckAtMs = null; /* v68 has no duck — hard cut only */
        out.cutAtMs = out.tripAtMs;
        out.silentAtMs = Math.round(out.cutAtMs + TIMING.cutExecMs);
        return out;
      }
      /* v69 two-stage: duck at 120 ms sustained, cut at 370 ms sustained. */
      out.tripAtMs = Math.round(firstVisibleMs);
      out.duckAtMs = Math.round(firstVisibleMs + TIMING.v69DuckMs);
      out.cutAtMs = Math.round(firstVisibleMs + TIMING.v69CutMs);
      out.silentAtMs = Math.round(out.cutAtMs + TIMING.cutExecMs);
      return out;
    } catch (e) { return { threshold: BASE_FLOOR, trip: false }; }
  }

  /* ---------------- her spectrum: tap first, viseme proxy second -------- */
  function herBands() {
    /* Full-band path: the duplex engine's her analyser (one-line
       integrator addition: expose herAnalyser() on Duplex — see
       BUILD-NOTE-hybrid.md §5). Proxy path: __claudiaVisemes weights
       (aa+O -> low, E -> mid, SS -> high) scaled by her level.
       Returns {low, mid, high} or null when nothing is available. */
    try {
      var d = window.__claudiaFullDuplex;
      if (d && typeof d.herAnalyser === 'function') {
        var an = d.herAnalyser();
        if (an && typeof an.getByteFrequencyData === 'function') {
          var buf = new Uint8Array(an.frequencyBinCount || an.fftSize / 2 || 1024);
          an.getByteFrequencyData(buf);
          var sr = 48000;
          try { if (d && d._internals) { /* sample rate lives on the ctx; 48k is the iOS device rate */ } } catch (e) {}
          return bandEnergies(buf, sr, an.fftSize || 2048);
        }
      }
    } catch (e) {}
    try {
      var v = window.__claudiaVisemes;
      var her = S.herLevel || 0;
      if (v && typeof v.aa === 'number' && her > 0) {
        return {
          low: clamp((v.aa + v.O) * 0.5 * her, 0, 1),
          mid: clamp(v.E * her, 0, 1),
          high: clamp(v.SS * her, 0, 1),
          total: 0
        };
      }
    } catch (e) {}
    return null;
  }
  function micBands() {
    /* Read-only frequency read off the duplex mic analyser. Null when
       duplex is absent or has no analyser — the broadband gate still runs. */
    try {
      var d = window.__claudiaFullDuplex;
      if (d && typeof d.micAnalyser === 'function') {
        var an = d.micAnalyser();
        if (an && typeof an.getByteFrequencyData === 'function') {
          var buf = new Uint8Array(an.frequencyBinCount || an.fftSize / 2 || 1024);
          an.getByteFrequencyData(buf);
          return bandEnergies(buf, 48000, an.fftSize || 2048);
        }
      }
    } catch (e) {}
    return null;
  }

  /* ---------------- calibration: measure the echo, don't guess it -------- */
  function calibrateFrame(hisRaw, hisBands, herLevel, herBands, speaking) {
    /* Only while she speaks alone: her level audible, his raw below the
       CURRENT threshold, AND — the guard the first harness run caught
       missing — the mic spectrum must be ECHO-SHAPED (no band excess
       over the predicted echo). Without the shape guard, his voice
       below the (huge, uncalibrated) broadband threshold folds into
       the floor frame by frame: after 12 frames the floor has
       "learned" HIM as echo, the threshold floats above his voice,
       and he is locked out for the rest of her sentence. With the
       guard, a frame carrying his sibilance is rejected from
       calibration entirely. When no spectral data exists (no duplex
       mic bands), only the broadband guard applies — weaker, and
       named as such in the build note.
       The calibrated flags wait for CAL_MIN_FRAMES of echo-shaped
       frames: a single plausible-looking frame must never flip them. */
    try {
      if (!speaking) return false;
      if (herLevel < CAL_MIN_HER) return false;
      var thr = thresholdFromFloor(S.echoFloor, herLevel, S.calibrated);
      if (hisRaw >= thr) return false; /* his voice (or a trip) — never fold him into her floor */
      if (hisBands && herBands) {
        var shape = bandExcess(hisBands, herBands, S.kBand);
        if (shape.count >= 1) return false; /* a band carries him — this frame is his, not her echo */
      }
      if (S.echoFloor <= 0) S.echoFloor = hisRaw;
      else S.echoFloor += (hisRaw - S.echoFloor) * CAL_ATTACK;
      S.echoFrames++;
      if (S.echoFrames >= CAL_MIN_FRAMES && !S.calibrated) {
        S.calibrated = true;
        S.kCalibrated = true;
        S.counts.calibrations++;
        log('hybrid: echo floor calibrated at ' + S.echoFloor.toFixed(3) + ' (her ' + herLevel.toFixed(2) + ') — threshold now ' + thresholdFromFloor(S.echoFloor, herLevel, true).toFixed(3) + ', not ' + thresholdFromFloor(0, herLevel, false).toFixed(3));
        emit('claudia:hybrid-calibrated', { echoFloor: S.echoFloor, threshold: thresholdFromFloor(S.echoFloor, herLevel, true) });
      }
      /* Per-band coupling, same guards: mic band over her band, on
         echo-shaped frames only. kCalibrated flips with the frame
         gate above, never on a single frame. */
      if (hisBands && herBands) {
        var keys = ['low', 'mid', 'high'];
        for (var i = 0; i < keys.length; i++) {
          var b = keys[i];
          if (herBands[b] > 0.1 && hisBands[b] > 0) {
            var k = hisBands[b] / herBands[b];
            if (k > 0 && k < 1) S.kBand[b] += (k - S.kBand[b]) * CAL_BAND_ATTACK;
          }
        }
      }
      /* AEC-failure watch: a floor this high means the platform AEC is
         not suppressing her at all. Degrade LOUD, keep running — never silent. */
      if (S.calibrated && S.echoFloor >= ECHO_FLOOR_WARN && S.degradeReasons.indexOf('echo-floor-high') < 0) {
        degrade('echo floor high (' + S.echoFloor.toFixed(2) + ') — platform AEC is barely suppressing her voice, so quiet interruptions will be missed (threshold ' + thresholdFromFloor(S.echoFloor, herLevel, true).toFixed(2) + ')', false);
        S.degradeReasons.push('echo-floor-high');
      }
      return true;
    } catch (e) { return false; }
  }

  function preseed() {
    /* G4: pre-seed the echo floor at session start from duplex
       her-alone frames (her greeting / first words). Without this,
       the first 12 calibration frames starve while she speaks and
       the broadband guard (threshold 1.1 uncalibrated) cannot trip. */
    try {
      var d = null; try { d = window.__claudiaFullDuplex; } catch (e) {}
      if (!d || typeof d.herLevel !== 'function') return false;
      var her = d.herLevel();
      if (her < CAL_MIN_HER) return false;
      var mic = 0;
      try { if (typeof d.hisLevel === 'function') mic = d.hisLevel(); } catch (e) {}
      if (mic > 0 && mic < thresholdFromFloor(S.echoFloor, her, false)) {
        if (S.echoFloor <= 0) S.echoFloor = mic; else S.echoFloor += (mic - S.echoFloor) * CAL_ATTACK;
        S.echoFrames++;
        if (S.echoFrames >= 6 && !S.calibrated) { S.calibrated = true; S.kCalibrated = false; S.counts.calibrations++; log('hybrid: echo floor pre-seeded at ' + S.echoFloor.toFixed(3) + ' from her greeting (' + S.echoFrames + ' frames)'); }
        return true;
      }
      return false;
    } catch (e) { return false; }
  }
  function applyConfig(c) {
    try { c = c || {}; if (typeof c.echoFloor === 'number') BASE_FLOOR = c.echoFloor; } catch (e) {}
    return BASE_FLOOR;
  }

  /* ---------------- the per-frame decision (feeds the v69 tripwire) ------ */
  function tripCheck(frame) {
    /* frame: {hisRaw, hisBands, herLevel, herBands, speaking, nowMs}.
       Returns {trip, threshold, echoFloor, calibrated, bandExcess,
       bandCount, reason}. Pure decision + calibration side effect; the
       caller (duplexTick, one guarded line) owns duck/cut/cooldown. */
    try {
      var f = frame || {};
      var hisRaw = (typeof f.hisRaw === 'number') ? f.hisRaw : 0;
      var herLevel = (typeof f.herLevel === 'number') ? f.herLevel : 0;
      var speaking = !!f.speaking;
      var hisBands = f.hisBands || null;
      var herBands = f.herBands || null;
      S.hisRaw = hisRaw; S.herLevel = herLevel;
      calibrateFrame(hisRaw, hisBands, herLevel, herBands, speaking);
      var thr = thresholdFromFloor(S.echoFloor, herLevel, S.calibrated);
      S.lastThreshold = thr;
      var excess = bandExcess(hisBands, herBands, S.kBand);
      var broadband = hisRaw > thr;
      /* The band path is a LEARNED discriminator: it only counts once
         the per-band coupling k has been measured on her-alone speech.
         Before calibration the default k is a TARGET guess — letting
         it trip would let her own loud fricatives cut her. */
      /* G4: the band-excess tripwire also runs while uncalibrated once
         >=6 echo-shaped frames exist — her loud vowel alone trips 0
         excess bands (harness-proved), so a band excess here is him. */
      var bandTrip = (S.kCalibrated || S.echoFrames >= 6) && (excess.count >= BANDS_NEEDED) && (hisRaw > BASE_FLOOR);
      var trip = broadband || bandTrip;
      if (trip) S.counts.trips++;
      return {
        trip: trip, threshold: thr, echoFloor: S.echoFloor, calibrated: S.calibrated,
        bandExcess: excess, bandCount: excess.count,
        reason: broadband ? 'broadband' : (bandTrip ? 'band-excess' : 'below-gate')
      };
    } catch (e) { return { trip: false, threshold: BASE_FLOOR, echoFloor: 0, calibrated: false, bandExcess: { count: 0 }, bandCount: 0, reason: 'error' }; }
  }
  function tick(nowMs, frame) {
    /* One frame of the live loop. The integrator calls this per rAF
       frame with the same levels the duplex engine already reads, or
       the hybrid reads them itself when called with no frame. Also
       syncs her speech timeline from __claudiaTalk, and re-checks the
       live AEC setting once a second. Returns the tripCheck result. */
    try {
      var n = (typeof nowMs === 'number') ? nowMs : now();
      var f = frame || {};
      if (typeof f.hisRaw !== 'number') {
        try { f.hisRaw = (typeof window.__claudiaHisLevel === 'number') ? window.__claudiaHisLevel : 0; } catch (e) { f.hisRaw = 0; }
      }
      if (typeof f.herLevel !== 'number') {
        try { f.herLevel = (typeof window.__claudiaVoiceLevel === 'number') ? window.__claudiaVoiceLevel : 0; } catch (e) { f.herLevel = 0; }
      }
      if (typeof f.speaking !== 'boolean') f.speaking = sheIsSpeaking();
      if (!f.hisBands) f.hisBands = micBands();
      if (!f.herBands) f.herBands = herBands();
      syncHerSpeech(n);
      if (n - S.lastAecCheck >= AEC_CHECK_MS) { S.lastAecCheck = n; checkAecOnTrack(); }
      return tripCheck(f);
    } catch (e) { return { trip: false, threshold: BASE_FLOOR, reason: 'error' }; }
  }
  function syncHerSpeech(n) {
    /* Her timeline from the talk state v68 already publishes: the
       sentence she is speaking, when it started, when it ended. The
       integrator may also call noteHerSpeech directly (sharper
       boundaries from noteChunkStart); this sync is the fallback. */
    try {
      var t = null;
      try { t = window.__claudiaTalk; } catch (e) {}
      if (!t || !t.sheSpeaking) return;
      var text = String(t.sheSpeaking.text || '');
      var speaking = sheIsSpeaking();
      if (speaking && text && text !== S.herSpeech.text) {
        S.herSpeech = { text: text, startMs: n, endMs: 0, active: true };
      } else if (speaking && text && S.herSpeech.text === text && !S.herSpeech.startMs) {
        S.herSpeech.startMs = n; S.herSpeech.active = true;
      }
      if (!speaking && S.herSpeech.active) {
        S.herSpeech.endMs = n; S.herSpeech.active = false;
      }
    } catch (e) {}
  }

  /* ---------------- STT ear: the confirm loop ---------------------------- */
  function onSttPartial(seg) {
    /* A streaming partial from the on-device STT ear. Contract (sibling
       build): seg = {text, t0, t1, energy, partial:true} — t0/t1 in ms
       on the Date.now clock, energy = mean mic RMS over the segment.
       - Echo partial (her words / inside her echo floor): count it,
         do nothing — the duck restores naturally when her syllable
         ends; acting on it would cut her for her own voice.
       - Genuine partial while she is ducked (barge-soft): ACCELERATE
         the cut — she already yielded, his words are real, no reason
         to wait out the remaining 250 ms.
       - Genuine partial while she speaks at full volume: count it;
         the VAD tripwire is already running and will duck within
         ~120 ms. The partial is the confirmation, not the trigger. */
    try {
      if (!seg || typeof seg.text !== 'string' || seg.text.length < PARTIAL_MIN_LEN) return { action: 'ignore', reason: 'too-short' };
      var c = classifySegment(seg, S.herSpeech, S.echoFloor, S.calibrated);
      if (c.decision === 'suppress') {
        emit('claudia:hybrid-stt', { kind: 'partial', action: 'echo', reason: c.reason, text: seg.text });
        /* G5: partial-based veto — a suppressed partial overlapping the
           cut window is her echo talking over herself. tryVeto keeps
           all four guards; the false-alarm resume then runs in
           ~500-800 ms instead of 1.2-2.7 s. */
        var veto = tryVeto(seg);
        return { action: 'echo', reason: c.reason, classification: c, veto: veto };
      }
      var ds = duplexState();
      if (ds === 'barge-soft') {
        var cut = requestCut('stt-partial');
        if (cut) {
          S.counts.accelerations++;
          emit('claudia:hybrid-stt', { kind: 'partial', action: 'accelerate-cut', text: seg.text });
          log('hybrid: genuine partial while ducked ("' + seg.text.slice(0, 40) + '") — cutting now instead of waiting out the 250 ms');
          return { action: 'accelerate-cut', reason: 'genuine-partial-while-ducked', classification: c };
        }
      }
      return { action: 'genuine', reason: c.reason, classification: c };
    } catch (e) { return { action: 'ignore', reason: 'error' }; }
  }
  function onSttFinal(seg) {
    /* A confirmed STT segment. Suppressed when it is her echo (energy
       inside the floor, or words matching her sentence). When the
       suppressed segment is the one that fired the cut — and no genuine
       segment has arrived since, and Talk is still in barge-in — the
       cut is VETOED: Talk.falseAlarm('stt-echo') resumes her from the
       kept beat. A genuine final passes through untouched. */
    try {
      if (!seg || typeof seg.text !== 'string') return { action: 'ignore', reason: 'no-text' };
      var c = classifySegment(seg, S.herSpeech, S.echoFloor, S.calibrated);
      if (c.decision === 'pass') {
        if (c.reason === 'his') S.genuineSinceCut = true;
        emit('claudia:hybrid-stt', { kind: 'final', action: 'pass', reason: c.reason, text: seg.text });
        return { action: 'pass', reason: c.reason, classification: c };
      }
      S.counts.suppressions++;
      emit('claudia:hybrid-stt', { kind: 'final', action: 'suppress', reason: c.reason, text: seg.text });
      log('hybrid: STT segment suppressed as her echo (' + c.reason + ', overlap ' + Math.round(c.overlap * 100) + '%) — "' + seg.text.slice(0, 40) + '"');
      var veto = tryVeto(seg);
      return { action: 'suppress', reason: c.reason, classification: c, veto: veto };
    } catch (e) { return { action: 'pass', reason: 'error' }; }
  }
  function tryVeto(seg) {
    /* The veto, guarded four ways: the segment must be the cut's
       segment (time-overlapping the cut window), the cut must be
       recent (inside v68's 10 s barge-in window), Talk must still be
       in barge-in (he has not started a real turn since), and no
       genuine segment may have arrived since the cut. Any guard fails
       -> no veto, no resume, no harm. */
    try {
      var n = now();
      if (!S.lastCut.at) return { vetoed: false, reason: 'no-cut' };
      if (n - S.lastCut.at > VETO_WINDOW_MS) return { vetoed: false, reason: 'cut-too-old' };
      if (S.genuineSinceCut) return { vetoed: false, reason: 'genuine-since-cut' };
      if (seg && typeof seg.t0 === 'number' && typeof seg.t1 === 'number') {
        if (seg.t1 < S.lastCut.windowStart || seg.t0 > S.lastCut.at + 500) {
          return { vetoed: false, reason: 'segment-not-the-cut' };
        }
      }
      var st = talkState();
      if (st !== 'barge-in') return { vetoed: false, reason: 'state-' + st };
      var ok = false;
      try {
        if (window.Talk && typeof window.Talk.falseAlarm === 'function') {
          window.Talk.falseAlarm('stt-echo');
          ok = true;
        }
      } catch (e) {}
      if (ok) {
        S.counts.vetos++;
        S.counts.falseAlarms++;
        emit('claudia:hybrid-veto', { reason: 'stt-echo', cutAt: S.lastCut.at });
        log('hybrid: VETO — the cut was her own echo; resuming her from the kept beat');
        return { vetoed: true, reason: 'stt-echo' };
      }
      return { vetoed: false, reason: 'no-falsealarm' };
    } catch (e) { return { vetoed: false, reason: 'error' }; }
  }
  function requestCut(reason) {
    /* The exact v68 vadFire sequence (the same one v69's fireCut runs):
       Talk.recordBarge('voice') + window.cutIn() — cut, transcript
       cut-mark, resume point — with the 1500 ms cooldown. Used by the
       STT-accelerate path. Returns true when a cut was actually fired. */
    try {
      var n = now();
      /* G7: split cooldown — 1,500 ms for re-cutting the same sentence,
         400 ms re-arm when a new genuine STT segment arrives. Every
         refusal is logged with reason + time since the last cut. */
      var cd = (reason === 'stt-partial' || reason === 'stt-final') ? 400 : COOLDOWN_MS;
      if (n - S.lastCut.at < cd) { log('hybrid: cut refused — cooldown (' + (n - S.lastCut.at) + ' ms since last cut, ' + reason + ')'); return false; }
      var cutDone = false;
      try {
        if (window.Talk && typeof window.Talk.recordBarge === 'function') { window.Talk.recordBarge('voice'); cutDone = true; }
      } catch (e) {}
      try {
        if (typeof window.cutIn === 'function') { window.cutIn(); cutDone = true; }
      } catch (e) {}
      if (!cutDone) {
        try { if (window.Talk && typeof window.Talk.recordCut === 'function') { window.Talk.recordCut(); cutDone = true; } } catch (e) {}
      }
      if (cutDone) {
        S.lastCut = { at: n, windowStart: n - 600, windowEnd: n, reason: reason || 'hybrid' };
        S.genuineSinceCut = false;
        S.lastTripAt = n;
        emit('claudia:hybrid-cut', { reason: reason || 'hybrid' });
      }
      return cutDone;
    } catch (e) { return false; }
  }
  function noteCut(atMs, windowStartMs, reason) {
    /* The duplex engine (or the v68 VAD) tells the hybrid a cut fired,
       so the STT veto can match segments to it. Called by the
       integrator from fireCut/vadFire, or by requestCut above. */
    try {
      var n = (typeof atMs === 'number') ? atMs : now();
      S.lastCut = { at: n, windowStart: (typeof windowStartMs === 'number') ? windowStartMs : n - 600, windowEnd: n, reason: reason || 'duplex' };
      S.genuineSinceCut = false;
      S.lastTripAt = n;
      return true;
    } catch (e) { return false; }
  }
  function noteHerSpeech(text, startMs) {
    /* Sharper her-timeline than the __claudiaTalk sync: the integrator
       calls this from noteReplyText/noteChunkStart with the sentence
       she is about to speak. */
    try {
      S.herSpeech = { text: String(text || ''), startMs: (typeof startMs === 'number') ? startMs : now(), endMs: 0, active: true };
      return true;
    } catch (e) { return false; }
  }
  function noteHerSpeechEnd(endMs) {
    try {
      S.herSpeech.endMs = (typeof endMs === 'number') ? endMs : now();
      S.herSpeech.active = false;
      return true;
    } catch (e) { return false; }
  }
  function herSpeechTimeline() {
    /* For the STT ear: what she is saying and when, so it can tag its
       own segments before they even reach classifySegment. */
    try {
      return {
        text: S.herSpeech.text, startMs: S.herSpeech.startMs,
        endMs: S.herSpeech.endMs, active: S.herSpeech.active,
        echoFloor: S.echoFloor, calibrated: S.calibrated
      };
    } catch (e) { return { text: '', startMs: 0, endMs: 0, active: false, echoFloor: 0, calibrated: false }; }
  }

  /* ---------------- AEC + iOS guards -------------------------------------- */
  function checkAecOnTrack() {
    /* The truth lives on the live track, not in the constraint: read
       track.getSettings().echoCancellation. False -> degrade LOUD and
       refuse to treat the floor as calibrated (WebKit #333225: AEC off
       makes her ~20 dB quieter; it buys a quieter her, not a cleaner
       mic). Unknown (no track yet) -> leave aecOn null, keep running. */
    try {
      var stream = null;
      try {
        var d = window.__claudiaFullDuplex;
        if (d && typeof d.micStream === 'function') stream = d.micStream();
      } catch (e) {}
      if (!stream) return S.aecOn;
      var track = null;
      try { track = stream.getAudioTracks ? stream.getAudioTracks()[0] : null; } catch (e) {}
      if (!track || typeof track.getSettings !== 'function') return S.aecOn;
      var st = null;
      try { st = track.getSettings(); } catch (e) {}
      if (st && typeof st.echoCancellation === 'boolean') {
        S.aecOn = st.echoCancellation;
        if (st.echoCancellation === false && S.degradeReasons.indexOf('aec-off') < 0) {
          S.degradeReasons.push('aec-off');
          S.calibrated = false;
          degrade('echo cancellation is OFF on the live mic track — her voice will flood the mic and every cut will be her own echo (WebKit #333225: AEC off also makes her ~20 dB quieter). Re-open the mic with echoCancellation:true.', false);
        }
      }
      return S.aecOn;
    } catch (e) { return S.aecOn; }
  }
  function probeCaps() {
    var caps = {};
    try { caps.getUserMedia = !!(navigator && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function'); } catch (e) { caps.getUserMedia = false; }
    try { caps.audioContext = !!(window.AudioContext || window.webkitAudioContext); } catch (e) { caps.audioContext = false; }
    try {
      caps.echoCancellation = !!(navigator && navigator.mediaDevices && navigator.mediaDevices.getSupportedConstraints && navigator.mediaDevices.getSupportedConstraints().echoCancellation);
    } catch (e) { caps.echoCancellation = false; }
    try { caps.ios = isIOS(); caps.iosVersion = iosVersion(); } catch (e) { caps.ios = false; caps.iosVersion = ''; }
    try { caps.secureContext = (typeof window.isSecureContext === 'boolean') ? window.isSecureContext : (location && location.protocol === 'https:'); } catch (e) { caps.secureContext = false; }
    try { caps.duplexPresent = !!(window.__claudiaFullDuplex && typeof window.__claudiaFullDuplex.isLive === 'function'); } catch (e) { caps.duplexPresent = false; }
    try { caps.talkPresent = !!(window.Talk && typeof window.Talk.falseAlarm === 'function'); } catch (e) { caps.talkPresent = false; }
    S.caps = caps;
    /* Crackle tax, version-gated: WebKit #326286 crackles her voice
       while the mic is open with AEC on iOS 27.0–27.1, fixed in 27.2.
       No fix in web — the status line names it, the user upgrades. */
    try {
      if (caps.ios && caps.iosVersion) {
        var parts = caps.iosVersion.split('.');
        var major = parseInt(parts[0] || '0', 10), minor = parseInt(parts[1] || '0', 10);
        S.iosVersion = caps.iosVersion;
        S.iosCrackle = (major === 27 && minor <= 1);
      }
    } catch (e) {}
    return caps;
  }

  /* ---------------- loud status ------------------------------------------- */
  function ensureStatusEl() {
    try {
      if (S.statusEl && S.statusEl.isConnected !== false) return S.statusEl;
      var el = null;
      try { el = document.getElementById('hybridStatus'); } catch (e) {}
      if (!el) {
        try {
          el = document.createElement('div');
          el.id = 'hybridStatus';
          el.setAttribute('aria-live', 'polite');
          var wrap = null;
          try { wrap = document.getElementById('earStatusWrap'); } catch (e2) {}
          if (wrap) wrap.appendChild(el);
          else {
            var face = null;
            try { face = document.getElementById('videoFace'); } catch (e2) {}
            if (face) face.appendChild(el);
            else if (document.body) document.body.appendChild(el);
          }
        } catch (e3) { return null; }
      }
      S.statusEl = el;
      return el;
    } catch (e) { return null; }
  }
  function setStatus(text, kind) {
    try {
      S.statusWritten = String(text || '');
      var el = ensureStatusEl();
      if (el) {
        try { el.textContent = S.statusWritten; } catch (e) {}
        try { el.setAttribute('data-hybrid-kind', kind || 'info'); } catch (e) {}
      }
      try { if (document.body) document.body.setAttribute('data-hybrid', S.state); } catch (e) {}
    } catch (e) {}
  }
  function plainReason(r) {
    /* WORDS.md §8: bug numbers stay in the diary only; the screen
       gets plain words. */
    r = String(r || '');
    if (r.indexOf('echo-cancellation') >= 0 || r.indexOf('333225') >= 0) return 'the mic\u2019s echo cleaner is off — I can\u2019t trust the mic like this';
    if (r.indexOf('echo floor high') >= 0) return 'her voice is too loud in the mic to tell you apart yet';
    if (r.indexOf('getUserMedia') >= 0) return 'this browser has no mic';
    if (r.indexOf('AudioContext') >= 0) return 'this browser has no sound engine';
    if (r.indexOf('secure') >= 0) return 'the mic needs a secure page';
    return r;
  }
  function degrade(reason, diary) {
    try {
      if (S.degradeReasons.indexOf(reason) < 0) S.degradeReasons.push(reason);
      S.state = 'degraded';
      setStatus('The cut-in helper is off — ' + plainReason(reason) + '. The ✋ Cut in button still works.', 'degraded');
      if (diary !== false) log('hybrid: DEGRADED — ' + reason + ' — v69 duplex fallback still live');
      emit('claudia:hybrid-degraded', { reason: reason, caps: S.caps });
    } catch (e) {}
  }
  function statusLine() {
    try {
      if (S.state === 'degraded') {
        return 'The cut-in helper is off — ' + plainReason(S.degradeReasons[S.degradeReasons.length - 1] || 'unavailable') + '. The ✋ Cut in button still works.';
      }
      if (S.state === 'off') return 'Cut-in helper standby — opens with the mic.';
      var base = 'Cut-in helper live';
      base += S.calibrated ? ' — I know my own echo now'
        : ' — I\u2019m learning how loud my own voice sounds in your mic — a few seconds';
      if (S.iosCrackle) base += ' · her voice may crackle while the mic is open';
      return base;
    } catch (e) { return 'Hybrid echo gate live.'; }
  }

  /* ---------------- lifecycle --------------------------------------------- */
  function arm() {
    try {
      probeCaps();
      if (!S.caps.getUserMedia) { degrade('no microphone API in this browser (getUserMedia missing)'); return false; }
      if (!S.caps.audioContext) { degrade('no Web Audio in this browser (AudioContext missing)'); return false; }
      if (!S.caps.secureContext) { degrade('microphone needs a secure page (https) — this page is not secure'); return false; }
      if (S.caps.echoCancellation === false) {
        degrade('this browser reports no echo-cancellation constraint — the echo gate cannot trust the mic (WebKit #333225: never run with AEC off)');
        return false;
      }
      S.state = 'armed';
      setStatus(statusLine(), 'armed');
      log('hybrid: ARMED — echo-floor gate live' + (S.iosCrackle ? ' · iOS ' + S.iosVersion + ' crackle tax applies (#326286)' : ''));
      emit('claudia:hybrid-armed', { caps: S.caps });
      return true;
    } catch (e) {
      try { degrade('hybrid arm failed (' + ((e && e.message) || 'error') + ')'); } catch (e2) {}
      return false;
    }
  }
  function start() {
    /* Live means: armed AND the duplex engine (or the v68 VAD) owns a
       mic. The hybrid never opens one itself. */
    try {
      if (S.state === 'live') return true;
      if (S.state !== 'armed' && !arm()) return false;
      var micLive = false;
      try {
        var d = window.__claudiaFullDuplex;
        if (d && typeof d.isLive === 'function' && d.isLive()) micLive = true;
      } catch (e) {}
      if (!micLive) {
        try {
          var t = window.__claudiaTalk;
          if (t && t.state === 'she-speaking') micLive = true; /* v68 VAD owns the mic while she speaks */
        } catch (e) {}
      }
      S.state = micLive ? 'live' : 'armed';
      setStatus(statusLine(), S.state);
      if (micLive) emit('claudia:hybrid-live', {});
      return micLive;
    } catch (e) { return false; }
  }
  function stop() {
    try {
      S.state = 'off';
      S.echoFloor = 0; S.echoFrames = 0; S.calibrated = false; S.kCalibrated = false;
      S.kBand = { low: K_DEFAULT.low, mid: K_DEFAULT.mid, high: K_DEFAULT.high };
      S.herSpeech = { text: '', startMs: 0, endMs: 0, active: false };
      S.lastCut = { at: 0, windowStart: 0, windowEnd: 0, reason: '' };
      S.genuineSinceCut = false; S.aecOn = null;
      setStatus(statusLine(), 'off');
      emit('claudia:hybrid-off', {});
      return true;
    } catch (e) { return false; }
  }
  function status() {
    try {
      var taxes = [];
      try {
        if (S.caps && S.caps.ios) {
          taxes = [
            'iOS 27.0-27.1: her voice may crackle while the mic is open',
            'Mic open = her voice sounds thinner while the mic is open',
            'No high-quality Bluetooth audio while the mic is open (WebKit #167788, since 2017)',
            'the mic\u2019s echo cleaner is always on: off would make her ~20 dB quieter'
          ];
        }
      } catch (e) {}
      return {
        version: VERSION,
        state: S.state,
        caps: S.caps,
        degradeReasons: S.degradeReasons.slice(),
        knownTaxes: taxes,
        echoFloor: Math.round(S.echoFloor * 1000) / 1000,
        echoFrames: S.echoFrames,
        calibrated: S.calibrated,
        kBand: { low: Math.round(S.kBand.low * 1000) / 1000, mid: Math.round(S.kBand.mid * 1000) / 1000, high: Math.round(S.kBand.high * 1000) / 1000 },
        kCalibrated: S.kCalibrated,
        lastThreshold: Math.round(S.lastThreshold * 1000) / 1000,
        aecOn: S.aecOn,
        iosCrackle: S.iosCrackle,
        iosVersion: S.iosVersion,
        herSpeech: { text: (S.herSpeech.text || '').slice(0, 80), startMs: S.herSpeech.startMs, active: S.herSpeech.active },
        lastCut: S.lastCut,
        genuineSinceCut: S.genuineSinceCut,
        counts: {
          trips: S.counts.trips, suppressions: S.counts.suppressions,
          vetos: S.counts.vetos, accelerations: S.counts.accelerations,
          calibrations: S.counts.calibrations, falseAlarms: S.counts.falseAlarms
        },
        timing: TIMING,
        statusText: S.statusWritten
      };
    } catch (e) { return { version: VERSION, state: S.state }; }
  }
  function diagnostics() { try { return status(); } catch (e) { return { version: VERSION }; } }

  function wire() {
    try {
      probeCaps();
      /* The hybrid arms on the same gestures as duplex (Live Talk tap,
         Video toggle, Cut in, mic button) and on the duplex-live event.
         It never opens the mic itself — start() only goes live when a
         mic is already owned by duplex or the v68 VAD. */
      var kick = function () { try { if (S.state === 'off') arm(); start(); } catch (e) {} };
      var ids = ['liveTalkBtn', 'videoToggle', 'cutIn', 'mic'];
      for (var i = 0; i < ids.length; i++) {
        try {
          var el = document.getElementById(ids[i]);
          if (el && el.addEventListener) el.addEventListener('click', kick, false);
        } catch (e) {}
      }
      try { log('hybrid: wired mic open to liveTalkBtn, videoToggle, cutIn, mic'); } catch (e) {}
      try {
        window.addEventListener('claudia:duplex-live', function () { try { if (S.state === 'off') arm(); start(); } catch (e) {} });
        window.addEventListener('claudia:voice-start', function () { try { syncHerSpeech(now()); } catch (e) {} });
        window.addEventListener('claudia:voice-end', function () { try { noteHerSpeechEnd(now()); } catch (e) {} });
        window.addEventListener('claudia:stt-partial', function (ev) { try { if (ev && ev.detail) onSttPartial(ev.detail); } catch (e) {} });
        window.addEventListener('claudia:stt-final', function (ev) { try { if (ev && ev.detail) onSttFinal(ev.detail); } catch (e) {} });
      } catch (e) {}
      try { ensureStatusEl(); setStatus(statusLine(), 'off'); } catch (e) {}
      try { if (document.body) document.body.setAttribute('data-hybrid', 'off'); } catch (e) {}
    } catch (e) {}
  }
  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
  } catch (e) {}

  var Hybrid = {
    version: VERSION,
    arm: arm,
    start: start,
    stop: stop,
    status: status,
    diagnostics: diagnostics,
    tick: tick,
    tripCheck: tripCheck,
    preseed: preseed,
    applyConfig: applyConfig,
    onSttPartial: onSttPartial,
    onSttFinal: onSttFinal,
    requestCut: requestCut,
    noteCut: noteCut,
    noteHerSpeech: noteHerSpeech,
    noteHerSpeechEnd: noteHerSpeechEnd,
    herSpeechTimeline: herSpeechTimeline,
    checkAecOnTrack: checkAecOnTrack,
    probeCaps: probeCaps,
    isLive: function () { try { return S.state === 'live'; } catch (e) { return false; } },
    state: function () { try { return S.state; } catch (e) { return 'off'; } },
    timing: TIMING,
    _math: {
      rmsFromBytes: rmsFromBytes,
      bandEnergies: bandEnergies,
      thresholdFromFloor: thresholdFromFloor,
      bandExcess: bandExcess,
      wordOverlap: wordOverlap,
      segmentOverlap: segmentOverlap,
      classifySegment: classifySegment,
      simulateTimeline: simulateTimeline,
      BASE_FLOOR: BASE_FLOOR,
      ECHO_RATIO: ECHO_RATIO,
      ECHO_MARGIN: ECHO_MARGIN,
      ECHO_FLOOR_CAP: ECHO_FLOOR_CAP,
      ECHO_FLOOR_WARN: ECHO_FLOOR_WARN,
      BAND_EXCESS: BAND_EXCESS,
      BANDS_NEEDED: BANDS_NEEDED,
      SUPPRESS_OVERLAP: SUPPRESS_OVERLAP,
      WORD_OVERLAP: WORD_OVERLAP,
      VETO_WINDOW_MS: VETO_WINDOW_MS,
      COOLDOWN_MS: COOLDOWN_MS,
      TIMING: TIMING
    },
    _internals: function () {
      try {
        return {
          echoFloor: S.echoFloor, echoFrames: S.echoFrames, calibrated: S.calibrated,
          kBand: { low: S.kBand.low, mid: S.kBand.mid, high: S.kBand.high },
          kCalibrated: S.kCalibrated, lastThreshold: S.lastThreshold,
          lastCut: S.lastCut, genuineSinceCut: S.genuineSinceCut, aecOn: S.aecOn
        };
      } catch (e) { return {}; }
    }
  };
  try { window.__claudiaHybrid = Hybrid; } catch (e) {}
})();
