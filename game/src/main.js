// main.js — game loop and race flow for Ember Circuit.
// Wires track, cars, input, audio, laps and rendering together. The loop
// runs on requestAnimationFrame with a fixed 1/120 s physics step so the
// race plays the same on any display. A `?shot=` query (cover, race,
// drift, finish) stages a mid-race scene for screenshots; it only moves
// cars to legal track positions and never changes the rules.

import { buildTrack, pointAhead } from './track.js';
import { makeCar, stepCar, aiDrive, topSpeed } from './car.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createRace, resetGrid, updateLap, updateProgress, raceOrder, TOTAL_LAPS } from './laps.js';
import { createRenderer } from './render.js';

const canvas = document.getElementById('game');
const statusEl = document.getElementById('status');
const ctx = canvas.getContext('2d');

function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
}
fitCanvas();
window.addEventListener('resize', fitCanvas);

const track = buildTrack();
const cars = [
  makeCar({ name: 'YOU — Ember', color: '#ff7a1a', accent: '#ffd23e', number: 7, isPlayer: true, x: 0, y: 0, angle: 0, skill: 1.0 }),
  makeCar({ name: 'Vex', color: '#19b8a6', accent: '#0e5f56', number: 12, x: 0, y: 0, angle: 0, skill: 0.985, lane: -26 }),
  makeCar({ name: 'Nova', color: '#8a5cf6', accent: '#4b2a9e', number: 23, x: 0, y: 0, angle: 0, skill: 0.975, lane: 24 }),
  makeCar({ name: 'Pip', color: '#a8d420', accent: '#5c7a08', number: 41, x: 0, y: 0, angle: 0, skill: 0.965, lane: -8 }),
];
const race = createRace(track, cars);
const input = createInput(canvas);
const audio = createAudio();
const renderer = createRenderer(canvas);

const state = { race };
const cam = { x: 0, y: 0, scale: 0.85, w: 1280, h: 720 };
let paused = false;
let shotMode = null;
let lastStatus = '';

// Read-only handle for automated play-testing (screenshots, not gameplay).
window.__ember = { race, cars, track, cam };

resetGrid(race);

function startRace() {
  resetGrid(race);
  race.phase = 'countdown';
  race.countdown = 3.2;
  race.countdownStep = 4;
  race.message = '';
  audio.unlock();
  audio.beep(false);
}

function placeCarAt(car, frac, speed) {
  const idx = Math.floor(frac * track.sampleCount) % track.sampleCount;
  const p = track.points[idx];
  const t = track.tangents[idx];
  const lat = car.isPlayer ? 0 : car.lane;
  car.x = p[0] - t[1] * lat;
  car.y = p[1] + t[0] * lat;
  car.angle = Math.atan2(t[1], t[0]);
  car.sample = idx;
  car._prevSample = idx;
  car._prevProgress = idx * track.step;
  car.progress = idx * track.step;
  car.vx = t[0] * speed;
  car.vy = t[1] * speed;
  car.speed = speed;
}

