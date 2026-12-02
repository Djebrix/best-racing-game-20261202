// car.js — arcade car physics shared by the player and the AI rivals.
// A car is a point with a heading and a velocity vector. Steering rotates
// the heading; the velocity is split into forward and lateral parts every
// step and the lateral part is damped hard (grip) or softly (handbrake
// drift). Grass off the racing line drags the car and caps its speed.

import { nearestSample, lateralOffset, pointAhead, maxCurvatureAhead, TRACK_HALF_WIDTH } from './track.js';

export const CAR_LENGTH = 44;
export const CAR_WIDTH = 22;

export function makeCar(opts) {
  return {
    name: opts.name,
    color: opts.color,
    accent: opts.accent,
    number: opts.number,
    isPlayer: !!opts.isPlayer,
    x: opts.x, y: opts.y,
    angle: opts.angle,
    vx: 0, vy: 0,
    speed: 0,
    sample: opts.sample || 0,
    offTrack: false,
    drifting: false,
    boosting: false,
    boost: 1.0,          // boost meter, 0..1
    lap: 1,
    progress: 0,         // distance along the lap, px (0..track.length)
    totalProgress: 0,    // laps * length + progress, for race positions
    finished: false,
    finishTime: null,
    bestLap: null,
    lastLap: null,
    lapStart: 0,
    checkpoints: [false, false, false],
    steerVisual: 0,      // smoothed steering, for the drawn front wheels
    skill: opts.skill ?? 1.0,
    lane: opts.lane ?? 0, // AI lateral offset from the centreline
    spin: 0,             // visual yaw wobble after a wall scrape
  };
}

const ENGINE_ACCEL = 560;      // px/s^2 at full throttle
const BRAKE_DECEL = 900;
const REVERSE_ACCEL = 320;
const DRAG = 0.55;             // quadratic-ish drag coefficient
const GRIP = 9.0;              // lateral velocity damping per second
const DRIFT_GRIP = 2.2;        // lateral damping while handbraking
const STEER_RATE = 2.6;        // rad/s at low speed
const GRASS_DRAG = 2.4;        // extra drag multiplier off the asphalt
const GRASS_TOP_SPEED = 300;
const BOOST_ACCEL = 700;
const BOOST_DRAIN = 0.45;      // meter per second while boosting
const BOOST_REGEN = 0.06;

export function topSpeed(car) {
  let top = 640 * car.skill;
  if (car.offTrack) top = Math.min(top, GRASS_TOP_SPEED);
  return top;
}

/**
 * Step one car for `dt` seconds.
 * `drive` is { throttle: -1..1, steer: -1..1, brake, handbrake, boost }.
 * Returns nothing; mutates the car. `track` supplies the surface checks.
 */
