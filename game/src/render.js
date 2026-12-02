// render.js — everything drawn on the canvas: the circuit, the cars, the
// particles, and the HUD. The world is drawn in world coordinates under a
// camera that follows the player; the HUD is drawn in screen coordinates
// and stays off the road.

import { TRACK_HALF_WIDTH } from './track.js';
import { CAR_LENGTH, CAR_WIDTH } from './car.js';
import { TOTAL_LAPS, formatTime, kmh, raceOrder } from './laps.js';

const GRASS_A = '#3d7a34';
const GRASS_B = '#356e2e';
const ASPHALT = '#3a3d44';
const ASPHALT_EDGE = '#e8e4d8';
const KERB_RED = '#c23b2e';
const KERB_WHITE = '#f2efe6';

/** Pre-render the grass as a tile so the frame stays cheap. */
function makeGrassTile() {
  const tile = document.createElement('canvas');
  tile.width = 256; tile.height = 256;
  const g = tile.getContext('2d');
  g.fillStyle = GRASS_A;
  g.fillRect(0, 0, 256, 256);
  // Deterministic speckles: a fixed pseudo-random sequence, no Math.random
  // at draw time, so every frame paints the same grass.
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rnd() > 0.5 ? GRASS_B : '#438636';
    const r = 1 + rnd() * 3;
    g.beginPath();
    g.arc(rnd() * 256, rnd() * 256, r, 0, Math.PI * 2);
    g.fill();
  }
  return tile;
}

