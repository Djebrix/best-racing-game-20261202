// input.js — keyboard and mouse state for the game.
// Keys are tracked by their physical `code` so WASD and arrows both work.
// The mouse is only used for menu buttons (start / restart / mute), which
// the main loop polls through `clicked(x, y)` regions.

const KEY_BINDINGS = {
  throttle: ['KeyW', 'ArrowUp'],
  reverse: ['KeyS', 'ArrowDown'],
  steerLeft: ['KeyA', 'ArrowLeft'],
  steerRight: ['KeyD', 'ArrowRight'],
  brake: ['KeyS', 'ArrowDown'],
  handbrake: ['Space'],
  boost: ['ShiftLeft', 'ShiftRight'],
};

export function createInput(canvas) {
  const down = new Set();
  const pressed = new Set(); // keys pressed since the last poll
  let mouseX = 0;
  let mouseY = 0;
  let mouseClicked = false;

  function onKeyDown(e) {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    if (!e.repeat) pressed.add(e.code);
    down.add(e.code);
  }
  function onKeyUp(e) {
    down.delete(e.code);
  }
  function onMouseMove(e) {
    const rect = canvas.getBoundingClientRect();
    mouseX = (e.clientX - rect.left) * (canvas.width / rect.width);
    mouseY = (e.clientY - rect.top) * (canvas.height / rect.height);
  }
  function onMouseDown(e) {
    onMouseMove(e);
    mouseClicked = true;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mousedown', onMouseDown);

  function held(action) {
    return KEY_BINDINGS[action].some((code) => down.has(code));
  }

  return {
    /** Driving state for this frame, from the keyboard. */
    drive() {
      const steer = (held('steerRight') ? 1 : 0) - (held('steerLeft') ? 1 : 0);
      const throttle = held('throttle') ? 1 : held('reverse') ? -1 : 0;
      return {
        throttle,
        steer,
        brake: held('reverse') && !held('throttle'),
        handbrake: held('handbrake'),
        boost: held('boost'),
      };
    },
    /** True once for each fresh key press; consumed by the caller. */
    wasPressed(code) {
      return pressed.has(code);
    },
    /** True if any key was freshly pressed this frame (menu "press any key"). */
    anyPressed() {
      return pressed.size > 0;
    },
    /** Consume the pressed set after the main loop has read it. */
    endFrame() {
      pressed.clear();
      mouseClicked = false;
    },
    /** True if the mouse was clicked inside the given canvas rect this frame. */
    clickedIn(x, y, w, h) {
      return mouseClicked && mouseX >= x && mouseX <= x + w && mouseY >= y && mouseY <= y + h;
    },
    mouse() {
      return { x: mouseX, y: mouseY };
    },
  };
}