export function stepCar(car, drive, track, dt) {
  const fwdX = Math.cos(car.angle);
  const fwdY = Math.sin(car.angle);
  const rightX = -fwdY;
  const rightY = fwdX;
  let vFwd = car.vx * fwdX + car.vy * fwdY;
  let vLat = car.vx * rightX + car.vy * rightY;

  // Steering: sharper at low speed, gentler flat-out, and dead when stopped.
  const speedFactor = Math.min(1, Math.abs(vFwd) / 220);
  const steerAuthority = STEER_RATE * (0.35 + 0.65 * (1 - Math.min(1, Math.abs(vFwd) / 640)));
  car.angle += drive.steer * steerAuthority * speedFactor * dt * Math.sign(vFwd || 1);
  car.steerVisual += (drive.steer - car.steerVisual) * Math.min(1, dt * 10);

  const nfwdX = Math.cos(car.angle);
  const nfwdY = Math.sin(car.angle);
  vFwd = car.vx * nfwdX + car.vy * nfwdY;
  vLat = car.vx * -nfwdY + car.vy * nfwdX;

  // Longitudinal force.
  if (drive.throttle > 0) vFwd += ENGINE_ACCEL * drive.throttle * dt;
  if (drive.throttle < 0) vFwd += REVERSE_ACCEL * drive.throttle * dt;
  if (drive.brake) vFwd -= Math.sign(vFwd) * BRAKE_DECEL * dt;
  car.boosting = false;
  if (drive.boost && car.boost > 0.05 && vFwd > 60) {
    vFwd += BOOST_ACCEL * dt;
    car.boost = Math.max(0, car.boost - BOOST_DRAIN * dt);
    car.boosting = true;
  } else {
    car.boost = Math.min(1, car.boost + BOOST_REGEN * dt);
  }

  // Drag and the top-speed ceiling.
  const drag = DRAG * (car.offTrack ? GRASS_DRAG : 1);
  vFwd -= vFwd * drag * dt * 0.35;
  const top = topSpeed(car) + (car.boosting ? 190 : 0);
  if (vFwd > top) vFwd = top;
  if (vFwd < -240) vFwd = -240;

  // Lateral grip: the handbrake lets the tail step out.
  car.drifting = drive.handbrake && Math.abs(vFwd) > 180 && Math.abs(vLat) > 40;
  const grip = drive.handbrake ? DRIFT_GRIP : GRIP;
  vLat -= vLat * Math.min(1, grip * dt);
  if (drive.handbrake) vLat += drive.steer * 90 * dt;

  car.vx = nfwdX * vFwd + -nfwdY * vLat;
  car.vy = nfwdY * vFwd + nfwdX * vLat;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = Math.hypot(car.vx, car.vy);

  // Surface: nearest centreline sample decides asphalt vs grass.
  const near = nearestSample(track, car.x, car.y, car.sample);
  car.sample = near.index;
  car.offTrack = near.dist > TRACK_HALF_WIDTH + 6;
  if (car.offTrack && car.speed > GRASS_TOP_SPEED) {
    const scale = GRASS_TOP_SPEED / car.speed;
    car.vx *= scale; car.vy *= scale;
    car.speed = GRASS_TOP_SPEED;
  }
  // A hard scrape against the track edge (far outside the road): the
  // invisible wall only kills the outward radial velocity, so the car
  // slides along it instead of sticking to it.
  car.scraping = false;
  if (near.dist > TRACK_HALF_WIDTH + 90) {
    car.scraping = true;
    const p = track.points[near.index];
    const dx = car.x - p[0];
    const dy = car.y - p[1];
    const d = Math.hypot(dx, dy) || 1;
    const nx = dx / d;
    const ny = dy / d;
    const outward = car.vx * nx + car.vy * ny;
    if (outward > 0) {
      car.vx -= nx * outward * 1.4;
      car.vy -= ny * outward * 1.4;
    }
    car.x = p[0] + nx * (TRACK_HALF_WIDTH + 90);
    car.y = p[1] + ny * (TRACK_HALF_WIDTH + 90);
    car.spin = 0.6;
  }
  if (car.spin > 0) car.spin = Math.max(0, car.spin - dt);
}

/**
 * AI driver: steer toward a point ahead on the racing line and pick a
 * target speed from the corner ahead. `rubber` is a small speed bonus when
 * the car trails the leader, so the field stays close for a whole race.
 */
export function aiDrive(car, track, rubber) {
  const lookahead = 90 + car.speed * 0.35;
  const [tx, ty] = pointAhead(track, car.sample, lookahead, car.lane);
  const desired = Math.atan2(ty - car.y, tx - car.x);
  let diff = desired - car.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const steer = Math.max(-1, Math.min(1, diff * 2.4));
  const corner = maxCurvatureAhead(track, car.sample, 260);
  // A corner of curvature c taken at speed v needs v^2 * c <= lateral grip,
  // so v <= sqrt(grip / c) with an arcade lateral grip of ~1400 px/s^2.
  let target = Math.sqrt(1400 / Math.max(corner, 0.0004));
  target = Math.min(target, topSpeed(car)) * car.skill + rubber;
  const lat = lateralOffset(track, car.sample, car.x, car.y);
  if (Math.abs(lat) > TRACK_HALF_WIDTH - 14) target *= 0.8;
  return {
    throttle: car.speed < target ? 1 : 0,
    steer,
    brake: car.speed > target + 90,
    handbrake: false,
    boost: car.speed > 380 && corner < 0.0008 && car.boost > 0.6,
  };
}