/** Pre-render a checkered start-line tile. */
function makeCheckerTile() {
  const tile = document.createElement('canvas');
  tile.width = 64; tile.height = 64;
  const g = tile.getContext('2d');
  const cell = 8;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      g.fillStyle = (x + y) % 2 === 0 ? '#111' : '#fff';
      g.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  return tile;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const grassTile = makeGrassTile();
  const checkerTile = makeCheckerTile();
  const grassPattern = ctx.createPattern(grassTile, 'repeat');
  const skidMarks = []; // {x1,y1,x2,y2,life}
  const particles = []; // {x,y,vx,vy,life,maxLife,size,color}

  function addSkid(x1, y1, x2, y2) {
    skidMarks.push({ x1, y1, x2, y2, life: 1 });
    if (skidMarks.length > 900) skidMarks.splice(0, skidMarks.length - 900);
  }
  function addSmoke(x, y, vx, vy, color) {
    particles.push({ x, y, vx, vy, life: 1, maxLife: 0.7 + Math.random() * 0.4, size: 5 + Math.random() * 7, color: color || '#cfcfcf' });
    if (particles.length > 300) particles.splice(0, particles.length - 300);
  }
  function addSparks(x, y) {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 120 + Math.random() * 180;
      particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, maxLife: 0.3, size: 2, color: '#ffcf4d' });
    }
  }

  function drawTrack(g, track, cam) {
    // Grass background, tiled in world space.
    g.fillStyle = grassPattern;
    g.fillRect(cam.x - cam.w / 2 - 40, cam.y - cam.h / 2 - 40, cam.w + 80, cam.h + 80);
    // Outer runoff ring: a darker band just outside the asphalt.
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    track.points.forEach(([x, y], i) => { if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); });
    g.closePath();
    g.strokeStyle = '#2c5c26';
    g.lineWidth = TRACK_HALF_WIDTH * 2 + 56;
    g.stroke();
    // Asphalt.
    g.strokeStyle = ASPHALT;
    g.lineWidth = TRACK_HALF_WIDTH * 2;
    g.stroke();
    // Kerbs on the sharp corners: red/white dashes where curvature is high.
    const n = track.sampleCount;
    for (let i = 0; i < n; i += 2) {
      if (Math.abs(track.curvature[i]) < 0.0016) continue;
      const p = track.points[i];
      const t = track.tangents[i];
      const nx = -t[1];
      const ny = t[0];
      const side = track.curvature[i] > 0 ? 1 : -1;
      const cx = p[0] + nx * side * (TRACK_HALF_WIDTH + 4);
      const cy = p[1] + ny * side * (TRACK_HALF_WIDTH + 4);
      g.fillStyle = (Math.floor(i / 4) % 2 === 0) ? KERB_RED : KERB_WHITE;
      g.beginPath();
      g.arc(cx, cy, 7, 0, Math.PI * 2);
      g.fill();
    }
    // Edge lines.
    g.strokeStyle = ASPHALT_EDGE;
    g.lineWidth = 3;
    g.beginPath();
    track.points.forEach(([x, y], i) => { if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); });
    g.closePath();
    g.setLineDash([26, 22]);
    g.stroke();
    g.setLineDash([]);
    // Start/finish line: a checkered band across the road at sample 0.
    const p0 = track.points[0];
    const t0 = track.tangents[0];
    g.save();
    g.translate(p0[0], p0[1]);
    g.rotate(Math.atan2(t0[1], t0[0]));
    g.fillStyle = ctx.createPattern(checkerTile, 'repeat');
    g.fillRect(-7, -TRACK_HALF_WIDTH, 14, TRACK_HALF_WIDTH * 2);
    g.restore();
    // Boost pads: chevrons painted on the two straights.
    drawBoostPad(g, track, 0.12);
    drawBoostPad(g, track, 0.62);
    // Trackside trees, seeded along the outside of the circuit.
    drawTrees(g, track);
  }

  function drawBoostPad(g, track, frac) {
    const idx = Math.floor(frac * track.sampleCount);
    const p = track.points[idx];
    const t = track.tangents[idx];
    g.save();
    g.translate(p[0], p[1]);
    g.rotate(Math.atan2(t[1], t[0]));
    g.fillStyle = '#ff9d00';
    for (const off of [-30, 0, 30]) {
      g.beginPath();
      g.moveTo(-14, off - 16);
      g.lineTo(10, off);
      g.lineTo(-14, off + 16);
      g.lineTo(-4, off);
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  function drawTrees(g, track) {
    // Deterministic placement: every 11th sample, outside the road.
    const n = track.sampleCount;
    for (let i = 0; i < n; i += 11) {
      const p = track.points[i];
      const t = track.tangents[i];
      const side = (i % 22 === 0) ? 1 : -1;
      const d = TRACK_HALF_WIDTH + 70 + ((i * 37) % 90);
      const x = p[0] + -t[1] * side * d;
      const y = p[1] + t[0] * side * d;
      g.fillStyle = '#1f4d1a';
      g.beginPath();
      g.arc(x, y, 16, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#2f6b24';
      g.beginPath();
      g.arc(x - 4, y - 4, 11, 0, Math.PI * 2);
      g.fill();
    }
  }

  function drawCar(g, car, isPlayer) {
    g.save();
    g.translate(car.x, car.y);
    g.rotate(car.angle + (car.spin > 0 ? Math.sin(car.spin * 20) * 0.06 : 0));
    // Shadow.
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.ellipse(2, 4, CAR_LENGTH / 2 + 2, CAR_WIDTH / 2 + 3, 0, 0, Math.PI * 2);
    g.fill();
    // Body: a rounded wedge, nose to the right.
    g.fillStyle = car.color;
    g.beginPath();
    g.moveTo(CAR_LENGTH / 2, 0);
    g.lineTo(CAR_LENGTH / 2 - 8, -CAR_WIDTH / 2);
    g.lineTo(-CAR_LENGTH / 2 + 6, -CAR_WIDTH / 2);
    g.quadraticCurveTo(-CAR_LENGTH / 2 - 4, 0, -CAR_LENGTH / 2 + 6, CAR_WIDTH / 2);
    g.lineTo(CAR_LENGTH / 2 - 8, CAR_WIDTH / 2);
    g.closePath();
    g.fill();
    // Racing stripe and cockpit.
    g.fillStyle = car.accent;
    g.fillRect(-CAR_LENGTH / 2 + 8, -3, CAR_LENGTH - 22, 6);
    g.fillStyle = '#101418';
    g.beginPath();
    g.ellipse(2, 0, 9, 7, 0, 0, Math.PI * 2);
    g.fill();
    // Rear spoiler.
    g.fillStyle = '#14181d';
    g.fillRect(-CAR_LENGTH / 2 - 1, -CAR_WIDTH / 2 - 1, 5, CAR_WIDTH + 2);
    // Headlights.
    g.fillStyle = '#ffe9a8';
    g.fillRect(CAR_LENGTH / 2 - 3, -CAR_WIDTH / 2 + 2, 3, 4);
    g.fillRect(CAR_LENGTH / 2 - 3, CAR_WIDTH / 2 - 6, 3, 4);
    // Number roundel on the roof.
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(-2, 0, 6.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#111';
    g.font = 'bold 8px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(car.number), -2, 0.5);
    g.restore();
    // Player marker: a small arrow above the car.
    if (isPlayer) {
      g.save();
      g.translate(car.x, car.y - 34);
      g.fillStyle = '#ffd23e';
      g.beginPath();
      g.moveTo(0, 8);
      g.lineTo(-7, -4);
      g.lineTo(7, -4);
      g.closePath();
      g.fill();
      g.restore();
    }
  }

  /** Draw one frame. `cam` is {x, y, scale, w, h} in world units. */
  function render(state, cam, input) {
    const g = ctx;
    const W = canvas.width;
    const H = canvas.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    // World pass.
    g.save();
    g.translate(W / 2, H / 2);
    g.scale(cam.scale, cam.scale);
    g.translate(-cam.x, -cam.y);
    drawTrack(g, state.race.track, cam);
    // Skid marks fade slowly.
    for (let i = skidMarks.length - 1; i >= 0; i--) {
      const m = skidMarks[i];
      m.life -= 0.016 / 9; // fade over ~9 seconds of race time
      if (m.life <= 0) { skidMarks.splice(i, 1); continue; }
      g.strokeStyle = `rgba(20,20,20,${(m.life * 0.55).toFixed(3)})`;
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(m.x1, m.y1);
      g.lineTo(m.x2, m.y2);
      g.stroke();
    }
    // Particles.
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= 0.016 / p.maxLife;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * 0.016;
      p.y += p.vy * 0.016;
      g.globalAlpha = p.life * 0.6;
      g.fillStyle = p.color;
      g.beginPath();
      g.arc(p.x, p.y, p.size * (1.6 - p.life * 0.6), 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
    // Cars, player last so it sits on top.
    const order = [...state.race.cars].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
    for (const car of order) drawCar(g, car, car.isPlayer);
    g.restore();

    // HUD pass, in screen space.
    drawHud(g, state, W, H, input);
    if (state.race.phase === 'title') drawTitle(g, W, H);
    if (state.race.phase === 'finished') drawFinish(g, state, W, H);
    return { skidMarks, particles };
  }

  function drawHud(g, state, W, H, input) {
    const race = state.race;
    const player = race.cars[0];
    const order = raceOrder(race);
    const pos = order.indexOf(player) + 1;
    g.textBaseline = 'alphabetic';
    // Top-left panel: lap, position, race time.
    panel(g, 16, 14, 250, 108);
    g.fillStyle = '#fff';
    g.font = 'bold 30px sans-serif';
    g.textAlign = 'left';
    const lapLabel = player.finished ? 'FINISH' : `LAP ${Math.min(player.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`;
    g.fillText(lapLabel, 32, 48);
    g.font = 'bold 20px sans-serif';
    g.fillStyle = pos === 1 ? '#ffd23e' : '#cfe3ff';
    g.fillText(`${pos}${ordinalSuffix(pos)}  ·  ${formatTime(race.raceTime)}`, 32, 78);
    g.font = '16px sans-serif';
    g.fillStyle = '#9fb4c8';
    g.fillText(`Best lap  ${formatTime(player.bestLap)}`, 32, 104);
    // Top-right panel: speed and boost.
    panel(g, W - 216, 14, 200, 108);
    g.fillStyle = '#fff';
    g.font = 'bold 40px sans-serif';
    g.textAlign = 'right';
    g.fillText(String(kmh(player.speed)), W - 92, 58);
    g.font = 'bold 15px sans-serif';
    g.fillStyle = '#9fb4c8';
    g.fillText('km/h', W - 32, 58);
    // Boost meter.
    g.fillStyle = '#22303c';
    g.fillRect(W - 200, 76, 168, 12);
    g.fillStyle = player.boosting ? '#ff9d00' : '#37c978';
    g.fillRect(W - 200, 76, 168 * player.boost, 12);
    g.fillStyle = '#9fb4c8';
    g.font = '13px sans-serif';
    g.textAlign = 'left';
    g.fillText(player.boosting ? 'BOOST!' : 'BOOST — SHIFT', W - 200, 104);
    // Bottom-left: last lap + live positions.
    panel(g, 16, H - 158, 210, 142);
    g.fillStyle = '#9fb4c8';
    g.font = '13px sans-serif';
    g.textAlign = 'left';
    g.fillText('LAST LAP', 32, H - 132);
    g.fillStyle = '#fff';
    g.font = 'bold 18px sans-serif';
    g.fillText(formatTime(player.lastLap), 32, H - 110);
    g.fillStyle = '#9fb4c8';
    g.font = '13px sans-serif';
    g.fillText('POSITIONS', 32, H - 84);
    order.forEach((car, i) => {
      g.fillStyle = car.color;
      g.fillRect(32, H - 72 + i * 18 - 9, 12, 9);
      g.fillStyle = car.isPlayer ? '#ffd23e' : '#e8eef4';
      g.font = (car.isPlayer ? 'bold ' : '') + '14px sans-serif';
      g.fillText(`${i + 1}. ${car.name}`, 50, H - 72 + i * 18);
    });
    // Minimap, bottom-right: the whole circuit with the cars as dots.
    drawMinimap(g, state, W - 216, H - 158, 200, 142);
    // Countdown / centre message.
    if (race.phase === 'countdown') {
      const step = Math.ceil(race.countdown);
      const label = step > 0 ? String(step) : 'GO!';
      g.font = 'bold 110px sans-serif';
      g.textAlign = 'center';
      g.fillStyle = step > 0 ? '#ffd23e' : '#37c978';
      g.strokeStyle = 'rgba(0,0,0,0.55)';
      g.lineWidth = 10;
      g.strokeText(label, W / 2, H / 2 - 40);
      g.fillText(label, W / 2, H / 2 - 40);
    } else if (race.message && race.raceTime < race.messageUntil) {
      g.font = 'bold 44px sans-serif';
      g.textAlign = 'center';
      g.fillStyle = '#ffd23e';
      g.strokeStyle = 'rgba(0,0,0,0.55)';
      g.lineWidth = 8;
      g.strokeText(race.message, W / 2, 190);
      g.fillText(race.message, W / 2, 190);
    }
    // Mute hint, bottom centre.
    g.font = '13px sans-serif';
    g.textAlign = 'center';
    g.fillStyle = 'rgba(230,238,244,0.75)';
    g.fillText('WASD / arrows drive · SPACE drift · SHIFT boost · M mute · R restart', W / 2, H - 12);
  }

  function panel(g, x, y, w, h) {
    g.fillStyle = 'rgba(10, 16, 22, 0.72)';
    g.strokeStyle = 'rgba(255,255,255,0.14)';
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(x, y, w, h, 10);
    g.fill();
    g.stroke();
  }

  function ordinalSuffix(n) {
    if (n === 1) return 'st';
    if (n === 2) return 'nd';
    if (n === 3) return 'rd';
    return 'th';
  }

  function drawMinimap(g, state, x, y, w, h) {
    const track = state.race.track;
    const b = track.bounds;
    panel(g, x, y, w, h);
    const pad = 16;
    const scale = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxY - b.minY));
    const ox = x + pad + ((w - pad * 2) - (b.maxX - b.minX) * scale) / 2;
    const oy = y + pad + ((h - pad * 2) - (b.maxY - b.minY) * scale) / 2;
    const mapX = (wx) => ox + (wx - b.minX) * scale;
    const mapY = (wy) => oy + (wy - b.minY) * scale;
    g.strokeStyle = '#8a93a0';
    g.lineWidth = 5;
    g.lineJoin = 'round';
    g.beginPath();
    track.points.forEach(([px, py], i) => { if (i === 0) g.moveTo(mapX(px), mapY(py)); else g.lineTo(mapX(px), mapY(py)); });
    g.closePath();
    g.stroke();
    // Start line tick.
    const p0 = track.points[0];
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(mapX(p0[0]) - 5, mapY(p0[1]));
    g.lineTo(mapX(p0[0]) + 5, mapY(p0[1]));
    g.stroke();
    for (const car of state.race.cars) {
      g.fillStyle = car.isPlayer ? '#ffd23e' : car.color;
      g.beginPath();
      g.arc(mapX(car.x), mapY(car.y), car.isPlayer ? 5 : 4, 0, Math.PI * 2);
      g.fill();
    }
  }

  function drawTitle(g, W, H) {
    g.fillStyle = 'rgba(6, 10, 14, 0.55)';
    g.fillRect(0, 0, W, H);
    g.textAlign = 'center';
    g.fillStyle = '#ff7a1a';
    g.font = 'bold 84px sans-serif';
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 12;
    g.strokeText('EMBER CIRCUIT', W / 2, H / 2 - 96);
    g.fillText('EMBER CIRCUIT', W / 2, H / 2 - 96);
    g.fillStyle = '#fff';
    g.font = 'bold 26px sans-serif';
    g.fillText('3 laps · 4 cars · one hairpin that bites back', W / 2, H / 2 - 48);
    g.fillStyle = '#cfe3ff';
    g.font = '19px sans-serif';
    g.fillText('WASD or arrows to drive · SPACE to drift · SHIFT to boost', W / 2, H / 2 - 8);
    g.fillText('Brake early for the corners — the field stays close all race.', W / 2, H / 2 + 24);
    g.fillStyle = '#ffd23e';
    g.font = 'bold 24px sans-serif';
    g.fillText('Press ENTER or click START to race', W / 2, H / 2 + 84);
    // START button (mouse target, also read by main.js).
    g.fillStyle = '#ff7a1a';
    g.beginPath();
    g.roundRect(W / 2 - 110, H / 2 + 108, 220, 56, 12);
    g.fill();
    g.fillStyle = '#14100a';
    g.font = 'bold 26px sans-serif';
    g.fillText('START RACE', W / 2, H / 2 + 145);
  }

  function drawFinish(g, state, W, H) {
    const race = state.race;
    const order = [...race.cars].sort((a, b) => (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity));
    const player = race.cars[0];
    const pos = order.indexOf(player) + 1;
    g.fillStyle = 'rgba(6, 10, 14, 0.62)';
    g.fillRect(0, 0, W, H);
    g.textAlign = 'center';
    g.fillStyle = '#ffd23e';
    g.font = 'bold 64px sans-serif';
    g.fillText(pos === 1 ? 'YOU WIN!' : `P${pos} — RACE OVER`, W / 2, H / 2 - 150);
    g.fillStyle = '#fff';
    g.font = 'bold 22px sans-serif';
    g.fillText(`Your time  ${formatTime(player.finishTime)}   ·   Best lap  ${formatTime(player.bestLap)}`, W / 2, H / 2 - 104);
    order.forEach((car, i) => {
      const y = H / 2 - 58 + i * 34;
      g.fillStyle = car.color;
      g.fillRect(W / 2 - 190, y - 16, 16, 16);
      g.fillStyle = car.isPlayer ? '#ffd23e' : '#e8eef4';
      g.font = (car.isPlayer ? 'bold ' : '') + '20px sans-serif';
      g.textAlign = 'left';
      g.fillText(`${i + 1}. ${car.name}`, W / 2 - 164, y);
      g.textAlign = 'right';
      g.fillText(formatTime(car.finishTime), W / 2 + 190, y);
    });
    g.textAlign = 'center';
    g.fillStyle = '#cfe3ff';
    g.font = '19px sans-serif';
    g.fillText('Press R or click RESTART to race again', W / 2, H / 2 + 96);
  }

  return { render, addSkid, addSmoke, addSparks };
}
