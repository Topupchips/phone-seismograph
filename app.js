import { GravityRemover, StaLta, syntheticShake } from './seismo.js';

const $ = (id) => document.getElementById(id);
const ui = {
  source: $('source'), banner: $('banner'), bannerText: $('bannerText'),
  bannerSub: $('bannerSub'), now: $('now'), peak: $('peak'), ratio: $('ratio'),
  trigAt: $('trigAt'), trace: $('trace'), ratioFill: $('ratioFill'),
  ratioMark: $('ratioMark'), sens: $('sens'), sensOut: $('sensOut'),
  start: $('start'), simulate: $('simulate'), reset: $('reset'),
  clear: $('clear'), events: $('events'),
};

const WINDOW_SECONDS = 20; // how much history the trace shows
const MAX_SAMPLES = 4096;

const state = {
  running: false,
  source: 'off', // off | sensor | simulated
  gravity: new GravityRemover(0.3),
  detector: new StaLta(),
  lastStamp: null,
  sensorSamples: 0,
  now: 0, shown: 0, peak: 0, ratio: 0, triggered: false,
  burstStart: null, // performance.now() when Simulate was pressed
  // Ring buffer of the trace: time (s), value, and whether it was triggered.
  t: new Float64Array(MAX_SAMPLES),
  v: new Float32Array(MAX_SAMPLES),
  trig: new Uint8Array(MAX_SAMPLES),
  head: 0, count: 0,
  events: [],
  eventStartWall: null,
  fakeTimer: null,
  wakeLock: null,
  scale: 0.2,
};
window.__seis = state; // handy for debugging in the console

// Slider 1..10 -> STA/LTA trigger threshold. More sensitive = lower ratio.
function applySensitivity() {
  const s = Number(ui.sens.value);
  const on = 12 - s; // 11 (hard to trigger) down to 2 (jumpy)
  state.detector.on = on;
  ui.trigAt.textContent = on.toFixed(1);
  ui.sensOut.textContent = s <= 5 ? 'low' : s <= 8 ? 'medium' : 'high';
}

// Every reading goes through here, real or simulated.
// ax, ay, az: acceleration including gravity, m/s^2. stampMs: when.
function addSample(ax, ay, az, stampMs) {
  let dt = state.lastStamp === null ? 1 / 60 : (stampMs - state.lastStamp) / 1000;
  state.lastStamp = stampMs;
  if (!(dt > 0)) return;
  if (dt > 0.25) dt = 0.25; // tab was asleep, do not treat the gap as real

  if (state.burstStart !== null) {
    const bt = (performance.now() - state.burstStart) / 1000;
    if (bt > 3) state.burstStart = null;
    else {
      const s = syntheticShake(bt, 3, 1.2);
      ax += s[0]; ay += s[1]; az += s[2];
    }
  }

  const m = state.gravity.step(ax, ay, az, dt); // gravity removed
  const out = state.detector.step(m, dt); // STA/LTA trigger
  state.now = m;
  state.ratio = out.ratio;
  state.triggered = out.triggered;
  if (m > state.peak) state.peak = m;

  const i = state.head;
  state.t[i] = stampMs / 1000;
  state.v[i] = m;
  state.trig[i] = out.triggered ? 1 : 0;
  state.head = (i + 1) % MAX_SAMPLES;
  if (state.count < MAX_SAMPLES) state.count++;

  if (out.started) state.eventStartWall = new Date();
  if (out.ended) logEvent(out.ended);
}

function logEvent(ev) {
  state.events.unshift({
    when: state.eventStartWall || new Date(),
    peak: ev.peak, duration: ev.duration,
  });
  if (state.events.length > 50) state.events.pop();
  renderLog();
}

function renderLog() {
  ui.events.textContent = '';
  if (!state.events.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Nothing yet. Tap the table.';
    ui.events.appendChild(li);
    return;
  }
  for (const e of state.events) {
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = e.when.toLocaleTimeString();
    const p = document.createElement('span');
    p.className = 'p';
    p.textContent = 'peak ' + e.peak.toFixed(2) + ' m/s\u00b2';
    const d = document.createElement('span');
    d.className = 't';
    d.textContent = e.duration.toFixed(1) + ' s';
    li.append(t, p, d);
    ui.events.appendChild(li);
  }
}

// ---------- sources ----------

function onMotion(e) {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x === null || a.y === null || a.z === null) return;
  if (state.source !== 'sensor') {
    stopFake();
    state.source = 'sensor';
    resetSignal();
  }
  state.sensorSamples++;
  // performance.now() rather than e.timeStamp: older browsers disagree on
  // what timeStamp counts from.
  addSample(a.x, a.y, a.z, performance.now());
}

// No motion sensor (desktop, or permission denied): feed a quiet fake
// signal so the page still does something and Simulate works.
function startFake() {
  if (state.fakeTimer) return;
  state.source = 'simulated';
  resetSignal();
  const noise = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 0.02;
  state.fakeTimer = setInterval(() => {
    addSample(noise(), noise(), 9.81 + noise(), performance.now());
  }, 1000 / 60);
}

function stopFake() {
  if (state.fakeTimer) clearInterval(state.fakeTimer);
  state.fakeTimer = null;
}

function resetSignal() {
  state.gravity = new GravityRemover(0.3);
  state.detector.reset();
  state.lastStamp = null;
  state.head = 0;
  state.count = 0;
  state.now = 0;
  state.ratio = 0;
  state.triggered = false;
}

