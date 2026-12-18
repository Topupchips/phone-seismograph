import test from 'node:test';
import assert from 'node:assert/strict';
import { HighPass, GravityRemover, StaLta, syntheticShake } from '../seismo.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => (r() + r() + r() + r() - 2) * 1.732;

test('high-pass removes a constant (gravity)', () => {
  const hp = new HighPass(0.3);
  let y = 0;
  for (let i = 0; i < 600; i++) y = hp.step(9.81, 1 / 60);
  assert.ok(Math.abs(y) < 1e-6, `got ${y}`);
});

test('high-pass forgets a sudden step within a few seconds', () => {
  const hp = new HighPass(0.3);
  hp.step(0, 1 / 60);
  let y = 0;
  for (let i = 0; i < 60 * 5; i++) y = hp.step(9.81, 1 / 60);
  assert.ok(Math.abs(y) < 0.01, `still ${y} after 5 s`);
});

test('high-pass passes 5 Hz shaking almost untouched', () => {
  const hp = new HighPass(0.3);
  let peak = 0;
  for (let i = 0; i < 600; i++) {
    const t = i / 100;
    const y = hp.step(9.81 + Math.sin(2 * Math.PI * 5 * t), 1 / 100);
    if (t > 3) peak = Math.max(peak, Math.abs(y));
  }
  console.log(`5 Hz gain: ${peak.toFixed(3)}`);
  assert.ok(peak > 0.95 && peak < 1.02);
});

test('gravity is removed in any orientation', () => {
  for (const g of [[0, 0, 9.81], [9.81, 0, 0], [5.66, -5.66, 5.66]]) {
    const gr = new GravityRemover();
    let m = 0;
    for (let i = 0; i < 300; i++) m = gr.step(g[0], g[1], g[2], 1 / 60);
    assert.ok(m < 1e-6);
  }
});

// Quiet phone on a table, then a burst of shaking, then quiet again.
function scenario({ rate, noise, burstAt, seed, jitter = 0, on = 4 }) {
  const r = rng(seed);
  const gr = new GravityRemover();
  const det = new StaLta({ on });
  const events = [];
  const starts = [];
  let t = 0;
  let maxQuietRatio = 0;
  let maxBurstRatio = 0;
  while (t < burstAt + 15) {
    const dt = (1 / rate) * (1 + jitter * (r() - 0.5));
    t += dt;
    const s = syntheticShake(t - burstAt, 3, 1.2);
    // Phone lying tilted, so gravity is spread over the axes.
    const m = gr.step(
      1.2 + noise * gauss(r) + s[0],
      -0.8 + noise * gauss(r) + s[1],
      9.7 + noise * gauss(r) + s[2],
      dt,
    );
    const out = det.step(m, dt);
    if (t < burstAt) maxQuietRatio = Math.max(maxQuietRatio, out.ratio);
    else maxBurstRatio = Math.max(maxBurstRatio, out.ratio);
    if (out.started) starts.push(t);
    if (out.ended) events.push(out.ended);
  }
  return { starts, events, maxQuietRatio, maxBurstRatio };
}

test('quiet noise then a burst: triggers on the burst, not before', () => {
  const burstAt = 20;
  const res = scenario({ rate: 60, noise: 0.02, burstAt, seed: 1 });
  // Also right after warm-up, when the long-term average is still young.
  const early = scenario({ rate: 60, noise: 0.02, burstAt: 4, seed: 2, on: 6 });
  assert.equal(early.starts.length, 1, 'early burst with a stricter threshold');
  console.log(`trigger at t=${res.starts[0]?.toFixed(2)} s (burst starts at ${burstAt} s), ` +
    `peak ${res.events[0]?.peak.toFixed(2)} m/s^2, duration ${res.events[0]?.duration.toFixed(2)} s, ` +
    `highest STA/LTA while quiet ${res.maxQuietRatio.toFixed(2)}, during burst ${res.maxBurstRatio.toFixed(1)}`);
  assert.equal(res.starts.length, 1, 'exactly one trigger');
  assert.ok(res.starts[0] >= burstAt, 'no trigger before the burst');
  assert.ok(res.starts[0] < burstAt + 0.5, 'triggers within 0.5 s of the burst starting');
  assert.equal(res.events.length, 1, 'the event ends');
  assert.ok(res.events[0].peak > 0.6 && res.events[0].peak < 2.5);
  assert.ok(res.events[0].duration > 1 && res.events[0].duration < 8);
  assert.ok(res.maxQuietRatio < 2);
  assert.ok(res.maxBurstRatio > 8, 'clear margin over the threshold of 4');
});

test('works at different sensor rates and with jittery timing', () => {
  for (const rate of [30, 60, 100]) {
    const res = scenario({ rate, noise: 0.02, burstAt: 15, seed: rate, jitter: 0.6 });
    console.log(`${rate} Hz: trigger at ${res.starts[0]?.toFixed(2)} s, quiet max ratio ${res.maxQuietRatio.toFixed(2)}`);
    assert.equal(res.starts.length, 1);
    assert.ok(res.starts[0] >= 15 && res.starts[0] < 15.5);
  }
});

test('no false triggers in 10 minutes of quiet noise, noisy and near-silent sensors', () => {
  for (const noise of [0.0005, 0.02, 0.08]) {
    const r = rng(99);
    const gr = new GravityRemover();
    const det = new StaLta();
    let triggers = 0;
    let maxRatio = 0;
    for (let i = 0; i < 60 * 600; i++) {
      const m = gr.step(noise * gauss(r), noise * gauss(r), 9.81 + noise * gauss(r), 1 / 60);
      const out = det.step(m, 1 / 60);
      if (out.started) triggers++;
      maxRatio = Math.max(maxRatio, out.ratio);
    }
    console.log(`noise ${noise} m/s^2: ${triggers} triggers, max ratio ${maxRatio.toFixed(2)}`);
    assert.equal(triggers, 0);
  }
});

test('higher threshold ignores a small bump that the default catches', () => {
  const run = (on) => {
    const r = rng(5);
    const gr = new GravityRemover();
    const det = new StaLta({ on });
    let triggers = 0;
    for (let i = 0; i < 60 * 30; i++) {
      const t = i / 60;
      const s = syntheticShake(t - 15, 2, 0.5);
      const m = gr.step(0.02 * gauss(r) + s[0], 0.02 * gauss(r) + s[1], 9.81 + 0.02 * gauss(r) + s[2], 1 / 60);
      if (det.step(m, 1 / 60).started) triggers++;
    }
    return triggers;
  };
  assert.equal(run(3), 1);
  assert.equal(run(10), 0);
});

test('a lasting rise in background noise is learned, not alarmed on forever', () => {
  const r = rng(11);
  const gr = new GravityRemover();
  const det = new StaLta();
  let triggers = 0;
  let ratio = 0;
  for (let i = 0; i < 60 * 180; i++) {
    const noise = i < 60 * 20 ? 0.02 : 0.2; // washing machine switches on
    const m = gr.step(noise * gauss(r), noise * gauss(r), 9.81 + noise * gauss(r), 1 / 60);
    const out = det.step(m, 1 / 60);
    if (out.started) triggers++;
    ratio = out.ratio;
  }
  console.log(`noise x10 step: ${triggers} trigger(s), final ratio ${ratio.toFixed(2)}`);
  assert.ok(triggers <= 1);
  assert.ok(ratio > 0.6 && ratio < 1.6);
});
