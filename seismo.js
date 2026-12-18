// Signal logic for the phone seismograph. Pure, no browser APIs, so it can
// be unit tested in Node.

// One-pole high-pass filter. Lets fast changes (shaking) through and blocks
// anything constant (gravity). dt is passed per sample because phones do not
// deliver sensor readings at a perfectly steady rate.
export class HighPass {
  constructor(cutoffHz = 0.3) {
    this.rc = 1 / (2 * Math.PI * cutoffHz);
    this.prevIn = null;
    this.prevOut = 0;
  }
  step(x, dt) {
    if (this.prevIn === null) {
      this.prevIn = x; // start settled, so gravity never shows up as a jolt
      return 0;
    }
    const a = this.rc / (this.rc + dt);
    const y = a * (this.prevOut + x - this.prevIn);
    this.prevIn = x;
    this.prevOut = y;
    return y;
  }
}

// Takes raw x, y, z acceleration including gravity (m/s^2) and returns how
// hard the phone is being shaken right now, with gravity removed. Works in
// any orientation because each axis is filtered on its own.
export class GravityRemover {
  constructor(cutoffHz = 0.3) {
    this.x = new HighPass(cutoffHz);
    this.y = new HighPass(cutoffHz);
    this.z = new HighPass(cutoffHz);
  }
  step(ax, ay, az, dt) {
    const x = this.x.step(ax, dt);
    const y = this.y.step(ay, dt);
    const z = this.z.step(az, dt);
    return Math.sqrt(x * x + y * y + z * z);
  }
}

// STA/LTA trigger, the classic seismology detector.
// STA = short-term average of the signal (the last half second or so).
// LTA = long-term average (the last several seconds, "what is normal here").
// When STA / LTA jumps above the `on` threshold, something just started
// shaking much harder than the background. The event ends when the ratio
// drops below `off`. The LTA is frozen during an event so the shaking does
// not get absorbed into "normal".
export class StaLta {
  constructor(opts = {}) {
    this.staSeconds = opts.staSeconds ?? 0.5;
    this.ltaSeconds = opts.ltaSeconds ?? 10;
    this.on = opts.on ?? 4;
    this.off = opts.off ?? 1.5;
    this.warmupSeconds = opts.warmupSeconds ?? 3; // learn the background first
    this.minHoldSeconds = opts.minHoldSeconds ?? 1;
    this.maxEventSeconds = opts.maxEventSeconds ?? 30;
    // Good sensors on a solid table read almost zero. Without a floor,
    // a tiny LTA would make any speck of noise look like a huge ratio.
    this.ltaFloor = opts.ltaFloor ?? 0.01; // m/s^2
    this.reset();
  }

  reset() {
    this.sta = 0;
    this.lta = 0;
    this.time = 0;
    this.ratio = 0;
    this.triggered = false;
    this.event = null;
  }

  // value: shaking strength (m/s^2, zero or more). dt: seconds since the
  // last sample. Returns { ratio, triggered, started, ended }. `ended` is
  // the finished event { startTime, duration, peak } or null.
  step(value, dt) {
    const v = Math.abs(value);
    this.time += dt;
    this.sta += (v - this.sta) * Math.min(1, dt / this.staSeconds);
    if (!this.triggered) {
      if (this.time < this.warmupSeconds) {
        // Warm-up: plain running mean so the LTA settles fast.
        this.lta += (v - this.lta) * Math.min(1, dt / Math.max(dt, this.time));
      } else {
        // A sudden spike may only count as 3x normal toward the LTA.
        // Otherwise the first half second of a quake would raise "normal"
        // and hide the quake from itself. A lasting change in background
        // level is still learned, just gradually.
        const capped = Math.min(v, 3 * Math.max(this.lta, this.ltaFloor));
        this.lta += (capped - this.lta) * Math.min(1, dt / this.ltaSeconds);
      }
    }
    this.ratio = this.sta / Math.max(this.lta, this.ltaFloor);

    let started = false;
    let ended = null;
    if (!this.triggered) {
      if (this.time >= this.warmupSeconds && this.ratio >= this.on) {
        this.triggered = true;
        started = true;
        this.event = { startTime: this.time, duration: 0, peak: v };
      }
    } else {
      const ev = this.event;
      ev.duration = this.time - ev.startTime;
      if (v > ev.peak) ev.peak = v;
      const calm = this.ratio < this.off && ev.duration >= this.minHoldSeconds;
      if (calm || ev.duration >= this.maxEventSeconds) {
        this.triggered = false;
        ended = ev;
        this.event = null;
        // After a very long event, accept the new level as normal.
        if (!calm) this.lta = this.sta;
      }
    }
    return { ratio: this.ratio, triggered: this.triggered, started, ended };
  }
}

// Synthetic shaking for the Simulate button and the tests: mixed 3 to 9 Hz
// wobble that arrives suddenly and then dies away, roughly like a small
// local quake. t is seconds since the burst started. Returns extra
// acceleration [x, y, z] in m/s^2.
export function syntheticShake(t, seconds = 3, amplitude = 1.2) {
  if (t < 0 || t > seconds) return [0, 0, 0];
  const attack = 0.2;
  const rise = Math.min(1, t / attack);
  const decay = Math.exp(-Math.max(0, t - attack) / (seconds / 3));
  const tail = Math.min(1, (seconds - t) / 0.2); // end at exactly zero
  const env = amplitude * rise * decay * tail;
  const w = 2 * Math.PI;
  return [
    env * (0.6 * Math.sin(w * 3.1 * t) + 0.4 * Math.sin(w * 7.3 * t + 1)),
    env * (0.5 * Math.sin(w * 4.7 * t + 2) + 0.3 * Math.sin(w * 8.9 * t)),
    env * (0.7 * Math.sin(w * 5.3 * t + 0.5) + 0.3 * Math.sin(w * 6.1 * t + 3)),
  ];
}