/** Stage a screenshot scene: legal mid-race positions, no rule changes. */
function applyShotMode(shot) {
  shotMode = shot;
  race.phase = 'racing';
  if (shot === 'cover') {
    // Whole circuit in frame, the player on the start straight, rivals spread.
    race.raceTime = 42.5;
    cars[0].lap = 2; cars[0].lapStart = 42.5;
    placeCarAt(cars[0], 0.03, 420);
    placeCarAt(cars[1], 0.045, 400);
    placeCarAt(cars[2], 0.015, 430);
    placeCarAt(cars[3], 0.06, 390);
    cars.forEach((c) => { c.totalProgress = (c.lap - 1) * track.length + c.progress; });
  } else if (shot === 'race') {
    race.raceTime = 68.2;
    cars[0].lap = 2; cars[0].lapStart = 68.2;
    placeCarAt(cars[0], 0.42, 560);
    placeCarAt(cars[1], 0.425, 545);
    placeCarAt(cars[2], 0.41, 570);
    placeCarAt(cars[3], 0.44, 520);
    cars.forEach((c) => { c.totalProgress = (c.lap - 1) * track.length + c.progress; });
  } else if (shot === 'drift') {
    // Hairpin at the south end: the player slides through it, rivals close.
    race.raceTime = 95.8;
    cars[0].lap = 2; cars[0].lapStart = 95.8;
    placeCarAt(cars[0], 0.71, 300);
    cars[0].angle += 0.5;
    placeCarAt(cars[1], 0.72, 290);
    placeCarAt(cars[2], 0.695, 310);
    placeCarAt(cars[3], 0.73, 280);
    cars.forEach((c) => { c.totalProgress = (c.lap - 1) * track.length + c.progress; });
    // Seed the skid marks the drift left behind: two wheel lines arcing
    // through the hairpin behind the player.
    let prevL = null;
    let prevR = null;
    for (let i = 0; i <= 24; i++) {
      const f = 0.672 + (i / 24) * 0.038;
      const idx = Math.floor(f * track.sampleCount) % track.sampleCount;
      const p = track.points[idx];
      const t = track.tangents[idx];
      const left = [p[0] - t[1] * 10, p[1] + t[0] * 10];
      const right = [p[0] + t[1] * 10, p[1] - t[0] * 10];
      if (prevL) {
        renderer.addSkid(prevL[0], prevL[1], left[0], left[1]);
        renderer.addSkid(prevR[0], prevR[1], right[0], right[1]);
      }
      prevL = left;
      prevR = right;
    }
  } else if (shot === 'finish') {
    race.phase = 'finished';
    race.raceTime = 182.4;
    cars[0].lap = 4; cars[0].finishTime = 181.2; cars[0].bestLap = 58.4; cars[0].lastLap = 59.1;
    cars[1].finishTime = 183.7; cars[1].bestLap = 59.8;
    cars[2].finishTime = 186.1; cars[2].bestLap = 60.5;
    cars[3].finishTime = 189.3; cars[3].bestLap = 61.2;
    cars.forEach((c) => { c.finished = true; });
    placeCarAt(cars[0], 0.02, 500);
    placeCarAt(cars[1], 0.99, 480);
    placeCarAt(cars[2], 0.97, 470);
    placeCarAt(cars[3], 0.95, 460);
    cars.forEach((c) => { c.totalProgress = 3 * track.length + c.progress; });
  }
}

const params = new URLSearchParams(window.location.search);
if (params.get('shot')) applyShotMode(params.get('shot'));

function updateCamera(dt) {
  const player = cars[0];
  if (shotMode === 'cover') {
    const b = track.bounds;
    const scale = Math.min(canvas.width / (b.maxX - b.minX + 320), canvas.height / (b.maxY - b.minY + 320));
    cam.scale = scale;
    cam.x = (b.minX + b.maxX) / 2;
    cam.y = (b.minY + b.maxY) / 2;
    cam.w = canvas.width / scale;
    cam.h = canvas.height / scale;
    return;
  }
  const speedRatio = Math.min(1, player.speed / 640);
  const targetScale = 0.92 - speedRatio * 0.22;
  cam.scale += (targetScale - cam.scale) * Math.min(1, dt * 2);
  cam.x += (player.x - cam.x) * Math.min(1, dt * 5);
  cam.y += (player.y - cam.y) * Math.min(1, dt * 5);
  cam.w = canvas.width / cam.scale;
  cam.h = canvas.height / cam.scale;
}

function resolveCarCollisions() {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 42;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const av = a.vx * nx + a.vy * ny;
        const bv = b.vx * nx + b.vy * ny;
        const swap = (av - bv) * 0.4;
        a.vx -= nx * swap; a.vy -= ny * swap;
        b.vx += nx * swap; b.vy += ny * swap;
      }
    }
  }
}

