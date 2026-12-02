# Ember Circuit — a top-down racing game

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/Djebrix/best-racing-game-20261202/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/Djebrix/best-racing-game-20261202/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

An original 2D top-down racing game, built for the
[make.fun best racing game bounty](https://make.fun/bounty/best-racing-game-20261202-2000).
Race 3 laps around the Ember Circuit — a lopsided kidney-shaped track with a
hairpin that bites back — against three AI rivals who stay close for the
whole race.

## Play

Serve `game/` with any static server and open `game/index.html` in a desktop
browser (no network, no build step):

```sh
python3 -m http.server 8080 --directory game
```

- **WASD / arrows** — drive
- **S / ↓** — brake and reverse
- **SPACE** — handbrake drift (leaves skid marks)
- **SHIFT** — boost (drains the meter, refills on its own)
- **M** — mute, **P** — pause, **R** — restart, **ENTER** — start

Corners reward braking early: the racing line is fastest, grass drags you
down, and the orange chevron pads give a burst of speed. Live positions,
lap and best-lap times, a speed readout and a minimap sit in the HUD, off
the road. `screenshots/` holds real renders of the game itself: the full
circuit from above, a mid-race duel, a hairpin drift, and the finish.

## How it is built

Plain HTML5 canvas + ES modules, no libraries, no assets: all art is drawn
on canvas and all sound is synthesised with WebAudio.

| File | Job |
| --- | --- |
| `game/src/track.js` | The circuit: Catmull-Rom centreline, sampling, curvature |
| `game/src/car.js` | Arcade car physics and the AI drivers |
| `game/src/input.js` | Keyboard and mouse state |
| `game/src/audio.js` | Synthesised engine, skid, beep and fanfare sounds |
| `game/src/laps.js` | Race state, checkpoint lap counting, timing, positions |
| `game/src/render.js` | Track, cars, particles, HUD, minimap and screens |
| `game/src/main.js` | Game loop, camera, race flow, screenshot staging |
| `main.ts` | Hand-in program: copies `game/` + `screenshots/` and writes `dossier.json` |

## Hand-in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```
