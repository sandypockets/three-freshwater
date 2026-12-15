import { engineLoop, type EngineVoice } from './engineSound';
import type { Boat } from '../boating/boat';

/** A big outboard: a V6, smooth and deep, with the bark of a four-stroke at full throttle. */
const V6: EngineVoice = { cylinders: 6, redline: 6000, tones: [[72, .03, 1], [150, .02, .8], [310, .01, .45], [640, .005, .2]], strength: [1, .92, .97, .9, .95, .88], late: [0, .03, -.02, .02, -.03, 0], rough: .22, bark: 1.8, crackle: .05 };
/** A smaller one: an inline four, buzzier. */
const FOUR: EngineVoice = { cylinders: 4, redline: 6000, tones: [[88, .026, 1], [190, .018, .8], [400, .009, .45], [820, .004, .22]], strength: [1, .9, .96, .86], late: [0, .04, -.03, .02], rough: .3, bark: 1.6, crackle: .02 };
const LOOPS = [700, 1500, 3000, 5500];

export interface SoundRequest { rate: number; voice: EngineVoice | null; noise: boolean }

export function boatSamples({ rate, voice, noise }: SoundRequest) {
  const loops = voice ? LOOPS.map((rpm, i) => engineLoop(rate, rpm, voice, i + 23)) : [];
  if (noise) {
    const grain = new Float32Array(rate * 2);
    let last = 0;
    for (let i = 0; i < grain.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + .08 * white) / 1.08;
      grain[i] = white * .35 + last * 2.2;
    }
    loops.push(grain);
  }
  return loops;
}

export type SoundBuilder = (request: SoundRequest) => Promise<Float32Array[]>;