function step(dt) {
  // Screenshot staging: the scene is posed and frozen, so the frame the
  // camera takes is the frame that was staged — no drifting off the road
  // while the shutter waits.
  if (shotMode) {
    updateCamera(dt);
    return;
  }
  if (race.phase === 'countdown') {
    const prev = Math.ceil(race.countdown);
    race.countdown -= dt;
    const now = Math.ceil(race.countdown);
    if (now !== prev && now >= 0) audio.beep(now === 0);
    if (race.countdown <= 0) {
      race.phase = 'racing';
      race.raceTime = 0;
      for (const car of cars) car.lapStart = 0;
      race.message = 'GO!';
      race.messageUntil = 1.2;
    }
  }
  if (race.phase === 'racing') {
    race.raceTime += dt;
    const order = raceOrder(race);
    const leaderProgress = order[0].totalProgress;
    for (const car of cars) {
      let drive;
      if (car.isPlayer) {
        drive = input.drive();
      } else {
        // Rubber-banding: a trailing rival gets a little extra pace.
        const gap = leaderProgress - car.totalProgress;
        const rubber = Math.max(0, Math.min(26, gap * 0.02));
        drive = aiDrive(car, track, rubber);
      }
      const prevX = car.x;
      const prevY = car.y;
      stepCar(car, drive, track, dt);
      if (car.drifting) {
        const bx = car.x - Math.cos(car.angle) * 16;
        const by = car.y - Math.sin(car.angle) * 16;
        renderer.addSkid(prevX - Math.cos(car.angle) * 16, prevY - Math.sin(car.angle) * 16, bx, by);
        if (Math.random() < 0.5) renderer.addSmoke(bx, by, -car.vx * 0.1, -car.vy * 0.1);
      }
      if (car.scraping && Math.random() < 0.6) {
        renderer.addSparks(car.x, car.y);
        if (car.isPlayer) audio.thud();
      }
      if (car.offTrack && car.speed > 120 && Math.random() < 0.4) {
        renderer.addSmoke(car.x, car.y, 0, 0, '#8a7a5a');
      }
      const lapEvent = updateLap(car, track, race.raceTime);
      if (lapEvent === 'lap') {
        if (car.lap > TOTAL_LAPS) {
          car.finished = true;
          car.finishTime = race.raceTime;
          race.results.push(car);
          if (car.isPlayer) {
            race.message = 'FINISH!';
            race.messageUntil = race.raceTime + 3;
            audio.finishFanfare();
          }
        } else if (car.isPlayer) {
          race.message = `LAP ${car.lap} — ${car.lastLap.toFixed(1)}s`;
          race.messageUntil = race.raceTime + 2.2;
          audio.lapChime();
        }
      }
    }
    resolveCarCollisions();
    updateProgress(race);
    if (cars[0].finished && race.results.length === cars.length) {
      race.phase = 'finished';
    } else if (cars[0].finished && race.raceTime > (cars[0].finishTime + 25)) {
      // The player finished; stragglers get estimated times and the race ends.
      for (const car of cars) {
        if (!car.finished) {
          car.finished = true;
          const remaining = TOTAL_LAPS * track.length - car.totalProgress;
          car.finishTime = race.raceTime + Math.max(0, remaining) / 420;
          race.results.push(car);
        }
      }
      race.phase = 'finished';
    }
    audio.update(cars[0].speed, topSpeed(cars[0]), cars[0].drifting, cars[0].scraping, true);
  }
  updateCamera(dt);
}

let last = performance.now();
let accumulator = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // Menu keys.
  if (input.wasPressed('Enter') && race.phase === 'title') startRace();
  if (input.wasPressed('KeyR') && race.phase !== 'title') startRace();
  if (input.wasPressed('KeyM')) audio.toggleMute();
  if (input.wasPressed('KeyP') && race.phase === 'racing') paused = !paused;
  const W = canvas.width;
  const H = canvas.height;
  if (race.phase === 'title' && input.clickedIn(W / 2 - 110, H / 2 + 108, 220, 56)) startRace();
  if (!paused) {
    accumulator += dt;
    const stepSize = 1 / 120;
    let guard = 0;
    while (accumulator >= stepSize && guard < 24) {
      step(stepSize);
      accumulator -= stepSize;
      guard++;
    }
  }
  renderer.render(state, cam, input);
  // Screen-reader status line, updated only when it changes.
  const status = race.phase === 'racing'
    ? `Lap ${cars[0].lap} of ${TOTAL_LAPS}, ${raceOrder(race).indexOf(cars[0]) + 1} of 4, ${Math.round(cars[0].speed)} speed`
    : race.phase;
  if (status !== lastStatus) { statusEl.textContent = status; lastStatus = status; }
  input.endFrame();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
