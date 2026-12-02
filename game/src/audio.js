// audio.js — all sound is synthesised with WebAudio; no audio files.
// The engine is two detuned sawtooth oscillators through a low-pass filter
// whose pitch follows the player's speed. Skids are filtered noise, and
// countdown beeps, lap chimes and the finish fanfare are short tones.

export function createAudio() {
  let ctx = null;
  let engineOscA = null;
  let engineOscB = null;
  let engineFilter = null;
  let engineGain = null;
  let skidSource = null;
  let skidGain = null;
  let muted = false;
  let started = false;

  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
    } catch {
      return false;
    }
    // Engine: two saws a fifth apart, filtered, quiet.
    engineOscA = ctx.createOscillator();
    engineOscB = ctx.createOscillator();
    engineOscA.type = 'sawtooth';
    engineOscB.type = 'sawtooth';
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 2;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOscA.connect(engineFilter);
    engineOscB.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(ctx.destination);
    engineOscA.start();
    engineOscB.start();
    // Skid: looped white noise through a band-pass.
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    skidSource = ctx.createBufferSource();
    skidSource.buffer = buffer;
    skidSource.loop = true;
    const skidFilter = ctx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 900;
    skidFilter.Q.value = 0.8;
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    skidSource.connect(skidFilter);
    skidFilter.connect(skidGain);
    skidGain.connect(ctx.destination);
    skidSource.start();
    started = true;
    return true;
  }

  /** Call from any user gesture; browsers block audio until then. */
  function unlock() {
    if (ensure() && ctx.state === 'suspended') ctx.resume();
  }

  function tone(freq, at, dur, type, vol) {
    if (!ctx || muted) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(vol || 0.18, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  }

  return {
    unlock,
    get muted() { return muted; },
    toggleMute() {
      muted = !muted;
      if (engineGain) engineGain.gain.value = muted ? 0 : 0.05;
      if (skidGain) skidGain.gain.value = 0;
      return muted;
    },
    /** Per-frame engine + skid levels from the player's car. */
    update(speed, topSpeed, drifting, scraping, racing) {
      if (!ctx || muted || !started || ctx.state !== 'running') return;
      const ratio = Math.max(0, Math.min(1, speed / topSpeed));
      const t = ctx.currentTime;
      engineOscA.frequency.setTargetAtTime(58 + ratio * 210, t, 0.05);
      engineOscB.frequency.setTargetAtTime(87 + ratio * 315, t, 0.05);
      engineFilter.frequency.setTargetAtTime(380 + ratio * 2600, t, 0.08);
      engineGain.gain.setTargetAtTime(racing ? 0.035 + ratio * 0.05 : 0, t, 0.1);
      const skid = drifting || scraping ? 0.05 + ratio * 0.06 : 0;
      skidGain.gain.setTargetAtTime(skid, t, 0.06);
    },
    beep(final) {
      if (!ctx || muted) return;
      tone(final ? 880 : 440, ctx.currentTime, final ? 0.5 : 0.16, 'square', 0.14);
    },
    lapChime() {
      if (!ctx || muted) return;
      const t = ctx.currentTime;
      tone(523.25, t, 0.14, 'sine', 0.2);
      tone(659.25, t + 0.11, 0.14, 'sine', 0.2);
      tone(783.99, t + 0.22, 0.28, 'sine', 0.22);
    },
    finishFanfare() {
      if (!ctx || muted) return;
      const t = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
      notes.forEach((f, i) => tone(f, t + i * 0.13, 0.22, 'triangle', 0.22));
    },
    thud() {
      if (!ctx || muted) return;
      tone(90, ctx.currentTime, 0.18, 'sine', 0.3);
    },
  };
}
