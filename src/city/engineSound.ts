export interface EngineVoice {
  /** Cylinders, and the engine speed at which it is flat out. */
  cylinders: number; redline: number;
  /** The tones a firing rings at in the exhaust (hertz), how long each rings (seconds) and how strong it is. */
  tones: [number, number, number][];
  /** Each cylinder's strength, and how far it fires from its even place (as a share of the gap between firings). */
  strength: number[]; late: number[];
  /** How rough the firing is, how hard the engine is driven into distortion, and how often it crackles on the overrun. */
  rough: number; bark: number; crackle: number;
}

/** One loop: the engine turning over at `rpm`, a whole number of cycles long. Pure, so that it can be checked off the page. */
export function engineLoop(rate: number, rpm: number, voice: EngineVoice, seed = 1) {
  let state = seed * 2654435761 >>> 0;
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
  const cycle = 120 / rpm, cycles = Math.max(2, Math.round(1.1 / cycle)), length = Math.round(cycles * cycle * rate), data = new Float32Array(length);
  const span = Math.round(rate * .09), n = voice.cylinders;
  // One firing, the same for every cylinder but for its strength and its breath of noise: the tones it rings at and
  // the sharp edge of the puff itself.
  const ring = new Float32Array(span), breath = new Float32Array(span);
  for (let i = 0; i < span; i++) {
    const t = i / rate;
    let v = .5 * Math.exp(-t / .0016);
    for (const [tone, length, level] of voice.tones) v += level * Math.exp(-t / length) * Math.sin(2 * Math.PI * tone * t);
    ring[i] = v; breath[i] = voice.rough * 1.6 * Math.exp(-t / .007);
  }
  for (let turn = 0; turn < cycles; turn++) for (let k = 0; k < n; k++) {
    const start = Math.round((turn + (k + voice.late[k]) / n) * length / cycles), power = voice.strength[k] * (1 + (random() - .5) * voice.rough);
    for (let i = 0; i < span; i++) data[(start + i) % length] += (ring[i] + (random() - .5) * breath[i]) * power;
  }
  let mean = 0, peak = 0;
  for (let i = 0; i < length; i++) mean += data[i];
  mean /= length;
  for (let i = 0; i < length; i++) { data[i] -= mean; peak = Math.max(peak, Math.abs(data[i])); }
  for (let i = 0; i < length; i++) data[i] *= .85 / (peak || 1);
  return data;
}
