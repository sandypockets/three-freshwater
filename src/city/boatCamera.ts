import { MathUtils } from 'three';

export const BOAT_CAMERAS = {
  chase: 'Chase', helm: 'Helm', front: 'Bow', side: 'Broadside', cinematic: 'Cinematic', above: 'Overhead',
};
export type BoatView = keyof typeof BOAT_CAMERAS;
export const boatViews = Object.keys(BOAT_CAMERAS) as BoatView[];
export function isBoatView(value: string | null): value is BoatView {
  return value !== null && Object.hasOwn(BOAT_CAMERAS,value);
}

export function seatVibration(phase: number, hz: number, seconds: number) {
  const isolation = 1 / (1 + (hz / 10) ** 2);
  const resolved = 1 - MathUtils.smoothstep(hz * seconds, .25, .5);
  return Math.sin(phase) * isolation * resolved;
}

export function cinematicTrack(seconds: number, length: number, speed: number) {
  const sweep = .5 - .5 * Math.cos(seconds * Math.PI / 16);
  const pullback = MathUtils.smoothstep(sweep,0,.56);
  return {
    bearing: MathUtils.lerp(-2.65,-.42,sweep),
    distance: length * (1.8 + 1.92 * pullback),
    height: length * (.32 + .57 * pullback),
    lookAft: Math.min(length * .72,speed * .30) * sweep,
  };
}