async function start() {
  if (state.running) return;
  let problem = '';
  try {
    // iOS Safari only gives motion data after a tap and a permission prompt.
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const answer = await DeviceMotionEvent.requestPermission();
      if (answer !== 'granted') problem = 'Motion permission was denied.';
    } else if (typeof DeviceMotionEvent === 'undefined') {
      problem = window.isSecureContext ? 'This browser has no motion sensor API.' : 'Motion sensors need https.';
    }
  } catch (err) {
    problem = 'Could not ask for motion permission.';
  }
  state.running = true;
  state.problem = problem;
  if (!problem) window.addEventListener('devicemotion', onMotion);
  ui.start.textContent = 'Running';
  ui.start.disabled = true;
  ui.simulate.disabled = false;
  ui.reset.disabled = false;
  // If no real readings show up quickly, fall back to the fake signal.
  setTimeout(() => { if (state.source === 'off') startFake(); }, problem ? 0 : 1200);
  keepAwake();
}

async function keepAwake() {
  try {
    if ('wakeLock' in navigator) state.wakeLock = await navigator.wakeLock.request('screen');
  } catch (err) { /* not allowed, fine */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.running) keepAwake();
});

ui.start.onclick = start;
ui.simulate.onclick = () => { state.burstStart = performance.now(); };
ui.reset.onclick = () => { state.peak = 0; };
ui.clear.onclick = () => { state.events = []; renderLog(); };
ui.sens.oninput = applySensitivity;
applySensitivity();

// ---------- drawing ----------

function fit(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return dpr;
}

const CALM = '#5fd0a5';
const ALERT = '#ff5a4f';

function drawTrace() {
  const c = ui.trace;
  const dpr = fit(c);
  const g = c.getContext('2d');
  const W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  const mid = H / 2;

  // Gather the visible window into per-pixel-column maxima.
  const cols = Math.floor(W / (2 * dpr));
  const colMax = new Float32Array(cols);
  const colTrig = new Uint8Array(cols);
  const tNow = performance.now() / 1000;
  let visMax = 0;
  for (let n = 0; n < state.count; n++) {
    const i = (state.head - 1 - n + MAX_SAMPLES) % MAX_SAMPLES;
    const age = tNow - state.t[i];
    if (age > WINDOW_SECONDS) break;
    const col = cols - 1 - Math.floor((age / WINDOW_SECONDS) * cols);
    if (col < 0 || col >= cols) continue;
    if (state.v[i] > colMax[col]) colMax[col] = state.v[i];
    if (state.trig[i]) colTrig[col] = 1;
    if (state.v[i] > visMax) visMax = state.v[i];
  }

  // Auto scale, eased so the trace does not jump around.
  const target = Math.max(0.2, visMax * 1.15);
  state.scale += (target - state.scale) * (target > state.scale ? 0.5 : 0.05);
  const yPer = (mid - 8 * dpr) / state.scale;

  // Grid: centre line and scale label.
  g.strokeStyle = 'rgba(135,148,160,0.25)';
  g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();
  g.setLineDash([4 * dpr, 6 * dpr]);
  for (const s of [-1, 1]) {
    g.beginPath(); g.moveTo(0, mid + s * state.scale * yPer); g.lineTo(W, mid + s * state.scale * yPer); g.stroke();
  }
  g.setLineDash([]);
  g.fillStyle = 'rgba(135,148,160,0.9)';
  g.font = `${11 * dpr}px system-ui, sans-serif`;
  g.fillText(`\u00b1${state.scale.toFixed(2)} m/s\u00b2`, 8 * dpr, 16 * dpr);
  g.textAlign = 'right';
  g.fillText(`last ${WINDOW_SECONDS} s`, W - 8 * dpr, 16 * dpr);
  g.textAlign = 'left';

  // The trace: shaking strength mirrored around the centre line, the way a
  // seismogram swings both ways. Red where the trigger was on.
  const cw = W / cols;
  for (let x = 0; x < cols; x++) {
    const h = Math.max(dpr * 0.75, colMax[x] * yPer);
    g.fillStyle = colTrig[x] ? ALERT : CALM;
    g.fillRect(x * cw, mid - h, Math.max(1, cw - dpr * 0.5), h * 2);
  }
}

function drawNumbers() {
  // Ease the big number a little so it is readable, not a blur.
  state.shown += (state.now - state.shown) * 0.3;
  ui.now.textContent = state.shown.toFixed(3);
  ui.peak.textContent = state.peak.toFixed(3);
  ui.ratio.textContent = state.ratio.toFixed(1);

  const on = state.detector.on;
  const full = on * 2; // the bar spans 0 .. 2x threshold, mark in the middle
  ui.ratioFill.style.width = Math.min(100, (state.ratio / full) * 100).toFixed(1) + '%';
  ui.ratioFill.className = state.triggered ? 'alert' : '';

  if (!state.running) return;
  const label = state.source === 'sensor' ? 'sensor: live'
    : state.source === 'simulated' ? 'sensor: none, simulated signal' : 'sensor: waiting';
  ui.source.textContent = label;

  const cls = state.triggered ? 'alert' : 'calm';
  if (!ui.banner.classList.contains(cls)) ui.banner.className = 'banner ' + cls;
  if (state.triggered) {
    ui.bannerText.textContent = 'SHAKE DETECTED';
    const ev = state.detector.event;
    ui.bannerSub.textContent = ev ? `peak ${ev.peak.toFixed(2)} m/s\u00b2` : '';
  } else if (state.detector.time < state.detector.warmupSeconds) {
    ui.bannerText.textContent = 'SETTLING';
    ui.bannerSub.textContent = 'Learning what quiet looks like';
  } else {
    ui.bannerText.textContent = 'LISTENING';
    ui.bannerSub.textContent = state.source === 'simulated'
      ? (state.problem || 'No motion sensor here.') + ' Press Simulate shake.'
      : 'Tap the table or stomp nearby';
  }
}

function loop() {
  drawTrace();
  drawNumbers();
  requestAnimationFrame(loop);
}
loop();
