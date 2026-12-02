// laps.js — race state, lap counting, timing and positions.
// A lap only counts after the car passes all three checkpoints (25%, 50%,
// 75% of the lap) and then crosses the start/finish line, so cutting a
// corner can never steal a lap. Positions come from total distance raced.

export const TOTAL_LAPS = 3;
export const CHECKPOINTS = [0.25, 0.5, 0.75];

export function createRace(track, cars) {
  return {
    track,
    cars,
    phase: 'title', // title | countdown | racing | finished
    countdown: 0,
    countdownStep: -1,
    raceTime: 0,
    message: '',
    messageUntil: 0,
    results: [], // finish order: { name, color, time }
  };
}

/** Put every car on the start grid, staggered in two columns behind the line. */
export function resetGrid(race) {
  const track = race.track;
  race.cars.forEach((car, i) => {
    const row = Math.floor(i / 2);
    const col = i % 2;
    const back = 30 + row * 62;
    const idx = (((Math.round(-back / track.step)) % track.sampleCount) + track.sampleCount) % track.sampleCount;
    const p = track.points[idx];
    const t = track.tangents[idx];
    const lat = col === 0 ? -34 : 34;
    car.x = p[0] - t[1] * lat;
    car.y = p[1] + t[0] * lat;
    car.angle = Math.atan2(t[1], t[0]);
    car.vx = 0; car.vy = 0; car.speed = 0;
    car.sample = idx;
    car.lap = 1;
    car.progress = 0;
    car.totalProgress = 0;
    car.finished = false;
    car.finishTime = null;
    car.bestLap = null;
    car.lastLap = null;
    car.lapStart = 0;
    car.checkpoints = [false, false, false];
    car.offTrack = false;
    car._prevSample = idx;
    car._prevProgress = null;
    car.scraping = false;
  });
  race.raceTime = 0;
  race.results = [];
}

/** Advance one car's lap state from its centreline sample. Returns 'lap' on a completed lap. */
export function updateLap(car, track, now) {
  const s = car.sample / track.sampleCount;
  for (let c = 0; c < CHECKPOINTS.length; c++) {
    if (!car.checkpoints[c] && s >= CHECKPOINTS[c] - 0.02 && s < CHECKPOINTS[c] + 0.2) {
      car.checkpoints[c] = true;
    }
  }
  // Crossing the line: sample wraps from the end of the lap back to ~0.
  const crossed = car.sample < 24 && car._prevSample > track.sampleCount - 24;
  car._prevSample = car.sample;
  if (!crossed) return null;
  if (!car.checkpoints.every(Boolean)) return null;
  car.checkpoints = [false, false, false];
  const lapTime = now - car.lapStart;
  car.lapStart = now;
  car.lastLap = lapTime;
  if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
  car.lap += 1;
  return 'lap';
}

/** Recompute each car's progress along the lap and total race distance. */
export function updateProgress(race) {
  for (const car of race.cars) {
    const s = car.sample * race.track.step;
    const prev = car._prevProgress ?? s;
    let delta = s - prev;
    if (delta < -race.track.length / 2) delta += race.track.length;
    if (delta > race.track.length / 2) delta -= race.track.length;
    car._prevProgress = s;
    car.progress = (car.progress + delta + race.track.length) % race.track.length;
    car.totalProgress = (car.lap - 1) * race.track.length + car.progress;
  }
}

/** Cars sorted by race position, leader first. */
export function raceOrder(race) {
  return [...race.cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
}

export function formatTime(seconds) {
  if (seconds === null || seconds === undefined || !isFinite(seconds)) return '--:--.---';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

export function kmh(pxPerSecond) {
  // The cars run at ~640 px/s flat out; call that 212 km/h.
  return Math.round((pxPerSecond / 640) * 212);
}
