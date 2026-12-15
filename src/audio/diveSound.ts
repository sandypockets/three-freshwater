import type { DiveGear } from '../water/diveWaters';

export function exhale(time: number) {
  const phase = (time % 5.3) / 5.3;
  return phase > 0.48 && phase < 0.83 ? Math.sin(((phase - 0.48) / 0.35) * Math.PI) : 0;
}

export function createDiveSound() {
  let wetSide: boolean | undefined;
  let noiseBuffer: AudioBuffer;
  let ctx: AudioContext | undefined,
    master: GainNode,
    air: GainNode,
    prop: GainNode,
    pitch: OscillatorNode,
    filter: BiquadFilterNode;
  function activate() {
    if (!ctx) {
      try {
        ctx = new AudioContext();
      } catch {
        return;
      }
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      const length = Math.floor(ctx.sampleRate * 3),
        buffer = ctx.createBuffer(1, length, ctx.sampleRate),
        data = buffer.getChannelData(0);
      let pink = 0;
      for (let i = 0; i < length; i++) {
        pink = pink * 0.88 + 0.12 * (2 * Math.random() - 1);
        data[i] = pink * 1.6;
      }
      const noise = ctx.createBufferSource();
      noiseBuffer = buffer;
      noise.buffer = buffer;
      noise.loop = true;
      filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 0.69;
      air = ctx.createGain();
      air.gain.value = 0;
      noise.connect(filter).connect(air).connect(master);
      noise.start();
      pitch = ctx.createOscillator();
      pitch.type = 'triangle';
      pitch.frequency.value = 43;
      prop = ctx.createGain();
      prop.gain.value = 0;
      pitch.connect(prop).connect(master);
      pitch.start();
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  }
  const quiet = () => {
    wetSide = undefined;
    if (ctx) master.gain.setTargetAtTime(0, ctx.currentTime, 0.045);
  };
  function crossing(sub: boolean, emerging: boolean) {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime,
      source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      burst = ctx.createGain();
    const duration = sub ? 0.64 : 0.42;
    source.buffer = noiseBuffer;
    filter.type = 'bandpass';
    filter.Q.value = 0.64;
    filter.frequency.setValueAtTime(emerging ? 440 : 1160, now);
    filter.frequency.exponentialRampToValueAtTime(emerging ? 1620 : 220, now + duration);
    burst.gain.setValueAtTime(0.001, now);
    burst.gain.exponentialRampToValueAtTime(sub ? 0.34 : 0.59, now + 0.055);
    burst.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(burst).connect(master);
    source.start(now, 0.43);
    source.stop(now + duration);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      burst.disconnect();
    };
  }
  function update(gear: DiveGear, time: number, speed: number, enabled: boolean, airFraction: number) {
    if (!ctx) return;
    const now = ctx.currentTime,
      sub = gear === 'sub',
      power = Math.min(1, Math.abs(speed) / 3.6);
    const next = airFraction > 0.8 ? false : airFraction < 0.2 ? true : wetSide;
    if (next !== undefined && wetSide !== undefined && next !== wetSide && enabled) crossing(sub, !next);
    wetSide = next;
    const phase = (time % 5.3) / 5.3,
      inhale = phase < 0.43 ? Math.sin((phase / 0.43) * Math.PI) : 0,
      exhaust = exhale(time);
    master.gain.setTargetAtTime(enabled ? 0.32 : 0, now, 0.095);
    filter.frequency.setTargetAtTime(
      sub ? 160 + power * 140 + airFraction * 220 : 360 + inhale * 760 + exhaust * 80 + airFraction * 980,
      now,
      0.1,
    );
    air.gain.setTargetAtTime(
      (sub ? 0.04 + power * 0.13 : inhale * 0.4 + exhaust * (0.33 + 0.12 * Math.sin(time * 27))) * (1 - airFraction * 0.53) +
        airFraction * (0.065 + 0.045 * Math.sin(time * 2.6)),
      now,
      0.045,
    );
    pitch.frequency.setTargetAtTime(sub ? 40 + power * 34 : 62 + exhaust * 16, now, 0.2);
    prop.gain.setTargetAtTime(sub ? 0.034 + 0.05 * power : 0.016 * exhaust, now, 0.15);
  }
  return { activate, quiet, update };
}
