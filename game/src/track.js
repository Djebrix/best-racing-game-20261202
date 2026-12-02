// track.js — the Ember Circuit: an original closed-loop circuit.
// The centreline is a Catmull-Rom spline through hand-picked control points.
// Everything downstream (physics, AI, laps, rendering) works off the sampled
// centreline: each sample knows its position, tangent and curvature, and the
// total length of one lap.

export const TRACK_HALF_WIDTH = 72;

// Control points of the circuit, in world pixels. The shape is a lopsided
// kidney: a fast downhill kink, a tight hairpin at the south end, a
// double-apex S through the middle, and a long sweeping back straight.
const CONTROL_POINTS = [
  [520, 430], [880, 260], [1360, 290], [1780, 430], [2080, 700],
  [1960, 1020], [2060, 1330], [1720, 1560], [1220, 1510], [920, 1330],
  [620, 1420], [360, 1120], [300, 760], [390, 540],
];

const SAMPLE_COUNT = 720;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

/**
 * Sample the closed spline into evenly spaced points.
 * Returns { points, tangents, curvature, length, bounds } where points[i] is
 * [x, y], tangents[i] is a unit [x, y], curvature[i] is signed 1/px, and
 * length is the lap length in px. Index 0 is the start/finish line.
 */
export function buildTrack() {
  const n = CONTROL_POINTS.length;
  const raw = [];
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL_POINTS[(i - 1 + n) % n];
    const p1 = CONTROL_POINTS[i];
    const p2 = CONTROL_POINTS[(i + 1) % n];
    const p3 = CONTROL_POINTS[(i + 2) % n];
    const steps = Math.ceil(SAMPLE_COUNT / n);
    for (let s = 0; s < steps; s++) raw.push(catmullRom(p0, p1, p2, p3, s / steps));
  }
  // Resample to even spacing by walking the raw polyline.
  const points = [];
  const cum = [0];
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1];
    const b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[raw.length];
  const step = total / SAMPLE_COUNT;
  let seg = 0;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const target = i * step;
    while (seg < raw.length - 1 && cum[seg + 1] < target) seg++;
    const a = raw[seg];
    const b = raw[(seg + 1) % raw.length];
    const segLen = cum[seg + 1] - cum[seg] || 1;
    const f = (target - cum[seg]) / segLen;
    points.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  const tangents = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const a = points[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const b = points[(i + 1) % SAMPLE_COUNT];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    tangents.push([tx, ty]);
  }
  // Curvature needs the full tangent list, so it runs in its own pass.
  const curvature = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const [tx, ty] = tangents[i];
    const prev = tangents[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const dAngle = Math.atan2(tx * prev[1] - ty * prev[0], tx * prev[0] + ty * prev[1]);
    curvature.push(dAngle / step);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return {
    points, tangents, curvature,
    length: total,
    sampleCount: SAMPLE_COUNT,
    step,
    bounds: { minX, minY, maxX, maxY },
    startAngle: Math.atan2(tangents[0][1], tangents[0][0]),
  };
}

/**
 * Find the centreline sample nearest to (x, y). Starts the search from
 * `hint` (the caller's last known index) and walks outwards, so it stays
 * cheap and never jumps to the far side of the circuit.
 */
export function nearestSample(track, x, y, hint) {
  const n = track.sampleCount;
  let best = hint;
  let bestD = Infinity;
  const window = 48;
  for (let k = -window; k <= window; k++) {
    const i = (((hint + k) % n) + n) % n;
    const p = track.points[i];
    const d = (p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bestD) };
}

/** Signed lateral offset from the centreline at sample `index` (positive = left of travel). */
export function lateralOffset(track, index, x, y) {
  const p = track.points[index];
  const t = track.tangents[index];
  return (x - p[0]) * -t[1] + (y - p[1]) * t[0];
}

/** Point on the centreline `ahead` px ahead of sample `index`, with lateral `offset`. */
export function pointAhead(track, index, ahead, offset) {
  const n = track.sampleCount;
  const i = (((index + Math.round(ahead / track.step)) % n) + n) % n;
  const p = track.points[i];
  const t = track.tangents[i];
  return [p[0] - t[1] * offset, p[1] + t[0] * offset];
}

/** Worst |curvature| in the next `ahead` px after sample `index`. */
export function maxCurvatureAhead(track, index, ahead) {
  const n = track.sampleCount;
  const count = Math.max(1, Math.round(ahead / track.step));
  let worst = 0;
  for (let k = 0; k < count; k++) {
    const c = Math.abs(track.curvature[(index + k) % n]);
    if (c > worst) worst = c;
  }
  return worst;
}
