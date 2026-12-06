/* stt-ear-worklet.js — v70 STT EAR, AudioWorklet PCM tap.
   ------------------------------------------------------------------
   ONE JOB: take the mic stream at the device rate and hand the ear
   16 kHz mono PCM in 50 ms frames, plus a per-frame RMS. Nothing
   else happens in the hot path — no VAD, no DSP, no spectrum. The
   worklet does capture + resample ONLY (fulllive.md Route 2
   mitigation for Safari's 128-sample-buffer glitching: keep the
   worklet trivial so a glitch costs a frame, not the ear).

   PLATFORM FACTS (not choices):
   - iOS Safari ignores the AudioContext({ sampleRate }) constructor
     option, so the device rate (typically 48 kHz) is whatever it is
     and the resample MUST happen here, in-worklet. (AssemblyAI
     browser-integration doc; fulllive.md §2 Route 2.)
   - Frame size is 800 samples = 50 ms at 16 kHz, chosen to match
     v68's energy-VAD tick (3 ticks x 50 ms = 150 ms sustain). The
     main thread reuses v68's exact tripwire constants.
   - The worklet has no outputs: it taps the mic, it never feeds the
     speakers. No feedback path exists by construction.
   - Linear interpolation resampling: cheap, exact enough for speech
     at 16 kHz, and it keeps the fractional phase across process()
     calls so there are no clicks at buffer boundaries.
   ------------------------------------------------------------------ */
class SttEarTap extends AudioWorkletProcessor {
  constructor(options) {
    super();
    var opts = (options && options.processorOptions) || {};
    // sampleRate is the AudioWorkletGlobalScope rate = device rate.
    this.inRate = opts.inputRate || sampleRate;
    this.ratio = this.inRate / 16000; // input samples per 16 kHz output sample
    this.pos = 0;       // fractional position of the NEXT output sample, in input-sample units
    this.tail = 0;      // last input sample of the previous process() call (interp carry)
    this.hasTail = false;
    this.frame = new Float32Array(800); // 50 ms @ 16 kHz
    this.filled = 0;
    this.framesSent = 0;
  }

  process(inputs) {
    try {
      var input = inputs && inputs[0] && inputs[0][0];
      if (!input || input.length === 0) return true;
      // Virtual buffer: [tail, ...input]. Buffer index j is stream
      // sample j-1 (j=0 is the tail = stream position -1, j=1..n are
      // the current input). An output at stream position p
      // interpolates stream samples floor(p) and floor(p)+1, i.e.
      // buffer indices floor(p)+1 and floor(p)+2. pos is kept in
      // stream units across calls and may sit at -1 after a call
      // (the tail covers exactly that one sample — never below -1).
      var n = input.length;
      var bufLen = n + 1;
      // Resample: emit one 16 kHz sample per `ratio` input samples.
      while (this.pos < bufLen - 2) {
        var fl = Math.floor(this.pos);
        var frac = this.pos - fl;
        var a = this._at(input, fl + 1); // stream sample fl
        var b = this._at(input, fl + 2); // stream sample fl+1
        var s = a + (b - a) * frac;
        this.frame[this.filled++] = s;
        this.pos += this.ratio;
        if (this.filled === 800) this._flushFrame();
      }
      // Advance the stream clock by the input samples consumed.
      this.pos -= n;
      this.tail = input[n - 1];
      this.hasTail = true;
      return true;
    } catch (e) {
      return true; // a worklet exception must never kill the mic tap
    }
  }

  // Buffer index i (0 = tail of previous call, 1..n = current input).
  _at(input, i) {
    if (i === 0) return this.hasTail ? this.tail : input[0];
    return input[i - 1];
  }

  _flushFrame() {
    var sum = 0;
    for (var i = 0; i < 800; i++) { var d = this.frame[i]; sum += d * d; }
    var rms = Math.sqrt(sum / 800);
    var out = this.frame;
    this.frame = new Float32Array(800);
    this.filled = 0;
    this.framesSent++;
    // Transferable: zero-copy hand-off to the main thread.
    this.port.postMessage({ type: 'frame', pcm: out, rms: rms, at: currentTime }, [out.buffer]);
  }
}

registerProcessor('stt-ear-tap', SttEarTap);
