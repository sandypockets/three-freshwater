import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { activityAssets } from '../shared/activityAssets';

type T3 = [number, number, number];
export interface BoatPart { pivot: T3; axis: T3; radius?: number; travel?: number; max?: number; zero?: number; full?: number; range?: [number, number]; length?: number; throat?: number; grip?: number }
export interface BoatMeta {
  id: string; length?: number; beam?: number; draft?: number;
  waterline?: [number, number][];
  sections?: { x: number; points: [number, number][] }[];
  keel?: [number, number][];
  tubes?: { y: number; stern: number; profile: [number, number, number, number][] }[];
  eye?: T3; seat?: T3; hands?: [T3, T3]; heels?: [T3, T3]; throttle_grip?: T3;
  crew?: { seat: T3; facing: number }[];
  parts?: Record<string, BoatPart>;
  lights?: Record<string, T3>;
  paddle_stern?: { length: number; grip: number; throat: number; tip: number };
  paddle_bow?: { length: number; grip: number; throat: number; tip: number };
  knees?: [T3, T3]; bow_heels?: [T3, T3]; bow_knees?: [T3, T3];
  bow_seat?: T3; stern_seat?: T3;
  /** The occlusion baked over the whole boat, a picture on its second set of UVs. */
  ao?: string;
  [key: string]: unknown;
}
/** A point of the JSON in the page's axes. */
export const fromBlender = (p: T3 | number[] | undefined, out = new THREE.Vector3()) => p ? out.set(p[0], p[2], -p[1]) : out;

export const loadBoatAsset = activityAssets<BoatMeta>(`${assetRoot}/boats/`);