export function createBoatSound(build: SoundBuilder) {
  let context: AudioContext | null = null, master: GainNode | null = null, noise: AudioBuffer | null = null, on = true, voice: EngineVoice | null = null;
  const loops = new Map<EngineVoice, AudioBuffer[]>();
  const preparing = new Map<EngineVoice | null, Promise<void>>();
  async function prepare(audio: AudioContext, voice: EngineVoice | null) {
    const request = { rate: audio.sampleRate, voice, noise: !noise };
    const samples = await build(request).catch(() => boatSamples(request));
    const buffers = samples.map(data => {
      const buffer = audio.createBuffer(1, data.length, audio.sampleRate);
      buffer.getChannelData(0).set(data);
      return buffer;
    });
    if (request.noise && !noise) connect(audio, buffers.pop()!);
    if (voice) loops.set(voice, buffers.slice(0, LOOPS.length));
  }
  let layers: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  let engine: GainNode | null = null, tone: BiquadFilterNode | null = null, drive: GainNode | null = null;
  type Hiss = { band: BiquadFilterNode; gain: GainNode };
  let hull: Hiss | null = null, wash: Hiss | null = null, wind: Hiss | null = null, lap: Hiss | null = null, bubbles: Hiss | null = null;
  let whine: { osc: OscillatorNode; gain: GainNode } | null = null, horn: GainNode | null = null;
  let lastSlap = 0, lastStroke = 0, lastDrip = 0, lastLap = 0;
  function connect(context: AudioContext, grain: AudioBuffer) {
    const squash = context.createDynamicsCompressor();
    squash.threshold.value = -14; squash.ratio.value = 4; squash.attack.value = .004; squash.release.value = .2;
    master = context.createGain(); master.gain.value = on ? .7 : 0;
    master.connect(squash); squash.connect(context.destination);
    noise = grain;
    const hiss = (type: BiquadFilterType, frequency: number, q: number): Hiss => {
      const source = context!.createBufferSource(), filter = context!.createBiquadFilter(), gain = context!.createGain();
      source.buffer = noise; source.loop = true; source.playbackRate.value = .9 + Math.random() * .2;
      filter.type = type; filter.frequency.value = frequency; filter.Q.value = q; gain.gain.value = 0;
      source.connect(filter); filter.connect(gain); gain.connect(master!); source.start(0, Math.random() * 1.5);
      return { band: filter, gain };
    };
    hull = hiss('bandpass', 900, .6);
    wash = hiss('lowpass', 500, .7);
    wind = hiss('bandpass', 500, .5);
    lap = hiss('lowpass', 380, 1.1);
    bubbles = hiss('bandpass', 260, 3);
    horn = context.createGain(); horn.gain.value = 0;
    const low = context.createOscillator(), high = context.createOscillator(), brass = context.createBiquadFilter();
    low.type = 'sawtooth'; high.type = 'sawtooth'; low.frequency.value = 330; high.frequency.value = 415;
    brass.type = 'bandpass'; brass.frequency.value = 900; brass.Q.value = .9;
    low.connect(brass); high.connect(brass); brass.connect(horn); horn.connect(master); low.start(); high.start();
  }
  /** Builds the engine's loops for a voice the first time that voice is wanted. */
  function engineFor(next: EngineVoice | null) {
    if (!context || !master || next === voice || (next && !loops.has(next))) return;
    for (const layer of layers) { layer.source.stop(); layer.source.disconnect(); }
    layers = []; voice = next;
    if (!next) return;
    if (!engine) {
      drive = context.createGain();
      const shaper = context.createWaveShaper(), curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) { const x = i / (curve.length - 1) * 2 - 1; curve[i] = Math.tanh(x * 2) / Math.tanh(2); }
      shaper.curve = curve; shaper.oversample = '2x';
      tone = context.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 600; tone.Q.value = .7;
      engine = context.createGain(); engine.gain.value = 0;
      drive.connect(shaper); shaper.connect(tone); tone.connect(engine); engine.connect(master);
      const sing = context.createGain(), osc = context.createOscillator();
      osc.type = 'triangle'; sing.gain.value = 0; osc.connect(sing); sing.connect(master); osc.start();
      whine = { osc, gain: sing };
    }
    layers = LOOPS.map((_, i) => {
      const buffer = loops.get(next)![i];
      const source = context!.createBufferSource(), gain = context!.createGain();
      source.buffer = buffer; source.loop = true; gain.gain.value = 0;
      source.connect(gain); gain.connect(drive!); source.start();
      return { source, gain };
    });
  }
  /** A short burst of filtered noise: a splash, a slap, a drip, a knock. */
  function burst(strength: number, type: BiquadFilterType, pitch: number, length: number, q = .8, when = 0) {
    if (!context || !master || !noise || strength <= 0) return;
    const hit = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain(), t = context.currentTime + when;
    hit.buffer = noise; filter.type = type; filter.frequency.value = pitch; filter.Q.value = q;
    gain.gain.setValueAtTime(.0001, t); gain.gain.exponentialRampToValueAtTime(strength, t + Math.min(.03, length * .2)); gain.gain.exponentialRampToValueAtTime(.0001, t + length);
    hit.connect(filter); filter.connect(gain); gain.connect(master); hit.start(t, Math.random() * 1.5, length + .05);
  }
  /** A drop of water: a tiny ringing blip that falls in pitch. */
  function drip(strength: number, when = 0) {
    if (!context || !master) return;
    const osc = context.createOscillator(), gain = context.createGain(), t = context.currentTime + when, f = 900 + Math.random() * 1400;
    osc.type = 'sine'; osc.frequency.setValueAtTime(f, t); osc.frequency.exponentialRampToValueAtTime(f * 1.8, t + .05);
    gain.gain.setValueAtTime(.0001, t); gain.gain.exponentialRampToValueAtTime(strength, t + .004); gain.gain.exponentialRampToValueAtTime(.0001, t + .07);
    osc.connect(gain); gain.connect(master); osc.start(t); osc.stop(t + .1);
  }
  return {
    prime(spec: Boat['spec']) {
      if (!context) {
        try { context = new AudioContext(); } catch { return; }
      }
      const next = spec.engine ? spec.id === 'runabout' ? V6 : FOUR : null;
      if (noise && (!next || loops.has(next))) return;
      if (!preparing.has(next)) preparing.set(next, prepare(context, next).catch(error => { preparing.delete(next); throw error; }));
      return preparing.get(next);
    },
    start() { if (context) void context.resume(); },
    stop() { if (context?.state === 'running') void context.suspend(); },
    toggle() { on = !on; if (master) master.gain.value = on ? .7 : 0; return on; },
    /** The horn, held. */
    honk(down: boolean) { if (context && horn) horn.gain.setTargetAtTime(down ? .09 : 0, context.currentTime, .02); },
    /** Struck something: a hollow knock of a hull. */
    knock(strength: number) { burst(Math.min(1, strength * .5), 'lowpass', 180, .35, .7); burst(Math.min(.6, strength * .25), 'bandpass', 700, .18, 1.5); },
    update(boat: Boat, inside: boolean, delta: number) {
      if (!context || !master || !hull || !wash || !wind || !lap || !bubbles) return;
      const t = context.currentTime, spec = boat.spec, speed = Math.abs(boat.surge), pace = Math.min(1, speed / spec.top);
      engineFor(spec.engine ? (spec.id === 'runabout' ? V6 : FOUR) : null);
      // The engine.
      if (spec.engine && engine && tone && drive && whine) {
        const rpm = boat.rpm, load = Math.abs(boat.throttle);
        layers.forEach((layer, i) => {
          const below = LOOPS[i - 1], here = LOOPS[i], above = LOOPS[i + 1];
          let share = 0;
          if (rpm <= here) share = below === undefined ? 1 : rpm <= below ? 0 : Math.sin(Math.log(rpm / below) / Math.log(here / below) * Math.PI / 2);
          else share = above === undefined ? 1 : rpm >= above ? 0 : Math.cos(Math.log(rpm / here) / Math.log(above / here) * Math.PI / 2);
          layer.source.playbackRate.setTargetAtTime(rpm / here, t, .04);
          layer.gain.gain.setTargetAtTime(share, t, .05);
        });
        const turning = Math.min(1, Math.max(0, (rpm - 700) / 5000));
        drive.gain.setTargetAtTime(.45 + load * 1.2, t, .06);
        // Under the cowl and behind the driver's back, the engine is muffled; from behind it is the exhaust that sings.
        tone.frequency.setTargetAtTime((420 + load * 1500 + turning * 1100) * (inside ? .75 : 1), t, .06);
        engine.gain.setTargetAtTime((.2 + load * .3 + turning * .15) * (spec.id === 'runabout' ? 1 : .8), t, .06);
        whine.osc.frequency.setTargetAtTime(rpm / 60 * 7.3, t, .05);
        whine.gain.gain.setTargetAtTime(turning * pace * .014, t, .1);
        // Exhaust bubbling up through the hub at idle.
        bubbles.band.frequency.setTargetAtTime(180 + turning * 200, t, .1);
        bubbles.gain.gain.setTargetAtTime((1 - load) * .1 * (1 - pace), t, .1);
      } else bubbles.gain.gain.setTargetAtTime(0, t, .1);
      // The water: the hiss along the hull and the rush of the wake.
      hull.band.frequency.setTargetAtTime(500 + pace * 1800, t, .1);
      hull.gain.gain.setTargetAtTime(Math.min(1, speed / 3) * (spec.engine ? .12 + pace * .22 : .07), t, .1);
      wash.band.frequency.setTargetAtTime(300 + pace * 900, t, .1);
      wash.gain.gain.setTargetAtTime(spec.engine ? (boat.churn * .12 + pace * .18) : 0, t, .15);
      wind.band.frequency.setTargetAtTime(400 + speed * 30, t, .1);
      wind.gain.gain.setTargetAtTime(Math.min(1, speed / 22) ** 2 * (inside ? .3 : .18), t, .15);
      // Still water laps at a still hull, now and then.
      lap.gain.gain.setTargetAtTime(.035 * (1 - pace), t, .3);
      lastLap -= delta;
      if (lastLap < 0 && speed < 2) { lastLap = .5 + Math.random() * 1.6; burst(.05 + Math.random() * .05, 'lowpass', 260 + Math.random() * 200, .4 + Math.random() * .3, 1.4); }
      // The bow meeting the swell: slaps, harder and closer together on the plane.
      lastSlap -= delta;
      if (spec.engine && speed > 4 && lastSlap < 0) { lastSlap = .25 + Math.random() * (1.2 - pace * .8); burst((.08 + pace * .35) * (spec.id === 'pontoon' ? .6 : 1), 'lowpass', 300 + pace * 500, .22, 1); }
      // The paddles: each catch a soft plunge, the pull a short swirl, the recovery a few drips.
      if (spec.paddles) {
        const s = boat.strokes, phase = s.stern;
        if (s.resting < .5) {
          if (lastStroke > .9 && phase < .1) { burst(.16, 'bandpass', 420, .28, 1.2); burst(.1, 'lowpass', 300, .5, .8, .08); }
          if (lastStroke < .55 && phase >= .55) for (let i = 0; i < 4; i++) drip(.04 + Math.random() * .04, .05 + Math.random() * .4);
        }
        lastStroke = phase;
        lastDrip -= delta;
        if (lastDrip < 0 && s.resting > .5) { lastDrip = 1 + Math.random() * 3; drip(.025); }
      }
    },
  };
}
